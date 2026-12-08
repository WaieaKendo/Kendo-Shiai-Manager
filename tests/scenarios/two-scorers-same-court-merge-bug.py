"""KNOWN BUG, FAILS TODAY (reproduces #215 problem 2; not run by run-all): two devices score the same court, one undoes back through the bracket, the other's held work is merged (#215).

11/21, Yudansha 4 Dan+ Final (issue #215): two Court A devices scored the same bracket. One pressed Undo nine times,
which reopened the first semifinal and so cleared the Final's red side; later the other device's saved actions were
merged on top and the Final came back `done` with an empty side and a winner of "".

Here: a four-player single elimination on Court A. Device Y scores both semifinals and saves; X receives them. X then scores the Final but its
save is held at the network. Y (a second scorer of Court A, which has not got X's Final) scores the same Final, saves,
then presses Undo back to the first semifinal's Next Match, which clears the Final's side, and saves. X's held save is
released: it meets a conflict (409) and is rebased onto the server's copy.

Asserts (the invariant, not a particular outcome): on the server, X and Y, no finished match has an empty side or an
empty winner, and the three copies are identical. That is #215 problem 2 ("a merge can re-finish a match whose
players changed"). Today it FAILS, every time: the merge leaves the Final `done` with an empty white side and a winner of "" on the
server and on both devices. When #215 is fixed, move this file to tests/e2e-two-scorers-same-court-test.py (the
suite picks it up), add it to tests/test-durations.json, and drop this note.

    .venv/bin/python tests/scenarios/two-scorers-same-court-merge-bug.py
"""
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel, fetch_record, app_path
from ksm_browser import launch_chromium
from ksm_server import local_worker

DIVISIONS = [{'name': 'Open', 'format': 'Single Elimination', 'court': 'A',
              'entrants': [{'name': n, 'dojo': n + ' Dojo', 'seed': '', 'status': 'Checked'} for n in ('Aki', 'Ben', 'Cora', 'Dee')]}]
UNDOS = 5  # Final's Next Match, its points, semifinal 2's Next Match, its points, semifinal 1's Next Match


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
        played_y = play_ready(y, 1)  # Y scores the same Final (it has not got X's) and saves
        y.wait_idle()
        print(f'1. Y played {semis} semifinals; X played {played_x} (Final, save held); Y played the same Final and saved ({played_y})')
        presses = 0
        for _ in range(UNDOS):
            if y.page.is_disabled(sel('undo')):
                break
            y.undo()
            presses += 1
        y.wait_idle()
        print(f'2. Y pressed Undo {presses} times; Y now:', rows(y.all_matches()))
        x.release_save()
        x.wait_idle(timeout=45)
        y.wait_idle(timeout=45)
        time.sleep(1)
        conflicts = x.conflicts()
        server = fetch_record(base, tid)['payload']['state']['allMatches']
        copies = {'server': rows(server), 'X': rows(x.all_matches()), 'Y': rows(y.all_matches())}
        print(f'3. After the merge (X met {conflicts} conflict(s)):')
        for who, r in copies.items():
            print(f'   {who}:', json.dumps(r))
        wrong = {'server': bad(server), 'X': bad(x.all_matches()), 'Y': bad(y.all_matches())}
        print('4. Finished matches with an empty side or winner:', {k: v for k, v in wrong.items() if v} or 'none')
        print('5. Problems:', problems or 'none')
        browser.close()
    assert presses == UNDOS, f'Y could press Undo only {presses} of {UNDOS} times'
    assert conflicts >= 1, 'X met no save conflict (409), so the merge was not exercised'
    assert not any(wrong.values()), f'a merge finished a match with an empty side or winner: {wrong}'
    assert copies['X'] == copies['server'] == copies['Y'], f'the copies differ: {copies}'
    assert not problems, f'page errors or failed requests: {problems}'
    print('two scorers on one court: ok')


if __name__ == '__main__':
    main()
