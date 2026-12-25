"""#302, split pools of 13: Court A's last pool bout makes an earlier Court B quarterfinal ready while Court B has a later one
open. Court B stays on it, the next point is for it, and the earlier quarterfinal comes next: live and through a save
conflict, with and without an earlier point.

Single elimination is stay-on-open-match-test.py.
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, fetch_record
from ksm_browser import launch_chromium
from ksm_server import local_worker

DIV = 'Kyu'
PEOPLE = ['Aki', 'Ben', 'Cal', 'Dan', 'Eli', 'Fay', 'Gus', 'Hal', 'Ivy', 'Jon', 'Kai', 'Lou', 'Max']


def state_of(app):
    return app.payload()['state']


def matches(app):
    return state_of(app)['allMatches'][DIV]


def names(m):
    return {m['white'], m['red']}


def play(desk, court):
    """The desk plays `court`'s next match; the name earlier in the alphabet wins, so no pool is tied."""
    assert desk.page.evaluate("""c => { KSMTest.app.chooseCourt(c); const m = KSMTest.prepareCourt(c); if (!m) return false;
      KSMTest.play([[m.white < m.red ? 'W' : 'R', 'M']]); return true; }""", court), f'nothing to play on Court {court}'


def pool_bouts_left(desk, court):
    return sum(1 for m in matches(desk) if not m.get('championship') and m['court'] == court and not m['done'])


def arrives(app, base, tid):
    app.wait_idle(); app.wait_revision(fetch_record(base, tid)['revision']); app.wait_idle()


def on_screen(tablet):
    tablet.page.evaluate('KSMTest.app.renderScore()')
    s = tablet.court_screen()
    return {s['white'], s['red']}


def scored(app):
    return {i: m['wp'] + m['rp'] for i, m in enumerate(matches(app)) if m.get('championship') and m['court'] == 'B' and (m['wp'] or m['rp'])}


def quarterfinal_open(browser, base, tag, problems):
    """One Court A pool bout is left: Court B's tablet has its second quarterfinal open, the first still waits."""
    desk = KsmApp.open_device(browser, base, 'Desk', problems, tournament_name=f'Pools {tag}')
    tid = desk.create_tournament(); desk.wait_idle()
    desk.configure([{'name': DIV, 'format': 'Round Robin', 'court': 'split',
                     'entrants': [{'name': p, 'dojo': f'{p} Dojo', 'seed': '', 'status': 'Checked'} for p in PEOPLE]}])
    while pool_bouts_left(desk, 'B'):
        play(desk, 'B')
    while pool_bouts_left(desk, 'A') > 1:
        play(desk, 'A')
    desk.save_now(); desk.wait_idle()
    tablet = KsmApp.open_device(browser, base, 'Court B', problems, f'?tournament={tid}')
    tablet.staff_login(); tablet.wait_idle(); tablet.open_court('B'); tablet.wait_idle()
    quarters = [(i, m) for i, m in enumerate(matches(tablet)) if m.get('position') == 'Quarterfinal' and m['court'] == 'B']
    assert [bool(m['white'] and m['red']) for _, m in quarters] == [False, True], f'{tag}: {quarters}'
    later = quarters[1][0]
    assert on_screen(tablet) == names(quarters[1][1]), f'{tag}: {on_screen(tablet)}'
    arrives(desk, base, tid)
    return desk, tablet, tid, quarters[0][0], later


def stays_case(browser, base, conflict, point):
    tag, problems = f'{"conflict" if conflict else "live"}, point={point}', []
    desk, tablet, tid, earlier, later = quarterfinal_open(browser, base, tag, problems)
    open_names = names(matches(tablet)[later])
    before = ['M'] if point else []
    if conflict:
        tablet.watch_conflicts()
        tablet.page.context.set_offline(True)
        # The point is pressed before the tablet knows of the other court's result (and taken back without `point`).
        tablet.score_point('W', 'M')
        if not point:
            tablet.undo()
    elif point:
        tablet.score_point('W', 'M'); tablet.wait_idle(); arrives(desk, base, tid)
    play(desk, 'A'); desk.save_now(); desk.wait_idle()
    ready = matches(desk)[earlier]
    assert ready['white'] and ready['red'], f'{tag}: the earlier quarterfinal is not ready: {ready}'
    if conflict:
        tablet.page.context.set_offline(False); tablet.save_now()
    arrives(tablet, base, tid)
    if conflict:
        assert tablet.conflicts() >= 1, f'{tag}: no save conflict happened'
    assert on_screen(tablet) == open_names, f'{tag}: Court B left its quarterfinal for {on_screen(tablet)}'
    assert state_of(tablet)['courtState']['B'] == {'division': DIV, 'index': later}, f"{tag}: {state_of(tablet)['courtState']}"
    tablet.score_point('W', 'K'); tablet.wait_idle()
    assert scored(tablet) == {later: before + ['K']}, f'{tag}: the point is not on the open match: {scored(tablet)}'
    arrives(desk, base, tid)
    assert scored(desk) == {later: before + ['K']}, f'{tag}: the desk has {scored(desk)}'
    queue = tablet.page.evaluate("""() => [...document.querySelectorAll('#queue .queue-row')].slice(0, 2)
      .map(r => ['white', 'red'].map(s => r.querySelector(`.${s} b`)?.textContent.trim()))""")
    assert [set(r) for r in queue] == [open_names, names(ready)], f'{tag}: the court queue {queue}'
    tablet.next_match(settle=True); tablet.wait_idle()
    assert on_screen(tablet) == names(ready), f'{tag}: the earlier quarterfinal comes next, not {on_screen(tablet)}'
    assert not problems, problems
    desk.close(); tablet.close()


def main():
    with sync_playwright() as p:
        browser = launch_chromium(p)
        with local_worker() as base:
            for conflict in (False, True):
                for point in (True, False):
                    stays_case(browser, base, conflict, point)
        browser.close()
    print('PASS a split court stays on its quarterfinal when an earlier one becomes ready')


if __name__ == '__main__':
    main()
