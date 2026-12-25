"""#208: one grand champion on both courts: half of the bracket on each, the Final on the court chosen in Setup.

The helpers are grand-champion-test.py's (this file is its own, so each stays within the suite's time limit per file).
"""
import importlib.util
from pathlib import Path

from playwright.sync_api import sync_playwright
from ksm_app import sel
from ksm_browser import launch_chromium

_spec = importlib.util.spec_from_file_location('grand_champion', Path(__file__).resolve().parent / 'grand-champion-test.py')
gct = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gct)
division, local_app, decide, bouts = gct.division, gct.local_app, gct.decide, gct.bouts
FOUR = ['Open', 'Women', 'Masters', 'Juniors']


def divisions(n):
    names = [*FOUR, 'Seniors', 'Yudansha', 'Mudansha', 'Kyu'][:n]
    return [division(d, 'A', f'{d} One', f'{d} Two') for d in names]


def split_gc(app, sources, final='A'):
    gc = app.page.evaluate("s=>KSMTest.addGrandChampion(s,{court:'A',name:'Champions',format:'Single Elimination'})", sources)
    update(app, gc, {'court': 'split', 'finalCourt': final})
    app.page.evaluate('KSMTest.app.generatePools({validated:true})')
    return gc


def update(app, gc, patch):
    assert app.page.evaluate('([id,p])=>KSMTest.updateGrandChampion(id,p)', [gc, patch]) is None, patch


def courts(app, gc):
    return {node: m['court'] for node, m in bouts(app, gc).items()}


def row_of(state, gc):
    return next(g for g in state['grandChampions'] if g['id'] == gc)


def ready_on(app, gc, court):
    return [m for m in bouts(app, gc).values() if not m['done'] and m['white'] and m['red'] and m['court'] == court]


def play_on(app, gc, court):
    """The court plays its next grand champion match, from its own queue."""
    got = app.page.evaluate("""([c,d])=>{KSMTest.app.chooseCourt(c);KSMTest.app.selectScorekeeperDivision(d);
      const m=KSMTest.prepareCourt(c);if(!m||m.division!==d)return null;const id=m.elimNodeId;KSMTest.play([['W','M']]);return id||'?';}""", [court, gc])
    assert got, f'Court {court} has nothing to play'


def whole_bracket_case(browser):
    """4 to 8 divisions: both courts play their half, and the Final is played on the chosen court."""
    problems = []
    for n in range(4, 9):
        for final in ('A', 'B'):
            app = local_app(browser, divisions(n), problems)
            gc = split_gc(app, [d['name'] for d in divisions(n)], final)
            drawn = courts(app, gc)
            assert drawn['F'] == final and {drawn['SF1'], drawn['SF2']} == {'A', 'B'}, f'{n} divisions, Final on {final}: {drawn}'
            for d in divisions(n):
                decide(app, d['name'])
            assert ready_on(app, gc, 'A') and ready_on(app, gc, 'B'), f'{n} divisions: both courts have a match at once'
            for _ in range(n - 1):
                court = next(c for c in 'BA' if ready_on(app, gc, c))
                play_on(app, gc, court)
            state = bouts(app, gc)
            assert state['F']['done'] and state['F']['court'] == final, f'{n} divisions: {state["F"]}'
            assert {k: v['court'] for k, v in state.items()} == drawn, f'{n} divisions: a match changed court'
            app.page.close()
    assert not problems, problems


def setup_case(browser):
    """Setup: the split is offered from four divisions; with fewer, or as a pool, the match is on the Final's court; fixed once started."""
    problems = []
    app = local_app(browser, divisions(4), problems)
    page = app.page
    gc = page.evaluate("s=>KSMTest.addGrandChampion(s,{court:'A',name:'Champions',format:'Single Elimination'})", FOUR[:3])
    page.evaluate('KSMTest.app.generatePools({validated:true})')
    app.nav('setup')
    court, final = page.locator(sel('grand-champion-court')), page.locator(sel('grand-champion-finalCourt'))
    options = lambda: court.locator('option').evaluate_all('els=>els.map(e=>e.value)')
    assert options() == ['A', 'B'], options()
    update(app, gc, {'sources': FOUR})
    app.wait_for(lambda: options() == ['A', 'B', 'split'], message='the split offered')
    assert final.count() == 0
    court.select_option('split')
    app.wait_for(lambda: final.count() == 1, message='the Final court choice')
    assert courts(app, gc) == {'SF1': 'A', 'SF2': 'B', 'F': 'A'}, courts(app, gc)
    final.select_option('B')
    app.wait_for(lambda: courts(app, gc) == {'SF1': 'A', 'SF2': 'B', 'F': 'B'}, message='the Final on Court B')
    # Each phone and desktop width shows the fields without overflow.
    for width in (390, 1280):
        page.set_viewport_size({'width': width, 'height': 900})
        assert page.evaluate("()=>{const f=document.querySelector('.setup-gc-fields');return f.scrollWidth<=f.clientWidth}"), width
    update(app, gc, {'sources': FOUR[:3]})
    assert set(courts(app, gc).values()) == {'B'}, courts(app, gc)
    assert court.input_value() == 'B' and final.count() == 0
    update(app, gc, {'sources': FOUR})
    assert courts(app, gc) == {'SF1': 'A', 'SF2': 'B', 'F': 'B'}, courts(app, gc)
    update(app, gc, {'format': 'Round Robin'})
    assert {m['court'] for m in page.evaluate('id=>KSMTest.payload().state.allMatches[id]', gc)} == {'B'}
    update(app, gc, {'format': 'Single Elimination'})
    assert courts(app, gc) == {'SF1': 'A', 'SF2': 'B', 'F': 'B'}, courts(app, gc)
    # A reload keeps it.
    state = page.evaluate('KSMTest.payload().state')
    assert (row_of(state, gc)['court'], row_of(state, gc)['finalCourt'], state['divisionCourts'][gc]) == ('split', 'B', 'split')
    for d in FOUR:
        decide(app, d)
    play_on(app, gc, 'A')
    assert page.evaluate("id=>KSMTest.updateGrandChampion(id,{finalCourt:'A'})", gc), 'the Final court changed after the start'
    # After the start, staff move a match from Overview instead.
    assert page.evaluate("id=>KSMTest.app.KSMCommands.moveMatches(id,['elim:F'],'A')", gc) == {'ok': True}
    play_on(app, gc, 'B')
    assert courts(app, gc)['F'] == 'A', courts(app, gc)
    app.page.close()
    assert not problems, problems


def correction_case(browser):
    """A division corrected after its player started: the new winner is put in, and every match stays on its court."""
    problems = []
    app = local_app(browser, divisions(4), problems)
    gc = split_gc(app, FOUR, 'B')
    for d in FOUR:
        decide(app, d, f'{d} One')
    play_on(app, gc, 'B')
    before = courts(app, gc)
    corrected = next(d for d in FOUR if any(d in (m['white'] + m['red']) for m in bouts(app, gc).values() if m['done']))
    gct.reopen(app, corrected)
    decide(app, corrected, f'{corrected} Two')
    app.nav('setup')
    gct.open_decision(app) if app.page.evaluate('KSMTest.grandChampionQuestion()') is None else None
    gct.choose(app, 'rebuild')
    now = bouts(app, gc)
    assert any(f'{corrected} Two' in (m['white'], m['red']) and not m['done'] for m in now.values()), now
    assert courts(app, gc) == before, courts(app, gc)
    app.page.close()
    assert not problems, problems


def main():
    with sync_playwright() as p:
        browser = launch_chromium(p)
        whole_bracket_case(browser)
        setup_case(browser)
        correction_case(browser)
        browser.close()
    print('PASS a grand champion split between the courts: draw, Setup and corrections')


if __name__ == '__main__':
    main()
