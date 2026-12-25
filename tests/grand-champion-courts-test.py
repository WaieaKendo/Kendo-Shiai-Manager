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


def ready_match_stays_case(browser):
    """#210: a copy saved before a player was put on a "Winner of" place (another device's save, a save conflict) does not
    move the court off the grand champion match it has ready: the place is filled before the court looks for its match."""
    problems = []
    app = local_app(browser, [ON_A[0], division('Women', 'B', 'Cora', 'Dee'), division('Masters', 'B', 'Eli', 'Fay')], problems)
    gc = bracket_gc(app, ['Open', 'Women'])
    decide(app, 'Open')
    app.open_court('B')
    app.page.evaluate("()=>{KSMTest.app.selectScorekeeperDivision('Women');KSMTest.play([['W','M']]);}")
    app.switch_division('Champions')
    ready = on_court(app)
    assert ready[:2] == ('Champions', gc) and '—' not in ready[2], ready
    for options in ({'preserveLocalDivision': True, 'source': 'live sync'}, {'preserveLocalDivision': True, 'source': 'concurrent rebase'}, {'source': 'tournament load'}):
        app.page.evaluate("""([gc, options]) => {
          const p = KSMTest.app.tournamentPayload(), s = p.state;
          Object.assign(s.singleElimComps[gc].find(c => c.winnerOf === 'Open'), {name: '', dojo: ''});
          const m = s.allMatches[gc][0], side = m.white === 'Aki' || m.white === 'Ben' ? ['white', 'wdojo'] : ['red', 'rdojo'];
          side.forEach(k => { m[k] = ''; }); m.ready = false;
          KSMTest.app.applyTournamentPayload(p, false, {pinnedCourt: 'B', ...options});
        }""", [gc, options])
        assert on_court(app) == ready, f'{options["source"]}: the court left its ready match: {on_court(app)}, was {ready}'
    assert not problems, problems
    app.page.close()


def ready_match_stays_devices_case(browser, base):
    """#210: the same in a real save conflict: Court B decides the last division and opens the grand champion while Court A
    saves. Court B stays on it, and the saved copy (so the TV) has the match and Court B on it."""
    problems = []
    a = KsmApp.open_device(browser, base, 'A', problems, tournament_name='Ready match stays')
    tid = a.create_tournament(); a.wait_idle()
    a.page.evaluate('entries=>KSMTest.configure(entries)', [ON_A[0], division('Juniors', 'A', 'Gus', 'Hal', 'Ivy', 'Jon'),
                                                            division('Women', 'B', 'Cora', 'Dee'), division('Masters', 'B', 'Eli', 'Fay')])
    a.page.evaluate('KSMTest.app.setDraw({generated:false})')
    gc = bracket_gc(a, ['Open', 'Women'])
    decide(a, 'Open'); a.save_now(); a.wait_idle()
    b = KsmApp.open_device(browser, base, 'B', problems, f'?tournament={tid}')
    b.staff_login(); b.wait_idle(); b.open_court('B')
    b.switch_division('Women'); b.wait_idle()
    b.page.context.set_offline(True)
    b.score_point('W', 'M'); b.next_match()
    b.switch_division('Champions')
    ready = on_court(b)
    assert ready[:2] == ('Champions', gc) and '—' not in ready[2], ready
    decide(a, 'Juniors'); a.save_now(); a.wait_idle()
    # The first copy saved after the conflict, before any later save repairs it.
    saved = []
    b.page.on('response', lambda r: saved.append(r) if r.request.method == 'PUT' and r.ok else None)
    b.page.context.set_offline(False); b.save_now(); b.wait_idle()
    assert on_court(b) == ready, f'Court B left its ready match: {on_court(b)}, was {ready}'
    first = saved[0].request.post_data_json
    state = (first.get('payload') or first)['state']
    assert all(c['name'] for c in state['singleElimComps'][gc]), f"the saved copy lost a player: {state['singleElimComps'][gc]}"
    assert state['courtState']['B'] == {'division': gc, 'index': 0}, state['courtState']
    assert not problems, problems
    a.close(); b.close()


def open_match_stays_devices_case(browser, base):
    """#210: Court B has the second semifinal open while the first one waits. When its players come from another device
    (a live save, or a save conflict), Court B stays on the match it has open, with or without a point on it: the next
    point pressed is on that match. The first semifinal comes next."""
    for conflict in (False, True):
        for point in (False, True):
            tag, problems = f'{"conflict" if conflict else "live"}, point={point}', []
            a = KsmApp.open_device(browser, base, 'A', problems, tournament_name=f'Open match stays {tag}')
            tid = a.create_tournament(); a.wait_idle()
            a.page.evaluate('entries=>KSMTest.configure(entries)', gct.FOUR)
            a.page.evaluate('KSMTest.app.setDraw({generated:false})')
            gc = bracket_gc(a, [d['name'] for d in gct.FOUR])
            sources = a.page.evaluate('id=>KSMTest.app.state.singleElimNodes[id].slice(0,2).map(n=>[n.left.team,n.right.team])', gc)
            first, second = [[gct.FOUR[i - 1]['name'] for i in pair] for pair in sources]
            for div in second:
                decide(a, div)
            a.save_now(); a.wait_idle()
            b = KsmApp.open_device(browser, base, 'B', problems, f'?tournament={tid}')
            b.staff_login(); b.wait_idle(); b.open_court('B')
            opened = on_court(b)
            assert opened[:2] == ('Champions', gc) and '—' not in opened[2], f'{tag}: {opened}'
            if conflict:
                b.page.context.set_offline(True)
            if point:
                b.score_point('W', 'M')
            if not conflict:
                b.wait_idle(); a.wait_revision(fetch_record(base, tid)['revision'])
            for div in first:
                decide(a, div)
            a.save_now(); a.wait_idle()
            if conflict:
                b.page.context.set_offline(False); b.save_now()
            b.wait_idle(); b.wait_revision(fetch_record(base, tid)['revision'])
            assert all(name for _, name in gct.comps(b, gc)), f'{tag}: {gct.comps(b, gc)}'
            assert on_court(b) == opened, f'{tag}: Court B left its open match: {on_court(b)}, was {opened}'
            b.score_point('W', 'K'); b.wait_idle()
            scored = {node: m['wp'] for node, m in gct.bouts(b, gc).items()}
            assert scored == {'SF1': [], 'SF2': ['M', 'K'] if point else ['K'], 'F': []}, f'{tag}: {scored}'
            b.next_match(); b.wait_idle()
            nxt = on_court(b)
            assert nxt[0] == 'Champions' and '—' not in nxt[2] and nxt[2] != opened[2], f'{tag}: the first semifinal comes next: {nxt}'
            assert not problems, problems
            a.close(); b.close()


def main():
    with sync_playwright() as p:
        browser = launch_chromium(p)
        court_moves_on_case(browser)
        idle_court_pool_case(browser)
        ready_match_stays_case(browser)
        with local_worker() as base:
            court_moves_on_devices_case(browser, base)
            ready_match_stays_devices_case(browser, base)
            open_match_stays_devices_case(browser, base)
        browser.close()
    print('PASS a court goes on from a waiting grand champion, on every device and after a reload')


if __name__ == '__main__':
    main()
