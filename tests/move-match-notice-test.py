"""Moving matches (#13 PR 2), two devices: the receiving court's notice, and the director told of a refused move.

A director (Overview) and court devices against a throwaway `wrangler dev`. Elim (8) on Court A, Kids (pool of 3) on
Court B. Names and selectors: tests/ksm_move.py.
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, app_path, sel
from ksm_browser import launch_chromium
from ksm_server import local_worker
import ksm_move as mv

ELIM, KIDS = 'Elim', 'Kids'
FIRST = 'Finish this match first'
QUEUED = "Added to this court's queue"


def entrants(prefix, n):
    return [{'name': f'{prefix} {i:02d}', 'dojo': f'{prefix} Dojo {i:02d}', 'seed': '', 'status': 'Checked'} for i in range(1, n + 1)]


DIVISIONS = [
    {'name': ELIM, 'format': 'Single Elimination', 'court': 'A', 'entrants': entrants('Elim', 8)},
    {'name': KIDS, 'format': 'Round Robin', 'court': 'B', 'entrants': entrants('Kid', 3)},
]


def state_of(app):
    return app.payload()['state']


def bout(app, node_id):
    return next(m for m in state_of(app)['allMatches'][ELIM] if m.get('elimNodeId') == node_id)


def line(m):
    return f'Moved to this court: {m["white"]} vs {m["red"]} · {ELIM}'


def tournament(browser, base, problems, name):
    director = KsmApp.open_device(browser, base, f'{name} director', problems, tournament_name=name)
    tid = director.create_tournament()
    director.configure(DIVISIONS)
    director.save_now('drawn')
    director.wait_idle()
    return director, tid


def court_device(browser, base, problems, director, tid, court, name):
    d = KsmApp.open_device(browser, base, name, problems, app_path(tid, 'court', court))
    d.wait_generated()
    d.staff_login()
    d.open_court(court)
    d.wait_idle()
    d.wait_revision(director.revision())
    return d


def sync(director, *others):
    director.wait_idle()
    for d in others:
        d.wait_revision(director.revision())


def move(director, keys, court, *others):
    result = mv.run(director, 'moveMatches', ELIM, keys, court)
    assert result == {'ok': True}, result
    sync(director, *others)


def shows(app, text):
    app.wait_for(lambda: mv.notice(app).count() == 1 and text in mv.notice(app).inner_text(),
                 message=f'{app.name}: {text!r} in {mv.notice(app).all_inner_texts()}')


def gone(app):
    app.wait_for(lambda: not mv.notice(app).count(), message=f'{app.name}: no notice, not {mv.notice(app).all_inner_texts()}')


def reload(app, court):
    app.reload()
    app.wait_generated()
    if app.page.locator(sel('staff-auth')).inner_text().strip() != 'Logout':
        app.staff_login()
    app.open_court(court)
    app.wait_idle()


def notice_cases(browser, base, problems):
    director, tid = tournament(browser, base, problems, 'Move notice')
    b = court_device(browser, base, problems, director, tid, 'B', 'Court B')
    # This tab and another tab of the same browser have both opened Court B before the move.
    director.open_court('B')
    director.nav('overview')
    page = director.page.context.new_page()
    tab = KsmApp(page, 'Second tab', problems)
    tab.answers = dict(director.answers)
    page.on('dialog', tab._on_dialog)
    page.on('pageerror', lambda e: problems.append(f'second tab: {e}'))
    page.goto(base + app_path(tid, 'court', 'B'), wait_until='domcontentloaded')
    page.wait_for_function('window.KSMTest && KSMTest.booted()')
    tab.wait_generated()
    if not tab.staff_session():
        tab.staff_login()
    tab.open_court('B')
    tab.wait_idle()
    assert not mv.notice(b).count() and not mv.notice(tab).count(), 'a notice before any move'
    kid = b.current_match()

    qf2 = bout(director, 'QF2')
    mv.next_button(mv.open_panel(director, 'A')).click()
    sync(director, b, tab)
    shows(b, line(qf2))
    assert mv.go_button(b).is_enabled() and mv.dismiss_button(b).is_visible()
    assert b.court_screen()['selected'] == KIDS and b.current_match()['white'] == kid['white'], 'the notice switched the screen'
    shows(tab, line(qf2))  # one laptop: another tab than the mover's is told
    tab.page.close()
    director.open_court('B')
    assert not mv.notice(director).count(), 'the tab that moved it is told'
    director.nav('overview')

    reload(b, 'B')
    shows(b, line(qf2))
    mv.dismiss_button(b).click()
    gone(b)
    reload(b, 'B')
    assert not mv.notice(b).count(), 'a dismissed notice came back'

    # Moved back and moved again: told again. Moved back: the notice goes.
    move(director, ['elim:QF2'], 'A', b)
    move(director, ['elim:QF2'], 'B', b)
    shows(b, line(qf2))
    move(director, ['elim:QF2'], 'A', b)
    gone(b)

    # Several.
    rest = sorted({mv.key_of(director, m) for m in state_of(director)['allMatches'][ELIM] if m.get('elimNodeId') != 'QF1'})
    mv.rest_button(mv.open_panel(director, 'A'), ELIM).click()
    sync(director, b)
    shows(b, f'6 matches moved to this court · {ELIM}')
    move(director, rest, 'A', b)
    gone(b)

    # Started elsewhere before the press: the notice goes, and the press would be refused.
    qf3 = bout(director, 'QF3')
    move(director, ['elim:QF3'], 'B', b)
    shows(b, line(qf3))
    director.page.evaluate("""d => { const a = KSMTest.app, i = a.state.allMatches[d].findIndex(m => m.elimNodeId === 'QF3');
      a.updateMatch(d, i, {wp: ['M']}); a.criticalAutoSave('started'); }""", ELIM)
    sync(director, b)
    gone(b)
    shown = b.court_screen()
    assert mv.run(b, 'goToMovedMatch', ELIM, 'elim:QF3') == {'ok': False, 'reason': 'stale'}
    b.wait_toast(mv.STALE)
    assert b.court_screen() == shown
    director.page.evaluate("""d => { const a = KSMTest.app, i = a.state.allMatches[d].findIndex(m => m.elimNodeId === 'QF3');
      a.updateMatch(d, i, {wp: []}); a.criticalAutoSave('not started after all'); }""", ELIM)
    sync(director, b)
    move(director, ['elim:QF3'], 'A', b)

    # Other matches come first: the notice says how many.
    qf2, qf4 = bout(director, 'QF2'), bout(director, 'QF4')
    move(director, ['elim:QF2'], 'B', b)
    shows(b, line(qf2))
    mv.dismiss_button(b).click()
    move(director, ['elim:QF4'], 'B', b)
    shows(b, line(qf4))
    assert 'after 1 match' in mv.notice(b).inner_text(), mv.notice(b).inner_text()

    # Work only this device has: points on the pad that have not reached the match, its claim alone, a started clock.
    kids_at = state_of(b)['courtState']['B']['index']
    def stays(what):
        shown = (b.court_screen(), b.page.evaluate('JSON.stringify(KSMTest.app.state.score)'))
        assert mv.run(b, 'goToMovedMatch', ELIM, 'elim:QF4') == {'ok': False, 'reason': 'busy'}, what
        assert mv.go_button(b).is_disabled() and FIRST in mv.notice(b).inner_text(), what
        assert (b.court_screen(), b.page.evaluate('JSON.stringify(KSMTest.app.state.score)')) == shown, what
    b.page.evaluate("KSMTest.app.setScore({W: ['M'], R: [], WT: 0, RT: 0})")
    m = state_of(b)['allMatches'][KIDS][kids_at]
    assert not m['wp'] and not m.get('scoredBy'), m
    stays('points only on the pad')
    b.page.evaluate("KSMTest.app.setScore({W: [], R: [], WT: 0, RT: 0})")
    b.page.evaluate("([d, i]) => KSMTest.app.updateMatch(d, i, {scoredBy: {clientId: KSMTest.clientId(), tabId: 'x', name: 'me', at: Date.now()}})", [KIDS, kids_at])
    stays('only the claim')
    b.page.evaluate("([d, i]) => KSMTest.app.updateMatch(d, i, {}, ['scoredBy'])", [KIDS, kids_at])
    b.click('timer-toggle')
    b.wait_for(lambda: mv.go_button(b).is_disabled(), message='Go to match to go off with the clock')
    stays('the clock')
    b.click('timer-toggle')
    b.expect_dialog('Reset this match timer?', accept=True)
    b.click('timer-reset')
    b.wait_for(lambda: mv.go_button(b).is_enabled(), message='Go to match with the clock reset')

    # Points on the current match are never left behind: hansoku alone, then a point too.
    for press in (lambda: b.click('hansoku-white'), lambda: b.score_point('W', 'M')):
        press()
        b.wait_for(lambda: mv.go_button(b).is_disabled(), message='Go to match to be disabled')
        assert FIRST in mv.notice(b).inner_text(), mv.notice(b).inner_text()
        before = (b.court_screen(), state_of(b)['allMatches'][KIDS])
        assert mv.run(b, 'goToMovedMatch', ELIM, 'elim:QF4') == {'ok': False, 'reason': 'busy'}
        assert (b.court_screen(), state_of(b)['allMatches'][KIDS]) == before
    b.wait_idle()
    index = state_of(b)['courtState']['B']['index']
    b.next_match(settle=True)
    b.wait_idle()

    b.wait_for(lambda: mv.go_button(b).is_enabled(), message='Go to match once the match is finished')
    mv.go_button(b).click()
    # The division's first ready match here (QF2), not the one the notice named.
    b.wait_for(lambda: b.court_screen()['selected'] == ELIM and qf2['white'] in b.court_screen()['white'],
               message=f'Court B on the moved division: {b.court_screen()}')
    b.wait_idle()
    state = state_of(b)
    assert state['courtState']['B']['division'] == ELIM, state['courtState']
    played = state['allMatches'][KIDS][index]
    assert played['done'] and played['wp'] == ['M'] and played['wt'] == 1, f'points lost: {played}'
    shows(b, QUEUED)
    assert not mv.go_button(b).count()
    reload(b, 'B')
    shows(b, QUEUED)

    # A spectator sees no control.
    viewer = KsmApp.open_device(browser, base, 'Spectator', problems, app_path(tid))
    viewer.wait_generated()
    viewer.nav('overview')
    viewer.page.locator(sel('live-court-A')).first.wait_for()
    assert not viewer.page.get_by_role('button', name='Move to Court').count()

    # Moved offline: sent later, and the court is told then.
    b.open_court('B')
    b.switch_division(KIDS)
    b.wait_idle()
    sync(b, director)
    director.page.context.set_offline(True)
    assert mv.run(director, 'moveMatches', ELIM, ['elim:SF2'], 'B') == {'ok': True}
    director.page.context.set_offline(False)
    sync(director, b)
    sf2 = bout(director, 'SF2')
    shows(b, f'2 matches moved to this court · {ELIM}')  # QF4 and the semifinal
    assert sf2['court'] == 'B' and state_of(b)['matchCourts'][ELIM]['elim:SF2'] == 'B'
    for d in (director, b, viewer):
        d.close()


def refused_case(browser, base, problems):
    """Court A is already playing the match the director moves: it stays, and the director is told."""
    director, tid = tournament(browser, base, problems, 'Move refused')
    a = court_device(browser, base, problems, director, tid, 'A', 'Court A')
    qf2 = bout(director, 'QF2')
    a.score_point('W', 'M')
    a.wait_idle()
    sync(a, director)
    director.nav('overview')
    a.hold_next_save()
    a.next_match(settle=True)
    a.wait_held_save()
    a.score_point('W', 'M')  # QF2 is being played; Court A's save has not arrived
    mv.next_button(mv.open_panel(director, 'A')).click()
    director.wait_idle()
    a.release_save()
    a.wait_idle()
    director.wait_toast(f'Not moved: {qf2["white"]} vs {qf2["red"]} was already being played on Court A.', timeout=20)
    assert bout(director, 'QF2')['court'] == 'A' and bout(director, 'QF2')['wp'] == ['M']
    director.close()
    a.close()


def refused_with_own_save_case(browser, base, problems):
    """The director learns of a refused move through its own next save (a 409), not a live update."""
    director, tid = tournament(browser, base, problems, 'Refused, own save')
    a = court_device(browser, base, problems, director, tid, 'A', 'Court A')
    qf2 = bout(director, 'QF2')
    a.score_point('W', 'M')
    a.wait_idle()
    sync(a, director)
    director.nav('overview')
    a.hold_next_save()
    a.next_match(settle=True)
    a.wait_held_save()
    a.score_point('W', 'M')
    assert mv.run(director, 'moveMatches', ELIM, ['elim:QF2'], 'B') == {'ok': True}
    director.wait_idle()
    director.hold_next_save()
    assert mv.run(director, 'moveMatches', ELIM, ['elim:QF4'], 'B') == {'ok': True}
    director.wait_held_save()
    a.release_save()
    a.wait_idle()
    director.release_save()
    director.wait_toast(f'Not moved: {qf2["white"]} vs {qf2["red"]} was already being played on Court A.', timeout=20)
    director.wait_idle()
    assert (bout(director, 'QF2')['court'], bout(director, 'QF2')['wp']) == ('A', ['M']) and bout(director, 'QF4')['court'] == 'B'

    # Refused in the save of the move itself: the conflict's own notice says it, and stays.
    sync(director, a)
    director.hold_next_save()
    assert mv.run(director, 'moveMatches', ELIM, ['elim:QF3'], 'B') == {'ok': True}
    director.wait_held_save()
    a.next_match(settle=True)
    a.score_point('W', 'M')
    a.wait_idle()
    director.release_save()
    director.wait_toast('Match court', timeout=20)
    director.wait_idle()
    assert bout(director, 'QF3')['court'] == 'A' and 'Not moved' not in director.toast(), director.toast()
    director.close()
    a.close()


def moved_back_and_started_case(browser, base, problems):
    """Moved back by another device and started, in one update: nothing says that the move did not happen."""
    director, tid = tournament(browser, base, problems, 'Moved back and started')
    a = court_device(browser, base, problems, director, tid, 'A', 'Court A')
    for court in 'BAB':
        move(director, ['elim:QF1'], court, a)
    director.page.context.set_offline(True)
    assert mv.run(a, 'moveMatches', ELIM, ['elim:QF1'], 'A') == {'ok': True}
    a.open_court('A')
    a.page.evaluate("""d => { const a = KSMTest.app, i = a.state.allMatches[d].findIndex(m => m.elimNodeId === 'QF1');
      a.updateMatch(d, i, {wp: ['M']}); a.criticalAutoSave('started'); }""", ELIM)
    a.wait_idle()
    director.page.context.set_offline(False)
    director.wait_revision(a.revision(), timeout=30)
    q = bout(director, 'QF1')
    assert q['court'] == 'A' and q['wp'] == ['M'], q
    director.wait_toast(f'Not on Court B: {q["white"]} vs {q["red"]} is being played on Court A.')
    director.close()
    a.close()


def storage_refused_case(browser, base, problems):
    """A browser that cannot keep what the court has seen: the notice still shows, and Dismiss still works."""
    director, tid = tournament(browser, base, problems, 'Storage refused')
    b = court_device(browser, base, problems, director, tid, 'B', 'Court B')
    b.page.evaluate("""() => { const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) { if (k.startsWith('ksm.movedSeen')) throw new Error('full'); return set.call(this, k, v); };
      Object.keys(localStorage).filter(k => k.startsWith('ksm.movedSeen')).forEach(k => localStorage.removeItem(k)); }""")
    b.open_court('B')
    move(director, ['elim:QF2'], 'B', b)
    shows(b, line(bout(director, 'QF2')))
    mv.dismiss_button(b).click()
    gone(b)
    move(director, ['elim:QF4'], 'B', b)
    shows(b, line(bout(director, 'QF4')))
    director.close()
    b.close()


def main():
    problems = []
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        notice_cases(browser, base, problems)
        refused_case(browser, base, problems)
        refused_with_own_save_case(browser, base, problems)
        moved_back_and_started_case(browser, base, problems)
        storage_refused_case(browser, base, problems)
        assert not problems, '\n'.join(problems)
        browser.close()
    print('PASS the receiving court is told once of moved matches and keeps its points; the director is told of a refused move')


if __name__ == '__main__':
    main()
