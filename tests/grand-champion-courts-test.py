"""#210: a court goes on by itself from a grand champion that waits for its divisions, and stays on a match in use.

The helpers are grand-champion-test.py's (this file is its own, so each stays within the suite's time limit per file).
"""
import importlib.util
from pathlib import Path

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, app_path, sel, fetch_record
from ksm_browser import launch_chromium
from ksm_server import local_worker

_spec = importlib.util.spec_from_file_location('grand_champion', Path(__file__).resolve().parent / 'grand-champion-test.py')
gct = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gct)
ON_A = gct.ON_A
division = gct.division
local_app = gct.local_app
bracket_gc = gct.bracket_gc
decide = gct.decide
reopen = gct.reopen
gc_matches = gct.gc_matches

def on_court(app, court='B'):
    """What `court`'s own screen shows and where its shared pointer is, with nothing pressed."""
    app.page.evaluate('KSMTest.app.renderScore()')
    screen = app.court_screen()
    return screen['division'], app.page.evaluate('c=>KSMTest.app.state.courtState[c].division', court), {screen['white'], screen['red']}


def court_moves_on_case(browser):
    """#210 review: a court whose grand champion has no match to play goes on to the next ready match on that court by
    itself, never off a match in use, nor off a grand champion that can be played. A pool of winners changes nothing."""
    problems = []
    women_on_b = [ON_A[0], division('Women', 'B', 'Cora', 'Dee')]

    def ready_on_b(divisions=women_on_b):
        """The grand champion open on Court B, both players known, nothing scored."""
        app = local_app(browser, divisions, problems)
        gc = bracket_gc(app, ['Open', 'Women'])
        decide(app, 'Open')
        app.open_court('B')
        app.page.evaluate("()=>{KSMTest.app.selectScorekeeperDivision('Women');KSMTest.play([['W','M']]);}")
        app.switch_division('Champions')
        app.wait_for(lambda: app.court_screen()['division'] == 'Champions', message='the grand champion open on Court B')
        return app, gc

    # The director reopens Women while the grand champion is open there with no points.
    app, gc = ready_on_b()
    reopen(app, 'Women')
    assert on_court(app) == ('Women', 'Women', {'Cora', 'Dee'}), f'Women reopened: {on_court(app)}'
    assert app.page.evaluate("KSMTest.app.buildTV3ViewModel('B').match?.division") == 'Women'
    app.page.close()

    # Not off a match with a point or a hansoku.
    for what in ('point', 'hansoku'):
        app, gc = ready_on_b()
        if what == 'point':
            app.score_point('W', 'M')
        else:
            app.hansoku('W')
        reopen(app, 'Women')
        got = on_court(app)
        assert got[:2] == ('Champions', gc), f'the court left a match with a {what}: {got}'
        app.page.close()

    # A clock that was started (running or paused) does not hold a court on a match that lost its player: the match is no
    # longer on the screen, so nobody could stop the clock or press Continue there.
    for paused in (False, True):
        app, gc = ready_on_b()
        app.wait_timer_mounted()
        app.click('timer-toggle')
        app.wait_for(lambda: app.timer()['status'] == 'Running', message='the clock started')
        if paused:
            app.click('timer-toggle')
            app.wait_for(lambda: app.timer()['status'] != 'Running', message='the clock paused')
        reopen(app, 'Women')
        assert on_court(app) == ('Women', 'Women', {'Cora', 'Dee'}), f'Women reopened, clock paused={paused}: {on_court(app)}'
        app.page.close()

    # A match moved to the court, ready at once or later (its last match is decided on Court A).
    for later in (False, True):
        app = local_app(browser, [division('Open', 'A', 'Aki', 'Ben', 'Cal', 'Dan'), ON_A[1]], problems)
        gc = bracket_gc(app, ['Open', 'Women'])
        app.open_court('B')
        assert on_court(app)[:2] == ('Champions', gc), on_court(app)
        key = app.page.evaluate("f=>KSMTest.app.matchCourtKey(KSMTest.app.state.allMatches.Open.find(m=>f?m.elimNodeId==='F':m.white&&m.red))", later)
        assert app.page.evaluate("k=>KSMTest.app.KSMCommands.moveMatches('Open',[k],'B')", key) == {'ok': True}
        if later:
            assert on_court(app)[:2] == ('Champions', gc), 'the moved Final cannot start yet'
            for _ in range(2):
                decide(app, 'Open')
            app.open_court('B')
        assert on_court(app)[:2] == ('Open', 'Open'), f'moved, ready {"later" if later else "at once"}: {on_court(app)}'
        app.page.close()

    # Picked by hand, with a match that can start: it stays, though Masters is ready on this court too.
    app, gc = ready_on_b([*women_on_b, division('Masters', 'B', 'Eli', 'Fay')])
    app.page.evaluate('KSMTest.app.renderAll()')
    assert on_court(app)[:2] == ('Champions', gc), on_court(app)
    app.open_court('B')
    assert on_court(app)[:2] == ('Champions', gc), on_court(app)
    app.page.close()
    assert not problems, problems


def idle_court_pool_case(browser):
    """#210 review: a court with nothing of its own does not go to a pool of winners when it is drawn (as before)."""
    problems = []
    app = local_app(browser, ON_A, problems)
    pool = app.page.evaluate("KSMTest.addGrandChampion(['Open','Women','Masters'],{court:'B',name:'Pool',format:'Round Robin'})")
    app.page.evaluate('KSMTest.app.generatePools({validated:true})')
    was = app.page.evaluate('KSMTest.app.state.courtState.B')
    for div in ('Open', 'Women', 'Masters'):
        decide(app, div)
    assert gc_matches(app, pool), 'the pool is not drawn'
    got = app.page.evaluate('KSMTest.app.state.courtState.B')
    assert got['division'] == was['division'], f'a newly drawn pool opened itself on an idle court: {was} -> {got}'
    app.page.close()
    assert not problems, problems


def court_moves_on_devices_case(browser, base):
    """#210 review: the same with the director on another device, the TV and the overlay, and after a reload."""
    problems = []
    a = KsmApp.open_device(browser, base, 'A', problems, tournament_name='Court moves on')
    tid = a.create_tournament(); a.wait_idle()
    a.page.evaluate('entries=>KSMTest.configure(entries)', [ON_A[0], division('Women', 'B', 'Cora', 'Dee')])
    a.page.evaluate('KSMTest.app.setDraw({generated:false})')
    bracket_gc(a, ['Open', 'Women'])
    decide(a, 'Open'); a.save_now(); a.wait_idle()
    b = KsmApp.open_device(browser, base, 'B', problems, f'?tournament={tid}')
    b.staff_login(); b.wait_idle(); b.open_court('B')
    b.score_point('W', 'M'); b.next_match(); b.wait_idle()
    b.switch_division('Champions'); b.wait_idle()
    ctx = browser.new_context(service_workers='block')
    tv, overlay = ctx.new_page(), ctx.new_page()
    tv.goto(base + app_path(tid, 'tv', 'B')); tv.wait_for_selector(sel('tv-display'))
    overlay.goto(f'{base}/t/{tid}/overlay/b'); overlay.wait_for_selector(sel('overlay-info'))
    a.wait_revision(fetch_record(base, tid)['revision'])
    reopen(a, 'Women'); a.save_now(); a.wait_idle()
    b.wait_revision(fetch_record(base, tid)['revision'])
    b.wait_for(lambda: b.court_screen()['division'] == 'Women', message='Court B on the reopened Women final')
    for page, testid in ((tv, 'tv-display'), (overlay, 'overlay')):
        page.wait_for_function("id=>{const t=document.querySelector(`[data-testid=${id}]`)?.innerText||'';return /cora/i.test(t)&&/dee/i.test(t)&&!/aki/i.test(t)}", arg=testid)
    b.reload(); b.wait_idle(); b.open_court('B')
    assert b.court_screen()['division'] == 'Women', b.court_screen()
    ctx.close()
    assert not problems, problems
    a.close(); b.close()


def main():
    with sync_playwright() as p:
        browser = launch_chromium(p)
        court_moves_on_case(browser)
        idle_court_pool_case(browser)
        with local_worker() as base:
            court_moves_on_devices_case(browser, base)
        browser.close()
    print('PASS a court goes on from a waiting grand champion, on every device and after a reload')


if __name__ == '__main__':
    main()
