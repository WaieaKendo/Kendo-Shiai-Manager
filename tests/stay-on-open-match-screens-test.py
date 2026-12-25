"""#302, single elimination: every screen shows the court's open match and the reopened one next; the saves stop; and what
stays as before (another division and back, an open match that loses a player).

The helpers are stay-on-open-match-test.py's (this file is its own, so each stays within the suite's time limit per file).
"""
import importlib.util
from pathlib import Path

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, app_path, sel, fetch_record
from ksm_browser import launch_chromium
from ksm_server import local_worker

_spec = importlib.util.spec_from_file_location('stay_on_open_match', Path(__file__).resolve().parent / 'stay-on-open-match-test.py')
stay = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(stay)
bracket, bouts, names, on_screen, arrives = stay.bracket, stay.bouts, stay.names, stay.on_screen, stay.arrives
qf2_open, reopen, finish = stay.qf2_open, stay.reopen, stay.finish


def guards_case(browser, base):
    """As before #302: picking another division and coming back goes to the first ready match; an open match that loses a
    player is left."""
    problems = []
    desk, court, tid, players = qf2_open(browser, base, 'guards', problems, [bracket('Extra', ['Ivy', 'Jon'])])
    reopen(desk, 'QF1'); arrives(court, base, tid)
    court.switch_division('Extra'); court.wait_idle(); court.switch_division('Kyu'); court.wait_idle()
    assert on_screen(court) == players['QF1'], f'picked again: the first ready match, not {on_screen(court)}'

    # QF1 and QF2 finished, SF1 open with no point; QF1 is reopened, so SF1 loses a player.
    finish(court); finish(court)  # QF1, QF2
    assert on_screen(court) == players['QF3'], on_screen(court)
    finish(court); finish(court)  # QF3, QF4
    sf1 = names(bouts(court)['SF1'])
    assert on_screen(court) == sf1, f'SF1 open: {on_screen(court)}'
    arrives(desk, base, tid)
    reopen(desk, 'QF1'); arrives(court, base, tid)
    assert on_screen(court) == players['QF1'], f'SF1 cannot be played: {on_screen(court)}'

    assert not problems, problems
    desk.close(); court.close()


def screens_case(browser, base):
    """Every screen shows QF2 open and QF1 next; the saves stop; after QF2 the court plays QF1, then QF3."""
    problems = []
    desk, court, tid, players = qf2_open(browser, base, 'screens', problems)
    second = KsmApp.open_device(browser, base, 'Court A 2', problems, f'?tournament={tid}')
    second.staff_login(); second.wait_idle(); second.open_court('A')
    ctx = browser.new_context(service_workers='block')
    tv, overlay = ctx.new_page(), ctx.new_page()
    tv.goto(base + app_path(tid, 'tv', 'A')); tv.wait_for_selector(sel('tv-display'))
    overlay.goto(f'{base}/t/{tid}/overlay/a'); overlay.wait_for_selector(sel('overlay-info'))

    def agree(now, then, label):
        for d in (desk, court, second):
            arrives(d, base, tid)
        for d in (court, second):
            assert on_screen(d) == players[now], f'{label}: {d.name} shows {on_screen(d)}, not {now}'
        summary = desk.page.evaluate("KSMTest.app.courtSummaryFor('A')")
        got = [names(summary['current']), names(summary['onDeck'])]
        assert got == [players[now], players[then]], f'{label}: Overview {got}, not {now} then {then}'
        # A single court's bracket has no list of later matches in its court queue, only the one on the floor.
        floor = court.page.evaluate("""() => ['white', 'red'].map(s => document.querySelector(`#queue .queue-row .${s} b`)?.textContent.trim())""")
        assert set(floor) == players[now], f'{label}: the court queue shows {floor}'
        for page, testid, who in ((tv, 'tv-white-name', now), (tv, 'tv-upcoming-card', then),
                                  (overlay, 'overlay-white', now), (overlay, 'overlay-next', then)):
            wanted = sorted(players[who]) if testid in ('tv-upcoming-card', 'overlay-next') else None
            try:
                page.wait_for_function("""([id, all, any]) => { const t = (document.querySelector(`[data-testid="${id}"]`)?.textContent || '').toLowerCase();
                  return all ? all.every(n => t.includes(n.toLowerCase())) : any.some(n => t.includes(n.toLowerCase())) }""",
                                       arg=[testid, wanted, sorted(players[who])], timeout=10000)
            except Exception:
                shown = page.evaluate('id => document.querySelector(`[data-testid="${id}"]`)?.textContent', testid)
                raise AssertionError(f'{label}: {testid} shows {shown!r}, not {who} {players[who]}') from None

    court.score_point('W', 'M'); court.wait_idle()
    agree('QF2', 'QF3', 'at the start')
    reopen(desk, 'QF1')
    agree('QF2', 'QF1', 'QF1 reopened')
    for d in (desk, court, second):
        arrives(d, base, tid)
    settled = fetch_record(base, tid)['revision']
    desk.page.wait_for_timeout(6000)
    assert fetch_record(base, tid)['revision'] == settled, 'the devices keep saving'
    court.next_match(settle=True); court.wait_idle()
    agree('QF1', 'QF3', 'QF2 finished')
    finish(court)
    agree('QF3', 'QF4', 'QF1 finished again')
    ctx.close()
    assert not problems, problems
    for d in (desk, court, second):
        d.close()


def main():
    with sync_playwright() as p:
        browser = launch_chromium(p)
        with local_worker() as base:
            guards_case(browser, base)
            screens_case(browser, base)
        browser.close()
    print('PASS every screen shows the match the court stays on, and the earlier one next')


if __name__ == '__main__':
    main()
