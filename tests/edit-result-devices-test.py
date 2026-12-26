"""A correction made offline comes through the next save whole (#13, 1.8), on the real local worker with two devices.

Tablet A goes offline, plays on in a team division and corrects a match only it has; tablet B scores another division
meanwhile. When A is back its save meets a conflict. The server must then have the team division as it was on A: every bout of
the team matches, the corrected one, the ones after it, and no winner before all are played.

    .venv/bin/python tests/edit-result-devices-test.py [case ...]
"""
import sys

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, fetch_record
from ksm_browser import launch_chromium
from ksm_server import local_worker

TEAM = 'Team Tournament'
W, R, DRAW = [['W', 'M']], [['R', 'K']], []
# format, tournament, played before going offline, played offline, which of those is corrected, to what, played after it
CASES = {
    'Final of teams, last bout open': ('3-Person Team', 'Single Elimination', [R, R], [W, R, W], 2, (['M', 'K'], []), []),
    'Final of teams, first bout': ('3-Person Team', 'Single Elimination', [R, R], [W, R], 1, ([], ['M', 'K']), []),
    'Final of kachinuki teams': ('Kachinuki', 'Single Elimination', [R, R], [R, W], 1, ([], ['K']), []),
    'kachinuki round robin': ('Kachinuki', 'Round Robin', [], [W, W], 1, ([], ['K']), []),
    'kachinuki round robin, a draw after it': ('Kachinuki', 'Round Robin', [DRAW], [W], 0, ([], ['K']), [DRAW]),
}
PLAY = """p=>{const m=KSMTest.prepareCourt('A'),id=KSMTest.app.matchSyncIdentity(m);KSMTest.play(p);return id}"""
CORRECT = """([div,id,wp,rp])=>{const c=KSMTest.app.KSMCommands,m=c.editableResults(div).find(x=>x.id===id);
  return c.saveResultEdit(div,id,{wp,rp,wt:0,rt:0},m.seen)}"""


def look(state):
    keys = ('teamPair', 'position', 'white', 'red', 'done', 'wp', 'rp')
    return sorted(str([m.get(k) for k in keys]) for m in state['allMatches'][TEAM]), \
        [(n['id'], n.get('winner')) for n in (state.get('teamBracketNodes') or {}).get(TEAM) or []]


def main():
    names, failed = sys.argv[1:] or list(CASES), []
    with sync_playwright() as p, local_worker() as base:
        browser = launch_chromium(p)
        for name in names:
            fmt, tournament, before, offline, which, (wp, rp), after = CASES[name]
            problems = []
            a = KsmApp.open_device(browser, base, 'A', problems, tournament_name=name)
            tid = a.create_tournament()
            a.wait_idle()
            a.configure([{'name': 'Op', 'format': 'Single Elimination', 'court': 'B',
                          'entrants': [{'name': f'P{i}', 'dojo': f'D{i}', 'seed': '', 'status': 'Checked'} for i in range(1, 5)]},
                         {'team': True, 'format': fmt, 'tournament': tournament, 'teams': 3, 'court': 'A'}])
            for points in before:
                a.page.evaluate(PLAY, points)
            a.save_now()
            a.wait_idle()
            b = KsmApp.open_device(browser, base, 'B', problems, f'?tournament={tid}')
            b.staff_login()
            b.wait_idle()
            a.page.context.set_offline(True)
            played = [a.page.evaluate(PLAY, points) for points in offline]
            result = a.page.evaluate(CORRECT, [TEAM, played[which], wp, rp])
            assert result['ok'], (name, result)
            for points in after:
                a.page.evaluate(PLAY, points)
            here = look(a.payload()['state'])
            b.page.evaluate("()=>{KSMTest.prepareCourt('B');KSMTest.play([['W','M']])}")
            b.save_now()
            b.wait_idle()
            a.watch_conflicts()
            a.page.context.set_offline(False)
            a.save_now()
            a.wait_idle()
            a.wait_for(lambda: look(fetch_record(base, tid)['payload']['state']) == here or None, timeout=15, message=f'{name}: the server has what tablet A has') \
                if look(fetch_record(base, tid)['payload']['state']) != here else None
            if not a.conflicts():
                failed.append(f'{name}: no save conflict, so nothing was tested')
            if problems:
                failed.append(f'{name}: {problems[:3]}')
            a.close()
            b.close()
            print(f'ok   {name}')
        browser.close()
    assert not failed, failed
    print(f'PASS corrections made offline come through a save conflict: {len(names)} cases')


main()
