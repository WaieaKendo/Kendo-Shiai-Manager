"""A move never changes the match a court has open (#13 PR 2): every way a court gets its match but a live update.

Another division picked and back, a match moved back under a later one, a save conflict, a No Show, a device that only looks
on, one device without a cloud. The live update, reload and Undo/Redo: move-match-open-match-test.py, whose helpers these use.
"""
import importlib.util
import os
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp
from ksm_browser import launch_chromium
from ksm_server import local_worker
import ksm_move as mv

_spec = importlib.util.spec_from_file_location('open_match', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'move-match-open-match-test.py'))
_open = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_open)
n, ELIM, KIDS = _open.n, _open.ELIM, _open.KIDS
division, tournament, shown, on, stays = _open.division, _open.tournament, _open.shown, _open.on, _open.stays
scored, first_on, pointer, names_of = _open.scored, _open.first_on, _open.pointer, _open.names_of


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


def watching_case(browser, base, problems):
    """A director who has opened Court A too, and only looks on: its screen follows the court, and its save keeps the pointer."""
    director, tid = tournament(browser, base, problems, 'Looking on', division(ELIM, 'Single Elimination', 'A', 8))
    a = n.court_device(browser, base, problems, director, tid, 'A', 'Court A')
    director.open_court('A')
    n.move(director, ['elim:QF1'], 'B', a)
    n.move(director, ['elim:QF1'], 'A', a)
    a.open_court('A')
    qf2 = names_of(n.bout(a, 'QF2'))
    on(a, qf2, 'QF1 moved away and back')
    a.score_point('W', 'M')
    a.next_match(settle=True)
    qf1 = names_of(n.bout(a, 'QF1'))
    on(a, qf1, 'the match moved back is next')
    a.score_point('W', 'M')
    a.next_match(settle=True)
    a.wait_idle()
    n.sync(a, director)
    a.undo()
    on(a, qf1, 'Next Match undone')
    a.wait_idle()
    n.sync(a, director)
    assert pointer(director, 'A') == qf1, pointer(director, 'A')
    director.save_now('a save')
    n.sync(director, a)
    assert pointer(a, 'A') == qf1 and scored(a) == {qf1: (['M'], [])}
    stays(a, qf1, 'the save of a device that looks on')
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
      a.applyIndividualNoShow(c.division, c.name); a.renderAll(); a.criticalAutoSave('No Show'); }''', gone)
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
        app.score_point('R', 'K')
        app.next_match(settle=True)
        on(app, names_of(n.bout(app, 'QF2')), 'one device, Next Match')
    page.close()


def main():
    problems = []
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        for case in (left_and_back_case, moved_back_case, watching_case, conflict_case, no_show_case):
            case(browser, base, problems)
        one_device_case(browser, problems)
        assert not problems, '\n'.join(problems)
        browser.close()
    print('PASS a move leaves every court on its open match: divisions, moves back, conflicts, No Shows, one device')


if __name__ == '__main__':
    main()
