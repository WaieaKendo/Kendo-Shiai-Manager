"""A move never changes the match a court has open (#13 PR 2), whatever the moved match's place in the queue.

A match moved to a court (or back to it) can come before the one the court has open. The court stays on its match, with its
points, pad, clock and claim: the next point is saved on it, on every device; the moved match is played after it. Two devices
(a director on Overview, the court), and one device without a cloud. Names and selectors: tests/ksm_move.py.
"""
import importlib.util
import os
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, app_path
from ksm_browser import launch_chromium
from ksm_server import local_worker
import ksm_move as mv

_spec = importlib.util.spec_from_file_location('notice', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'move-match-notice-test.py'))
n = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(n)
ELIM, KIDS = n.ELIM, n.KIDS


def division(name, fmt, court, count, prefix=None):
    return {'name': name, 'format': fmt, 'court': court, 'entrants': n.entrants(prefix or name, count)}


def tournament(browser, base, problems, name, *divisions):
    n.DIVISIONS = list(divisions)
    return n.tournament(browser, base, problems, name)


def shown(app):
    s = app.court_screen()
    return s['white'], s['red']


def on(app, names, what):
    app.wait_for(lambda: all(x in y for x, y in zip(names, shown(app))), message=f'{app.name}, {what}: on {names}, not {shown(app)}')


def stays(app, names, what):
    """The screen is on `names` now and after the update's late work."""
    app.page.wait_for_timeout(300)
    assert all(x in y for x, y in zip(names, shown(app))), f'{app.name}, {what}: switched from {names} to {shown(app)}'


def scored(app, div=ELIM):
    """{(white, red): (white's points, red's points)} of the unfinished matches with points."""
    return {(m['white'], m['red']): (m['wp'], m['rp']) for m in n.state_of(app)['allMatches'][div] if (m['wp'] or m['rp']) and not m['done']}


def first_on(app, court, div=ELIM):
    return next(m for m in n.state_of(app)['allMatches'][div] if m['court'] == court and not m['done'] and m['white'] and m['red'])


def pointer(app, court):
    s = n.state_of(app)
    cs = s['courtState'][court]
    m = s['allMatches'][cs['division']][cs['index']]
    return m['white'], m['red']


def names_of(m):
    return m['white'], m['red']


def on_card(app, court, names):
    text = mv.card(app, court).inner_text()
    return all(x in text for x in names)


def receiving_case(browser, base, problems, fmt, what, prepare, before):
    """Court B is on its match when Court A's next one, earlier in the order, is moved to it."""
    director, tid = tournament(browser, base, problems, f'{fmt}, {what}', division(ELIM, fmt, 'split', 8))
    b = n.court_device(browser, base, problems, director, tid, 'B', 'Court B')
    tv = KsmApp.open_device(browser, base, 'TV', problems, app_path(tid, 'tv', 'B'))
    mine = names_of(first_on(b, 'B'))
    on(b, mine, 'before')
    prepare(b)
    b.wait_idle()
    n.sync(b, director)
    clock = b.page.evaluate("document.querySelector('[data-testid=\"timer-toggle\"]')?.innerText")
    box = mv.open_panel(director, 'A')
    mv.next_button(box).click()
    n.sync(director, b, tv)
    entries = n.state_of(director)['matchCourts'][ELIM]
    moved = next(m for m in n.state_of(director)['allMatches'][ELIM] if mv.key_of(director, m) in entries)
    label = f'{fmt}, {what}'
    stays(b, mine, label)
    assert b.page.evaluate("document.querySelector('[data-testid=\"timer-toggle\"]')?.innerText") == clock, f'{label}: the clock changed'
    n.shows(b, n.QUEUED)
    assert moved['white'] in mv.notice(b).inner_text()
    assert on_card(director, 'B', mine) and on_card(director, 'B', names_of(moved)), f'{label}: Overview: {mv.card(director, "B").inner_text()}'
    tv.wait_for(lambda: mine[0] in tv.tv_screen()['white'] and moved['white'] in str(tv.tv_upcoming()[0]),
                message=f'{label}: the TV shows the open match, then the moved one: {tv.tv_screen()} {tv.tv_upcoming()}')

    b.score_point('R', 'K')
    b.wait_idle()
    n.sync(b, director)
    want = {mine: (before, ['K'])}
    assert scored(b) == want and scored(director) == want, f'{label}: the point went to {scored(b)} / {scored(director)}, not {want}'
    assert pointer(director, 'B') == mine

    # Reload, a second device on the court, Undo and Redo.
    n.reload(b, 'B')
    stays(b, mine, f'{label}: reload')
    b.undo()
    stays(b, mine, f'{label}: Undo')
    b.redo()
    b.wait_idle()
    stays(b, mine, f'{label}: Redo')
    assert scored(b) == want, f'{label}: after Undo and Redo {scored(b)}'
    n.sync(b, director)
    second = n.court_device(browser, base, problems, director, tid, 'B', 'Second device')
    stays(second, mine, f'{label}: a second device')
    second.close()
    # The division picked again.
    b.page.evaluate('d => KSMTest.app.selectScorekeeperDivision(d)', ELIM)
    stays(b, mine, f'{label}: the division picked again')
    b.wait_idle()

    # Next Match: the first ready match in the normal order. Taken back, the court is on its match again.
    b.next_match(settle=True)
    on(b, names_of(moved), f'{label}: Next Match')
    b.wait_idle()
    b.undo()
    on(b, mine, f'{label}: Next Match undone')
    b.wait_idle()
    n.sync(b, director)
    director.save_now('another save')
    n.sync(director, b)
    stays(b, mine, f'{label}: Next Match undone, then an update')
    assert scored(b) == want, f'{label}: {scored(b)}'
    for d in (tv, director, b):
        d.close()


def left_and_back_case(browser, base, problems):
    """The court looks at another division with its match half played: it finds that match again, not the moved one."""
    director, tid = tournament(browser, base, problems, 'Left and back', division(ELIM, 'Single Elimination', 'split', 8), division(KIDS, 'Round Robin', 'B', 3, 'Kid'))
    b = n.court_device(browser, base, problems, director, tid, 'B', 'Court B')
    b.switch_division(ELIM)
    mine = names_of(first_on(b, 'B'))
    b.score_point('W', 'M')
    b.switch_division(KIDS)
    b.wait_idle()
    n.sync(b, director)
    n.move(director, ['elim:QF2'], 'B', b)
    b.switch_division(ELIM)
    stays(b, mine, 'back in the division')
    b.score_point('R', 'K')
    b.wait_idle()
    assert scored(b) == {mine: (['M'], ['K'])}, scored(b)
    director.close()
    b.close()


def moved_back_case(browser, base, problems):
    """A match is moved back to Court A while Court A is on a later one."""
    director, tid = tournament(browser, base, problems, 'Moved back', division(ELIM, 'Round Robin', 'A', 4))
    a = n.court_device(browser, base, problems, director, tid, 'A', 'Court A')
    second = n.state_of(director)['allMatches'][ELIM][1]
    key = mv.key_of(director, second)
    n.move(director, [key], 'B', a)
    a.score_point('W', 'M')
    a.next_match(settle=True)
    mine = names_of(n.state_of(a)['allMatches'][ELIM][2])
    on(a, mine, 'the third match')
    a.score_point('W', 'D')
    a.wait_idle()
    n.sync(a, director)
    n.move(director, [key], 'A', a)
    stays(a, mine, 'a move back')
    assert second['white'] in a.page.locator('#score').inner_text(), 'the match moved back is not in the queue'
    a.score_point('R', 'K')
    a.wait_idle()
    n.sync(a, director)
    assert scored(director) == {mine: (['D'], ['K'])}, scored(director)
    a.next_match(settle=True)
    on(a, names_of(second), 'Next Match after a move back')
    director.close()
    a.close()


def conflict_case(browser, base, problems):
    """The move reaches the court through its own save (a 409): the pointer it saves is its match too."""
    director, tid = tournament(browser, base, problems, 'Conflict', division(ELIM, 'Single Elimination', 'split', 8))
    b = n.court_device(browser, base, problems, director, tid, 'B', 'Court B')
    mine = names_of(first_on(b, 'B'))
    b.hold_next_save()
    b.score_point('W', 'M')
    b.wait_held_save()
    assert mv.run(director, 'moveMatches', ELIM, ['elim:QF2'], 'B') == {'ok': True}
    director.wait_idle()
    b.release_save()
    b.wait_idle()
    stays(b, mine, 'a save conflict')
    n.sync(b, director)
    assert pointer(director, 'B') == mine, f'the saved pointer: {pointer(director, "B")}'
    b.score_point('R', 'K')
    b.wait_idle()
    assert scored(b) == {mine: (['M'], ['K'])}, scored(b)
    director.close()
    b.close()


def no_show_case(browser, base, problems):
    """A No Show rebuilds the pool's bouts: the court open on one of them, nothing started, stays on it."""
    director, tid = tournament(browser, base, problems, 'No Show', division(ELIM, 'Round Robin', 'A', 4))
    a = n.court_device(browser, base, problems, director, tid, 'A', 'Court A')
    bouts = n.state_of(director)['allMatches'][ELIM]
    # Every bout but the last goes to B and back: the court is on the last one.
    keys = [mv.key_of(director, m) for m in bouts]
    n.move(director, keys[:-1], 'B', a)
    last = {bouts[-1]['white'], bouts[-1]['red']}
    a.wait_for(lambda: set(shown(a)) == last, message=f'Court A on its last match: {shown(a)}')
    a.save_now('the pointer')
    n.sync(a, director)
    n.move(director, keys[:-1], 'A', a)
    assert set(shown(a)) == last, shown(a)
    gone = next(i for i, c in enumerate(n.state_of(director)['competitors']) if c['name'] not in last)
    director.page.evaluate('''i => { const a = KSMTest.app, c = a.state.competitors[i];
      a.applyIndividualNoShow(c.division, c.name); a.criticalAutoSave('No Show'); }''', gone)
    n.sync(director, a)
    a.page.wait_for_timeout(300)
    assert len(n.state_of(a)['allMatches'][ELIM]) == 3
    assert set(shown(a)) == last and set(pointer(director, 'A')) == last, f'No Show: {shown(a)}, pointer {pointer(director, "A")}, not {last}'
    director.close()
    a.close()


def one_device_case(browser, problems):
    """No cloud, one device: Court B left for Overview, a match moved to it, Court B opened again."""
    page = browser.new_page()
    page.on('dialog', lambda d: d.dismiss() if d.message.startswith('Create Staff') else d.accept())
    page.on('pageerror', lambda e: problems.append(f'one device: {e}'))
    app = KsmApp.local(page)
    for points in ([], ['M']):
        app.configure([division(ELIM, 'Single Elimination', 'split', 8)])
        app.open_court('B')
        mine = names_of(first_on(app, 'B'))
        for p in points:
            app.score_point('W', p)
        mv.next_button(mv.open_panel(app, 'A')).click()
        app.open_court('B')
        stays(app, mine, f'one device, points {points}')
        app.score_point('R', 'K')
        assert scored(app) == {mine: (points, ['K'])}, scored(app)
        app.next_match(settle=True)
        on(app, names_of(n.bout(app, 'QF2')), 'one device, Next Match')
    page.close()


def main():
    problems = []
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        point, clock, nothing = (lambda d: d.score_point('W', 'M')), (lambda d: d.click('timer-toggle')), (lambda d: None)
        for fmt, what, prepare, before in (('Single Elimination', 'a point', point, ['M']), ('Single Elimination', 'the clock running', clock, []),
                                           ('Single Elimination', 'nothing started', nothing, []), ('Round Robin', 'a point', point, ['M'])):
            receiving_case(browser, base, problems, fmt, what, prepare, before)
        left_and_back_case(browser, base, problems)
        moved_back_case(browser, base, problems)
        conflict_case(browser, base, problems)
        no_show_case(browser, base, problems)
        one_device_case(browser, problems)
        assert not problems, '\n'.join(problems)
        browser.close()
    print('PASS a move leaves the court on the match it has open; the next point is saved on that match')


if __name__ == '__main__':
    main()
