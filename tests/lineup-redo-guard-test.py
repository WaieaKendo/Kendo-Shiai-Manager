"""Redo of a Lineup must not overwrite the lineup another device set meanwhile (#285).

Two scorekeepers have Court A open on the same pairing of a 3-Person team round robin. Device A changes the lineup and
presses Undo. What happens next decides whether its Redo may write those names again:
  1. Nothing else happened (another device's EARLIER lineup was already there): Redo works.
  2. Device B then set its own lineup and A received it with nothing unsaved: B's action emptied the court's Redo list.
  3. A was offline, so its Lineup and Undo were not saved before B's lineup: A's Redo list outlives the merge. Redo is
     refused with "Lineup not applied: ...", no name changes, also after a reload.
  4. The same with device B starting the pairing instead.
Device A's clock is put four minutes ahead, so B's claim on the match has lapsed for it (a held match refuses Redo already).

    .venv/bin/python tests/lineup-redo-guard-test.py
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel, fetch_record, app_path
from ksm_browser import launch_chromium
from ksm_server import local_worker

rr_team = lambda n: {'team': f'T{n}', 'senpo': f'T{n}S', 'chuken': f'T{n}C', 'taisho': f'T{n}T'}
CLOCK_AHEAD = 'const now = Date.now.bind(Date); Date.now = () => now() + 4 * 60 * 1000;'


def names(all_matches, div, pair):
    return {m['position']: m['white'] for m in all_matches[div] if m.get('teamPair') == pair and m.get('type') == 'teamPosition'}


def lineup(app, **slots):
    app.click('court-lineup')
    app.page.wait_for_selector(sel('lineup-dialog'), state='visible')
    for slot, name in slots.items():
        app.page.fill(sel(f'lineup-input-W-{slot}'), name)
    app.click('lineup-save')
    app.page.wait_for_selector(sel('lineup-dialog'), state='hidden')


def main():
    problems = []
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        director = KsmApp.open_device(browser, base, 'Director', problems, tournament_name='Lineup Redo')
        tid = director.create_tournament()
        director.configure([{'team': True, 'name': 'Team RR', 'format': '3-Person Team', 'tournament': 'Round Robin', 'court': 'A',
                             'teams': [rr_team(n) for n in (1, 2, 3)]}])
        director.save_now(); director.wait_idle()
        div = director.page.evaluate('KSMTest.teamDivisions()')[0]['id']
        a = KsmApp.open_device(browser, base, 'Scorer A', problems, app_path(tid, 'court', 'A'),
                               before_load=lambda page: page.add_init_script(CLOCK_AHEAD))
        b = KsmApp.open_device(browser, base, 'Scorer B', problems, app_path(tid, 'court', 'A'))
        for d in (a, b):
            d.wait_generated(); d.staff_login(); d.open_court('A')
            d.page.wait_for_selector(sel('court-lineup'), state='visible', timeout=10000)
        pair = a.all_matches()[div][0]['teamPair']  # the court's first bout
        here = lambda d: names(d.all_matches(), div, pair)
        saved = lambda: names(fetch_record(base, tid)['payload']['state']['allMatches'], div, pair)
        roster = here(a)

        def everywhere(expected, message):
            for d in (a, b):
                d.wait_for(lambda: here(d) == expected, message=f'{message} ({d.name})')
            a.wait_for(lambda: saved() == expected, message=f'{message} (server)')
            a.wait_idle(); b.wait_idle()

        def redo_refused(expected, reason, message):
            a.redo()
            a.page.wait_for_timeout(300)
            assert here(a) == expected, f'{message}: Redo changed the lineup to {here(a)}, expected {expected}'
            assert 'Lineup not applied' in a.toast() and reason in a.toast(), f'{message}: the scorekeeper is not told: {a.toast()!r}'
            a.wait_idle()
            assert saved() == expected, f'{message}: the server has {saved()}, expected {expected}'

        # 1. B's earlier lineup is there; A's own Lineup, Undo, Redo on top of it works as before
        lineup(b, taisho='B Early')
        base_names = {**roster, 'Taisho': 'B Early'}
        everywhere(base_names, 'B\'s earlier lineup')
        lineup(a, senpo='A One')
        a.undo()
        everywhere(base_names, 'A\'s Undo')
        a.redo()
        everywhere({**base_names, 'Senpo': 'A One'}, 'Redo with nothing else changed')
        a.undo()
        everywhere(base_names, 'A\'s second Undo')

        # 2. B sets its own lineup and A, with nothing unsaved, receives it: B's action emptied the court's Redo list
        lineup(b, senpo='B Senpo', chuken='B Chuken')
        theirs = {**base_names, 'Senpo': 'B Senpo', 'Chuken': 'B Chuken'}
        everywhere(theirs, 'B\'s lineup')
        a.page.wait_for_selector(sel('redo') + ':disabled', timeout=5000)

        # 3. A's Lineup and Undo are made offline; B's lineup is saved first (the same bout and another one)
        a.page.context.set_offline(True)
        lineup(a, senpo='A Two')
        a.undo()
        a.wait_for(lambda: here(a) == theirs, message='A\'s offline Undo')
        lineup(b, senpo='B Again', chuken='B Again C')
        theirs = {**theirs, 'Senpo': 'B Again', 'Chuken': 'B Again C'}
        b.wait_idle()
        a.page.context.set_offline(False)
        everywhere(theirs, 'A back online')
        redo_refused(theirs, 'another device changed', '3')
        a.reload(); a.wait_generated()
        a.open_court('A')
        redo_refused(theirs, 'another device changed', '3 after a reload')

        # 4. The same, but B starts the pairing meanwhile
        a.page.context.set_offline(True)
        lineup(a, senpo='A Three')
        a.undo()
        a.wait_for(lambda: here(a) == theirs, message='A\'s second offline Undo')
        b.score_point('W', 'M'); b.wait_idle()
        a.page.context.set_offline(False)
        a.wait_for(lambda: any(m.get('wp') == ['M'] for m in a.all_matches()[div]), message='B\'s point reaches A')
        everywhere(theirs, 'A back online after the start')
        redo_refused(theirs, 'has started', '4')
        browser.close()
    assert not problems, problems
    print('PASS #285: Redo of a Lineup leaves another device\'s lineup alone')


if __name__ == '__main__':
    main()
