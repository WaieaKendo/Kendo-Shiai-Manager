"""Undo of a finished bout never takes away the bout after it once another device has scored that one (#318).

Finishing some bouts makes the next one: a kachinuki's next bout, a team match's playoff, a pool's tiebreak. Undo takes it out
again. While this device was offline, another one scored that next bout. After the save conflict:
  - Undo and Redo, or the same winner again: the other device's score is still there, and nobody is told of a loss;
  - Undo alone, or another winner: the first saved result stands, and the scorekeeper is told;
  - two bouts taken back: both are refused, also the one that is gone on this device;
  - nobody scored the next bout: the Undo is saved as before.
Uses the merge on the built app, as dropped-score-rebase-test.py does.

    .venv/bin/python tests/undo-later-bout-test.py
"""
import importlib.util
import os
from playwright.sync_api import sync_playwright
from ksm_browser import launch_chromium

_spec = importlib.util.spec_from_file_location('dropped', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'dropped-score-rebase-test.py'))
d = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(d)

team = lambda fmt, structure: [{'team': True, 'format': fmt, 'tournament': structure, 'teams': 3, 'court': 'A'}]
# name: (entries, division, winners of the bouts before the next one is made; '' is a tie)
KINDS = {
    'kachinuki bracket': (team('Kachinuki', 'Single Elimination'), d.TEAM, ['W']),
    'kachinuki round robin': (team('Kachinuki', 'Round Robin'), d.TEAM, ['W']),
    'team playoff': (team('3-Person Team', 'Single Elimination'), d.TEAM, ['W', 'R', '']),
    'pool tiebreak': ([{'name': d.DIV, 'format': 'Round Robin', 'court': 'A', 'entrants': d.people(3)}], d.DIV, None),
}
TIE = "()=>{KSMTest.prepareCourt('A');KSMTest.play([])}"
# Every pool match won by the player the circle P1 > P2 > P3 > P1 names, so the pool needs a tiebreak.
CIRCLE = "()=>{const m=KSMTest.prepareCourt('A');const n=x=>Number(x.slice(1));KSMTest.play([[n(m.red)===n(m.white)%3+1?'W':'R','M']])}"


def finish(c, side):
    if side == '':
        c.page.evaluate(TIE)
    else:
        c.play(side, finish=1)


def case(browser, name, how, problems):
    entries, div, sides = KINDS[name]
    if how == 'two back' and sides == ['W']:
        sides = ['W', 'W']
    c = d.Case(browser, entries, problems)
    c.div = div
    c.as_device('me')
    pool = sides is None
    count = 3 if pool else len(sides)
    before = 0
    for i in range(count):
        before = len(c.state()['allMatches'][div])
        c.page.evaluate(CIRCLE) if pool else finish(c, sides[i])
    base = c.app.payload()
    assert len(base['state']['allMatches'][div]) > before, f'{name}: finishing the bout makes the next one'
    later = c.page.evaluate(d.NEXT, 'A')
    text = f"{div}: {later['white']} vs {later['red']} has started on another device, so this court's change to an earlier match was not saved."
    server = c.server(base, None if how == 'control' else lambda: c.play('W', finish=1))

    c.page.evaluate("()=>{KSMTest.prepareCourt('A');KSMTest.app.undo()}")
    assert len(c.state()['allMatches'][div]) == before, f'{name}: Undo takes the next bout out'
    if how == 'two back':
        # The point of the match before it is scored again and taken back, then that match's own finish: the match in between is gone here.
        c.page.evaluate("()=>{const a=KSMTest.app;a.undo();a.point('R','M');a.undo();a.undo()}")
    elif how == 'redo':
        c.page.evaluate('KSMTest.app.redo()')
    elif how == 'same':
        c.page.evaluate('KSMTest.app.nextMatch()')
    elif how == 'other':
        c.page.evaluate("()=>{for(const l of ['M','K'])KSMTest.app.point('R',l);KSMTest.app.nextMatch()}")
    mine = c.state()
    state, toast = c.run(server, base)
    if how == 'control':
        c.check(d.rows(state, div) == d.rows(mine, div), f'the Undo is not saved: {len(d.rows(state, div))} bouts')
        c.quiet(toast)
        return c
    c.as_server(state, server)
    if how in ('redo', 'same'):
        c.quiet(toast)
    else:
        c.told(toast, text)
    return c


def main():
    failed = []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        for name in KINDS:
            # (Another winner of a tied last bout, or of a pool match, makes no next bout: the plain Undo covers it.)
            for how in ('redo', 'same', 'undo', 'control', *(['other'] if name.startswith('kachinuki') else []), *(['two back'] if name != 'team playoff' else [])):
                problems = []
                try:
                    c = case(browser, name, how, problems)
                    fails = c.fails + problems
                    c.page.close()
                except Exception as e:
                    fails = [f'ERROR {type(e).__name__}: {e}']
                print(f"{'FAIL' if fails else 'ok  '} {name}, {how}")
                for f in fails:
                    print(f'       {f}')
                failed += [f'{name}, {how}'] if fails else []
        browser.close()
    assert not failed, f'{len(failed)} cases failed: {failed}'
    print('PASS an Undo leaves the next bout another device has scored (#318)')


if __name__ == '__main__':
    main()
