"""A team pairing under way is finished before the court plays a pairing moved to it (#13 PR 2).

Court B is on a pairing when an earlier one is moved to it from Court A: Next Match goes on with the open pairing (its next
bout, a kachinuki's new bout, a playoff), also after an update or a reload between two bouts, and the moved pairing comes right
after it. Overview, the TV and the overlay announce it as next. Names and selectors: tests/ksm_move.py.
"""
import importlib.util
import json
import os
import subprocess
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, app_path
from ksm_browser import launch_chromium
from ksm_server import local_worker
import ksm_move as mv

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('notice', os.path.join(HERE, 'move-match-notice-test.py'))
n = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(n)

OVERLAY_JS = """import { selectCourtMatch } from './app/react/features/overlay/court-match.ts';
let text = ''; for await (const part of process.stdin) text += part;
const found = selectCourtMatch(JSON.parse(text), 'B');
console.log(JSON.stringify([found.match.teamPair, found.upcoming.map(u => [u.white, u.red])]));"""


def overlay(state):
    out = subprocess.run(['node', '--no-warnings', '--input-type=module', '-e', OVERLAY_JS], input=json.dumps(state), capture_output=True, text=True,
                         cwd=os.path.dirname(HERE))
    assert not out.returncode, out.stderr
    return json.loads(out.stdout)


def bout(app):
    return app.page.evaluate('() => { const s = KSMTest.app.state; return s.allMatches[s.currentDivision][s.current] || {}; }')


def teams(m):
    return m['teamWhite'], m['teamRed']


def left(app, pair):
    s = n.state_of(app)
    return [m for m in s['allMatches'][s['currentDivision']] if m.get('teamPair') == pair and not m['done']]


def case(browser, base, problems, fmt, structure, count, move_first):
    label = f'{fmt}, {structure}, moved {"before the first bout" if move_first else "during it"}'
    n.DIVISIONS = [{'team': True, 'format': fmt, 'tournament': structure, 'teams': count, 'court': 'Both'}]
    director, tid = n.tournament(browser, base, problems, label)
    b = n.court_device(browser, base, problems, director, tid, 'B', 'Court B')
    tv = KsmApp.open_device(browser, base, 'TV', problems, app_path(tid, 'tv', 'B'))
    team = bout(b)['division']
    offered = mv.next_button(mv.open_panel(director, 'A')).inner_text()
    unit = next(m for m in n.state_of(director)['allMatches'][team] if m['court'] == 'A' and f'{m["teamWhite"]} vs {m["teamRed"]}' in offered)
    key, moved = mv.key_of(director, unit), teams(unit)
    # Court B plays on until the match to move is an earlier one (a round robin).
    order = [mv.key_of(director, m) for m in n.state_of(director)['allMatches'][team]]
    while order.index(mv.key_of(b, bout(b))) < order.index(key):
        b.score_point('W', 'M')
        b.next_match(settle=True)
    b.wait_idle()
    n.sync(b, director, tv)
    pair = bout(b)['teamPair']

    def move():
        assert mv.run(director, 'moveMatches', team, [key], 'B') == {'ok': True}
        n.sync(director, b, tv)

    def on_pair(what):
        b.page.wait_for_timeout(300)
        now = bout(b)
        assert now.get('teamPair') == pair and not now['done'], f'{label}, {what}: on {teams(now)} {now.get("position")}, not {pair}'
        return now

    if move_first:
        move()
    b.score_point('W', 'M')
    b.wait_idle()
    n.sync(b, director)
    if not move_first:
        move()
    first = on_pair('the first bout')
    b.next_match(settle=True)
    second = on_pair('Next Match')
    same = lambda x, y: (x['position'], x['white'], x['red']) == (y['position'], y['white'], y['red'])
    assert not same(first, second), f'{label}: still on the first bout'
    b.wait_idle()
    n.sync(b, director, tv)
    if move_first:  # the rest is the same
        for d in (tv, director, b):
            d.close()
        return
    director.save_now('an update between two bouts')
    n.sync(director, b, tv)
    assert same(on_pair('an update between two bouts'), second)
    n.reload(b, 'B')
    assert same(on_pair('a reload between two bouts'), second)
    assert mv.notice(b).count() and n.QUEUED in mv.notice(b).inner_text()
    assert mv.run(b, 'goToMovedMatch', team, key) == {'ok': False, 'reason': 'busy'}
    # What comes next: the moved pairing, after what is left of the open one.
    shown = director.page.evaluate("() => KSMTest.app.courtSummaryFor('B')")
    names = [x and (x.get('teamWhite') or x['white'], x.get('teamRed') or x['red']) for x in (shown['current'], shown['onDeck'], shown['following'])]
    rest = min(3, len(left(b, pair)))
    assert names[:rest] == [teams(second)] * rest and (rest == 3 or names[rest] == moved), f'{label}: Overview {names}'
    tv.wait_for(lambda: tv.tv_upcoming() and tuple(tv.tv_upcoming()[0] or ()) == moved, message=f'{label}: TV {tv.tv_upcoming()}, not {moved}')
    got = overlay(n.state_of(director))
    assert got[0] == pair and tuple(got[1][0]) == moved, f'{label}: overlay {got}, not {moved}'
    # A pointer left on the finished bout: every screen still goes on with the pairing.
    state = n.state_of(director)
    at = next(i for i, m in enumerate(state['allMatches'][team]) if m.get('teamPair') == pair and m['done'])
    state['courtState']['B']['index'] = at
    assert overlay(state)[0] == pair, f'{label}: the overlay between two bouts'
    b.undo()
    back = on_pair('Undo of Next Match')
    assert same(back, first) and back['wp'] == ['M'], f'{label}: Undo {back}'
    b.next_match(settle=True)
    assert same(on_pair('Next Match again'), second)

    # To the end of the pairing: 1-1 and a tie make a playoff of the 3-person one; a kachinuki goes on bout by bout.
    playoff, sides = False, {'3-Person Team': ['R', None, 'W']}.get(fmt, [])
    for i in range(12):
        side = sides[i] if i < len(sides) else 'W'
        if side:
            b.score_point(side, 'M')
        playoff = playoff or bout(b)['type'] == 'teamPlayoff'
        b.next_match(settle=True)
        if not left(b, pair):
            break
        on_pair(f'bout {i + 3}')
    assert not left(b, pair) and (fmt != '3-Person Team' or playoff), f'{label}: playoff {playoff}'
    assert teams(bout(b)) == moved, f'{label}: after the pairing {teams(bout(b))}, not {moved}'
    b.wait_idle()
    for d in (tv, director, b):
        d.close()


def main():
    problems = []
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        case(browser, base, problems, '3-Person Team', 'Single Elimination', 8, False)
        case(browser, base, problems, 'Kachinuki', 'Single Elimination', 8, False)
        case(browser, base, problems, '3-Person Team', 'Round Robin', 4, False)
        case(browser, base, problems, '5-Person Team', 'Single Elimination', 8, True)
        assert not problems, '\n'.join(problems)
        browser.close()
    print('PASS a court finishes its team pairing, then plays the pairing moved to it')


if __name__ == '__main__':
    main()
