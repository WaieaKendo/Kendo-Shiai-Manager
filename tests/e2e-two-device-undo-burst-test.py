"""Test: the 11/21 undo burst with a save conflict, on two devices (#184 groundwork).

Two devices on a throwaway `wrangler dev`: the director's, and Court A's scorekeeper. Grand Champion is drawn from
three finished divisions. Court A presses Undo several times back to back (per match, #215: the Next Match and the point of the last match, then Undo stops) while its first save is held at the
network, the director saves something else (so the server moves on), and the held save is released: it meets a
conflict (409) and the app rebases the Undo log onto the server's copy, as when two devices save at the same moment.

Asserts that the server, Court A and the director end with the same matches, that the last division is reopened
(its Undos were kept) and the others are still done, that Grand Champion is cleared, that no director question is
left open, and that no page error or failed request was logged. It does NOT reproduce what kept an entrant in Grand
Champion on 11/21 (nothing here does); what Undo should do across divisions is still the owner's decision (#215).

    .venv/bin/python tests/e2e-two-device-undo-burst-test.py [number of undos, default 4]
"""
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel, fetch_record, app_path
from ksm_browser import launch_chromium
from ksm_server import local_worker


def entrants(*names):
    return [{'name': n, 'dojo': n + ' Dojo', 'seed': '', 'status': 'Checked'} for n in names]


DIVISIONS = [
    {'name': 'Open', 'format': 'Single Elimination', 'court': 'A', 'entrants': entrants('Aki', 'Ben')},
    {'name': 'Women', 'format': 'Single Elimination', 'court': 'B', 'entrants': entrants('Cora', 'Dee')},
    {'name': 'Masters', 'format': 'Single Elimination', 'court': 'A', 'entrants': entrants('Eli', 'Fay')},
]


def shape(all_matches, gc):
    row = lambda d: ','.join('done' if m.get('done') else 'scored' if (m.get('wp') or m.get('rp')) else 'open' for m in all_matches.get(d, []))
    g = [f'{m.get("white") or "?"} v {m.get("red") or "?"}: {"done" if m.get("done") else "open"}' for m in all_matches.get(gc, [])]
    return {'Open': row('Open'), 'Women': row('Women'), 'Masters': row('Masters'), 'GrandChampion': g}


def main():
    count = int(sys.argv[1]) if len(sys.argv) > 1 else 4
    problems = []
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        director = KsmApp.open_device(browser, base, 'Director', problems, tournament_name='Undo burst')
        tid = director.create_tournament()
        director.configure(DIVISIONS)
        page = director.page
        page.evaluate('KSMTest.app.setDraw({generated:false});KSMTest.app.renderAll()')
        director.nav('setup')
        page.select_option(sel('grand-champion-enabled'), 'Enabled')
        page.wait_for_selector(sel('grand-champion-row'))
        for division in ('Open', 'Women', 'Masters'):
            page.select_option(sel('grand-champion-source-add'), division)
        page.wait_for_function("KSMTest.grandChampions()[0]?.sources.length===3")
        page.select_option(sel('grand-champion-court'), 'A')
        gc = page.evaluate('KSMTest.grandChampions()[0].id')
        page.evaluate('KSMTest.app.generatePools({validated:true})')
        director.wait_idle()

        court = KsmApp.open_device(browser, base, 'Court A', problems, app_path(tid, 'court', 'A'))
        court.wait_generated()
        court.staff_login()
        court.open_court('A')
        for c in 'ABA':  # Open (A), Women (B), Masters (A) decided: Grand Champion fills in
            court.page.evaluate("c => { const m = KSMTest.prepareCourt(c); KSMTest.play([['W', 'M']]); }", c)
        court.page.wait_for_function('id => (KSMTest.app.state.allMatches[id] || []).length > 0', arg=gc)
        court.wait_idle()
        director.wait_idle()
        print('1. Grand Champion drawn:', shape(court.all_matches(), gc))
        court.open_court('A')

        court.watch_conflicts()
        court.hold_next_save()
        presses = 0
        for _ in range(count):
            if court.page.is_disabled(sel('undo')):
                break
            court.undo()
            presses += 1
        court.wait_held_save()
        print(f'2. Court A pressed Undo {presses} times; its first save is held. Court A now:', shape(court.all_matches(), gc))
        director.add_award('Spirit', 'Someone', 'Somewhere')  # the server moves on without Court A's save
        director.wait_idle()
        court.release_save()
        court.wait_idle(timeout=45)
        director.wait_idle(timeout=45)
        time.sleep(1)
        conflicts = court.conflicts()
        record = fetch_record(base, tid)
        server = record['payload']['state']['allMatches']
        print('3. After the conflict and rebase (revision', record['revision'], ')')
        print('   server:  ', shape(server, gc))
        court_shape, director_shape = shape(court.all_matches(), gc), shape(director.all_matches(), gc)
        print('   Court A: ', court_shape)
        print('   Director:', director_shape)
        questions = (director.page.evaluate('!!KSMTest.grandChampionQuestion()'), court.page.evaluate('!!KSMTest.grandChampionQuestion()'))
        print('   question open (Director, Court A):', questions)
        print('   Court A toasts:', court.page.evaluate('KSMTest.toasts()'))
        print('4. Problems:', problems or 'none')
        browser.close()
    # #210: the bracket stays drawn; only the place of the reopened division (Masters) is empty again.
    want = {'Open': 'done', 'Women': 'done', 'Masters': 'open', 'GrandChampion': ['Dee v Ben: open', '? v ?: open']}
    copies = {'server': shape(server, gc), 'Court A': court_shape, 'Director': director_shape}
    assert conflicts >= 1, 'Court A met no save conflict (409), so the rebase was not exercised'
    assert 'Spirit' in json.dumps(record['payload']), "the director's award is not on the server"
    assert presses == 2 and count > 2, f'Undo is per match (#215): Next Match then its point, then it stops; Court A pressed {presses} of {count}'
    for who, got in copies.items():
        assert got == want, f'{who} ended with {got}, expected {want}'
    assert questions == (False, False), f'a Grand Champion question is open (Director, Court A): {questions}'
    assert not problems, f'page errors or failed requests: {problems}'
    print('two-device undo burst: ok')


if __name__ == '__main__':
    main()
