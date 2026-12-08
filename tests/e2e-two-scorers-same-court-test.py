"""Test (#215 problem 2): two devices score the same court, one undoes back through the bracket, the other's held work is merged (#215).

11/21, Yudansha 4 Dan+ Final (issue #215): two Court A devices scored the same bracket. One pressed Undo nine times,
which reopened the first semifinal and so cleared the Final's red side; later the other device's saved actions were
merged on top and the Final came back `done` with an empty side and a winner of "".

Here: a four-player single elimination on Court A. Device Y scores both semifinals and saves; X receives them. X then scores the Final but its
save is held at the network. Y (a second scorer of Court A, which has not got X's Final) scores the same Final, saves,
then presses Undo back to the first semifinal's Next Match, which clears the Final's side, and saves. X's held save is
released: it meets a conflict (409) and is rebased onto the server's copy.

Asserts (the invariant, not a particular outcome): on the server, X and Y, no finished match has an empty side or an
empty winner, and the three copies are identical. That is #215 problem 2 ("a merge can re-finish a match whose
players changed"). The merge must not re-finish the Final: the server's Final had lost its white side, so X's result for it is dropped.

    .venv/bin/python tests/e2e-two-scorers-same-court-test.py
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

DIVISIONS = [{'name': 'Open', 'format': 'Single Elimination', 'court': 'A',
              'entrants': [{'name': n, 'dojo': n + ' Dojo', 'seed': '', 'status': 'Checked'} for n in ('Aki', 'Ben', 'Cora', 'Dee')]}]


def rows(all_matches):
    return [{k: m.get(k) for k in ('meta', 'white', 'red', 'done')} | {'winner': (m.get('completedResult') or {}).get('winner')}
            for m in all_matches.get('Open', [])]


def bad(all_matches):
    """Finished matches with an empty side or an empty winner."""
    return [r for r in rows(all_matches) if r['done'] and (not r['white'] or not r['red'] or not r['winner'])]


def play_ready(device, limit=99):
    """Play up to `limit` ready matches of the court (W wins two points); returns how many were played."""
    n = 0
    while n < limit and device.page.evaluate("() => { const m = KSMTest.prepareCourt('A'); if (!m) return false; KSMTest.play([['W', 'M'], ['W', 'K']]); return true; }"):
        n += 1
    return n


def main():
    problems = []
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        director = KsmApp.open_device(browser, base, 'Director', problems, tournament_name='Two scorers')
        tid = director.create_tournament()
        director.configure(DIVISIONS)
        director.page.evaluate('KSMTest.app.generatePools({validated:true})')
        director.wait_idle()
        x = KsmApp.open_device(browser, base, 'Scorer X', problems, app_path(tid, 'court', 'A'))
        y = KsmApp.open_device(browser, base, 'Scorer Y', problems, app_path(tid, 'court', 'A'))
        for d in (x, y):
            d.wait_generated()
            d.staff_login()
            d.open_court('A')
        semis = play_ready(y, 2)  # Y scores the two semifinals and saves; X receives them
        y.wait_idle()
        x.wait_revision(y.revision())
        x.watch_conflicts()
        x.hold_next_save()
        played_x = play_ready(x, 1)  # X scores the Final; its save is held (X's pending work is only the Final)
        x.wait_held_save()
        # The server's copy as another device's Undo burst used to leave it: the first semifinal reopened, so the Final
        # has no white side. Undo no longer walks back through finished matches (#215, per match), so the director's
        # device writes that state; what is tested is the merge, not how the state came about.
        director.wait_revision(x.revision())
        director.page.evaluate("""() => {
            const p = KSMTest.app.tournamentPayload(), all = p.state.allMatches['Open'];
            Object.assign(all[0], {done: false, wp: [], rp: [], wt: 0, rt: 0}); delete all[0].completedResult;
            all[2].white = ''; all[2].wdojo = '';
            KSMTest.app.applyTournamentPayload(p, false, {source: 'e2e two scorers'}); KSMTest.app.renderAll(); }""")
        director.save_now('the first semifinal reopened')
        director.wait_idle()
        print(f'1. Y played {semis} semifinals; X played {played_x} (Final, save held); the server then had the first semifinal reopened')
        x.release_save()
        x.wait_idle(timeout=45)
        y.wait_idle(timeout=45)
        time.sleep(1)
        conflicts = x.conflicts()
        server = fetch_record(base, tid)['payload']['state']['allMatches']
        copies = {'server': rows(server), 'X': rows(x.all_matches()), 'Y': rows(y.all_matches())}
        print(f'2. After the merge (X met {conflicts} conflict(s)):')
        for who, r in copies.items():
            print(f'   {who}:', json.dumps(r))
        wrong = {'server': bad(server), 'X': bad(x.all_matches()), 'Y': bad(y.all_matches())}
        print('3. Finished matches with an empty side or winner:', {k: v for k, v in wrong.items() if v} or 'none')
        print('4. Problems:', problems or 'none')
        browser.close()
    assert conflicts >= 1, 'X met no save conflict (409), so the merge was not exercised'
    assert not any(wrong.values()), f'a merge finished a match with an empty side or winner: {wrong}'
    assert copies['X'] == copies['server'] == copies['Y'], f'the copies differ: {copies}'
    assert not problems, f'page errors or failed requests: {problems}'
    print('two scorers on one court: ok')


if __name__ == '__main__':
    main()
