"""#302, single elimination: a court stays on its open match when an earlier one of its division is reopened, live, after a
reload and through a save conflict, with and without a point.

The other screens and the guards are stay-on-open-match-screens-test.py, the split pools case is
stay-on-open-match-pools-test.py (each file stays within the suite's time limit).
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel, fetch_record
from ksm_browser import launch_chromium
from ksm_server import local_worker

PEOPLE = ['Aki', 'Ben', 'Cal', 'Dan', 'Eli', 'Fay', 'Gus', 'Hal']


def bracket(name='Kyu', people=PEOPLE):
    return {'name': name, 'format': 'Single Elimination', 'court': 'A',
            'entrants': [{'name': p, 'dojo': f'{p} Dojo', 'seed': '', 'status': 'Checked'} for p in people]}


def matches(app, division='Kyu'):
    return app.payload()['state']['allMatches'][division]


def bouts(app):
    return {m['elimNodeId']: m for m in matches(app)}


def names(m):
    return {m['white'], m['red']}


def on_screen(court):
    court.page.evaluate('KSMTest.app.renderScore()')
    s = court.court_screen()
    return {s['white'], s['red']}


def arrives(app, base, tid):
    """The newest save has reached `app`; nothing is pressed there."""
    app.wait_idle(); app.wait_revision(fetch_record(base, tid)['revision']); app.wait_idle()


def scored(app):
    return {node: (m['wp'] + m['rp'], bool(m.get('done'))) for node, m in bouts(app).items() if m['wp'] or m['rp'] or m.get('done')}


def qf2_open(browser, base, tag, problems, divisions=()):
    """A desk (on Court B, so it never moves Court A's pointer) and Court A's tablet, QF1 finished there and QF2 open:
    the desk, the tablet, the tournament and the QF1-QF3 players."""
    desk = KsmApp.open_device(browser, base, 'Desk', problems, tournament_name=f'Stay {tag}')
    tid = desk.create_tournament(); desk.wait_idle()
    desk.configure([bracket(), *divisions])
    desk.page.evaluate("KSMTest.app.chooseCourt('B')")
    desk.save_now(); desk.wait_idle()
    court = KsmApp.open_device(browser, base, 'Court A', problems, f'?tournament={tid}')
    court.staff_login(); court.wait_idle(); court.open_court('A'); court.switch_division('Kyu'); court.wait_idle()
    players = {node: names(m) for node, m in bouts(court).items() if m['white'] and m['red']}
    assert on_screen(court) == players['QF1'], (tag, on_screen(court))
    court.score_point('W', 'M'); court.next_match(settle=True); court.wait_idle()
    assert on_screen(court) == players['QF2'], (tag, on_screen(court))
    arrives(desk, base, tid)
    return desk, court, tid, players


def finish(court):
    """One point for White and Next Match. A bout the desk reopened still shows as scored there: taken over first."""
    court.wait_idle()
    if court.page.locator(sel('match-claim-take-over')).is_visible():
        court.take_over(); court.wait_idle()
    court.score_point('W', 'M'); court.next_match(settle=True); court.wait_idle()


def reopen(desk, node):
    got = desk.page.evaluate("n => KSMTest.app.KSMCommands.reopenBracketMatch('Kyu', n)", node)
    assert got == {'ok': True}, f'reopen {node}: {got}'
    desk.save_now(); desk.wait_idle()


def check_stays(court, players, label):
    assert on_screen(court) == players['QF2'], f'{label}: Court A left QF2 for {on_screen(court)}'
    pointer = court.page.evaluate('KSMTest.app.state.courtState.A.index')
    assert names(matches(court)[pointer]) == players['QF2'], f'{label}: the pointer left QF2'


def stays_live_case(browser, base, point):
    """The reopen arrives as a live update; the court stays, also after a reload, and the next point is for QF2."""
    tag, problems = f'live, point={point}', []
    desk, court, tid, players = qf2_open(browser, base, tag, problems)
    before = ['M'] if point else []
    if point:
        court.score_point('W', 'M'); court.wait_idle(); arrives(desk, base, tid)
    reopen(desk, 'QF1'); arrives(court, base, tid)
    check_stays(court, players, tag)
    court.reload(); court.wait_idle(); court.open_court('A'); court.wait_idle()
    check_stays(court, players, f'{tag}, after a reload')
    court.score_point('W', 'K'); court.wait_idle()
    assert scored(court) == {'QF2': (before + ['K'], False)}, f'{tag}: the point is not on QF2: {scored(court)}'
    assert not problems, problems
    desk.close(); court.close()


def stays_conflict_case(browser, base, point):
    """The tablet is offline: it presses on QF2 while the desk reopens QF1, then saves into the conflict."""
    tag, problems = f'conflict, point={point}', []
    desk, court, tid, players = qf2_open(browser, base, tag, problems)
    court.watch_conflicts()
    court.page.context.set_offline(True)
    court.score_point('W', 'M')
    if not point:
        court.undo()
    reopen(desk, 'QF1')
    court.page.context.set_offline(False); court.save_now()
    arrives(court, base, tid)
    assert court.conflicts() >= 1, f'{tag}: no save conflict happened'
    check_stays(court, players, tag)
    court.score_point('W', 'K'); court.wait_idle()
    want = {'QF2': ((['M'] if point else []) + ['K'], False)}
    assert scored(court) == want, f'{tag}: the point is not on QF2: {scored(court)}'
    arrives(desk, base, tid)
    assert scored(desk) == want, f'{tag}: the desk has {scored(desk)}'
    assert not problems, problems
    desk.close(); court.close()


def drawn_again_case(browser, base, here, edit=False):
    """A bracket drawn again (Regenerate, or with `edit` two players swapped in Edit Bracket), on the desk or on the
    court's own device (`here`), reuses the match ids: the court on QF2 starts at its first match."""
    problems = []
    desk, court, tid, players = qf2_open(browser, base, f'redraw {here} {edit}', problems)
    reopen(desk, 'QF1'); arrives(court, base, tid)  # nothing is left started, so the division can be drawn again
    device = court if here else desk
    if edit:
        device.pools('Kyu'); device.click('bracket-edit')
        for place in (3, 5):  # QF2 gets another player
            device.page.locator(f'{sel("bracket-edit-slot")}[data-place="{place}"]').click()
        device.click('bracket-edit-save')
    else:
        device.expect_dialog('', accept=True)
        device.regenerate_division('Kyu')
    device.save_now(); device.wait_idle(); arrives(court, base, tid)
    if here:
        court.open_court('A'); court.wait_idle()
    drawn = bouts(court)
    assert not edit or names(drawn['QF2']) != players['QF2'], 'the swap did not change QF2'
    assert on_screen(court) == names(drawn['QF1']), f'drawn again, here={here}, edit={edit}: {on_screen(court)}'
    assert court.page.evaluate('KSMTest.app.state.courtState.A.index') == 0 and not scored(court), scored(court)
    assert not problems, problems
    desk.close(); court.close()


def main():
    with sync_playwright() as p:
        browser = launch_chromium(p)
        with local_worker() as base:
            for here in (False, True):
                drawn_again_case(browser, base, here)
            drawn_again_case(browser, base, here=True, edit=True)  # from the desk: e2e-bracket-editor-sync-test.py
            for point in (False, True):
                stays_live_case(browser, base, point)
                stays_conflict_case(browser, base, point)
        browser.close()
    print('PASS a court stays on its open match when an earlier one is reopened')


if __name__ == '__main__':
    main()
