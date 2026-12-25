"""#210: a court moved off its grand champion match, because one of its players was taken back, stays on the match it shows
when the first one is ready again, on every device.

The helpers are grand-champion-courts-test.py's (this file is its own, so each stays within the suite's time limit per file).
"""
import importlib.util
from pathlib import Path

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, app_path, sel, fetch_record
from ksm_browser import launch_chromium
from ksm_server import local_worker

_spec = importlib.util.spec_from_file_location('grand_champion_courts', Path(__file__).resolve().parent / 'grand-champion-courts-test.py')
courts = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(courts)
gct, on_court = courts.gct, courts.on_court
division, bracket_gc, decide, reopen = gct.division, gct.bracket_gc, gct.decide, gct.reopen


def four_ready_on_b(browser, base, tag, problems, more=()):
    """Four decided divisions and Court B open on SF1 of their grand champion, nothing scored: both devices, the
    tournament, the grand champion, SF1's divisions and the players of both semifinals. `more`: other divisions."""
    a = KsmApp.open_device(browser, base, 'A', problems, tournament_name=f'Moved off {tag}')
    tid = a.create_tournament(); a.wait_idle()
    a.page.evaluate('entries=>KSMTest.configure(entries)', [*gct.FOUR, *more])
    a.page.evaluate('KSMTest.app.setDraw({generated:false})')
    gc = bracket_gc(a, [d['name'] for d in gct.FOUR])
    first = [gct.FOUR[i - 1]['name'] for i in a.page.evaluate('id=>{const n=KSMTest.app.state.singleElimNodes[id][0];return [n.left.team,n.right.team]}', gc)]
    for d in gct.FOUR:
        decide(a, d['name'])
    a.save_now(); a.wait_idle()
    b = KsmApp.open_device(browser, base, 'B', problems, f'?tournament={tid}')
    b.staff_login(); b.wait_idle(); b.open_court('B')
    if more:
        b.switch_division('Champions')
    b.wait_idle()
    sides = {node: {m['white'], m['red']} for node, m in gct.bouts(b, gc).items()}
    assert on_court(b) == ('Champions', gc, sides['SF1']), f'{tag}: {on_court(b)}'
    a.wait_revision(fetch_record(base, tid)['revision'])
    return a, b, tid, gc, first, sides


def arrives(b, base, tid):
    """The newest save has reached `b`; nothing is drawn or pressed there."""
    b.wait_idle(); b.wait_revision(fetch_record(base, tid)['revision']); b.wait_idle()


def moved_off_stays_devices_case(browser, base):
    """#210 review: Court B is moved off SF1 because the director reopened one of its divisions, and shows SF2. Nobody else
    moved the court, so when that division is decided again (a live save, or a save conflict) Court B stays on SF2: the
    first point pressed there, and Next Match, are for SF2. TV, overlay, Overview and a second Court B agree."""
    for conflict in (False, True):
        for press in ('point', 'next'):
            tag, problems = f'{"conflict" if conflict else "live"}, {press}', []
            a, b, tid, gc, first, sides = four_ready_on_b(browser, base, tag, problems)
            reopen(a, first[0]); a.save_now(); a.wait_idle(); arrives(b, base, tid)
            assert on_court(b)[2] == sides['SF2'], f'{tag}: Court B goes on to SF2: {on_court(b)}'
            if conflict:
                b.page.context.set_offline(True)
            decide(a, first[0]); a.save_now(); a.wait_idle()
            saved = []
            b.page.on('response', lambda r: saved.append(r) if r.request.method == 'PUT' and r.ok else None)
            if conflict:
                b.page.context.set_offline(False); b.save_now()
            arrives(b, base, tid)
            if conflict:  # the first copy saved after the conflict, before any later save repairs it
                first_copy = saved[0].request.post_data_json
                state = (first_copy.get('payload') or first_copy)['state']
                assert state['courtState']['B'] == {'division': gc, 'index': 1}, f"{tag}: {state['courtState']}"
            b.score_point('W', 'M')
            if press == 'next':
                b.next_match()  # at once: the button is off while nothing is scored
            b.wait_idle()
            got = {node: (m['wp'], bool(m.get('done'))) for node, m in gct.bouts(b, gc).items()}
            assert got == {'SF1': ([], False), 'SF2': (['M'], press == 'next'), 'F': ([], False)}, f'{tag}: not on the match on screen: {got}'
            if press == 'point':
                assert on_court(b)[2] == sides['SF2'], f'{tag}: {on_court(b)}'
                b.next_match(); b.wait_idle()
            assert on_court(b)[2] == sides['SF1'], f'{tag}: SF1 comes next: {on_court(b)}'
            assert not problems, problems
            a.close(); b.close()


def moved_off_screens_devices_case(browser, base):
    """The same with nothing pressed on Court B: every other screen shows its match, after one save and no more."""
    problems = []
    a, b, tid, gc, first, sides = four_ready_on_b(browser, base, 'screens', problems, [division('Extra', 'B', 'Max', 'Ned')])
    b2 = KsmApp.open_device(browser, base, 'B2', problems, f'?tournament={tid}')
    b2.staff_login(); b2.wait_idle(); b2.open_court('B')
    b2.switch_division('Champions'); b2.wait_idle()
    ctx = browser.new_context(service_workers='block')
    tv, overlay = ctx.new_page(), ctx.new_page()
    tv.goto(base + app_path(tid, 'tv', 'B')); tv.wait_for_selector(sel('tv-display'))
    overlay.goto(f'{base}/t/{tid}/overlay/b'); overlay.wait_for_selector(sel('overlay-info'))

    def agree(node, label):
        for _ in range(3):
            for d in (a, b, b2):
                arrives(d, base, tid)
        for d in (b, b2):
            assert on_court(d) == ('Champions', gc, sides[node]), f'{label}: {d.name} {on_court(d)}'
        got = a.page.evaluate("KSMTest.app.courtSummaryFor('B').current")
        assert {got['white'], got['red']} == sides[node], f'{label}: Overview {got}'
        for page, testid in ((tv, 'tv-display'), (overlay, 'overlay')):
            page.wait_for_function("""([id,names])=>{const t=(document.querySelector(`[data-testid=${id}]`)?.innerText||'').toLowerCase();
              return names.every(n=>t.includes(n.toLowerCase()))}""", arg=[testid, sorted(sides[node])])

    agree('SF1', 'at the start')
    reopen(a, first[0]); a.save_now(); a.wait_idle()
    agree('SF2', 'its division reopened')
    before = fetch_record(base, tid)['revision']
    a.page.wait_for_timeout(4500)
    assert fetch_record(base, tid)['revision'] == before, 'a court moved off its match saved something by itself'
    decide(a, first[0]); a.save_now(); a.wait_idle()
    decided = a.revision()
    a.page.wait_for_timeout(4500)
    agree('SF2', 'decided again')
    settled = fetch_record(base, tid)
    # Each of the two Court B devices saves the court's place at most once.
    assert settled['revision'] - decided <= 2, (decided, settled['revision'])
    assert settled['payload']['state']['courtState']['B'] == {'division': gc, 'index': 1}, settled['payload']['state']['courtState']
    a.page.wait_for_timeout(6000)
    assert fetch_record(base, tid)['revision'] == settled['revision'], 'the devices keep saving'

    # By hand to SF1 (another division and back): it stays there, on both devices, whatever arrives.
    b.switch_division('Extra'); b.wait_idle(); b.switch_division('Champions'); b.wait_idle()
    assert on_court(b)[2] == sides['SF1'], on_court(b)
    a.save_now(); a.wait_idle()
    agree('SF1', 'back on SF1 by hand')
    a.page.wait_for_timeout(4500)
    agree('SF1', 'SF1 by hand, later')

    # The match it has open stops being playable: the court goes on, as before, and Court B is loaded again before the
    # division is decided.
    reopen(a, first[1]); a.save_now(); a.wait_idle()
    agree('SF2', "SF1's other division reopened")
    b.reload(); b.wait_idle(); b.open_court('B'); b.wait_idle()
    decide(a, first[1]); a.save_now(); a.wait_idle()
    a.page.wait_for_timeout(4500)
    agree('SF2', 'decided again after a reload of Court B')
    ctx.close()
    assert not problems, problems
    for d in (a, b, b2):
        d.close()


def main():
    with sync_playwright() as p:
        browser = launch_chromium(p)
        with local_worker() as base:
            moved_off_stays_devices_case(browser, base)
            moved_off_screens_devices_case(browser, base)
        browser.close()
    print('PASS a court moved off its grand champion match stays on the match it shows, on every device')


if __name__ == '__main__':
    main()
