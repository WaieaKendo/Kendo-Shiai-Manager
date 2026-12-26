"""A court's own division order on Overview, and the automatic next division (#13), on the real local worker.

Order: staff see the divisions a court has yet to play, with up and down buttons. A move changes where that court goes next
(its Continue button), not the other court nor Setup's order; "Use the order from Setup" takes it back. Two devices that
change different courts at the same time keep both; the same court: one is kept and the other device is told.

Automatic: with the Setup choice on, the "is complete" box counts down one minute on the device that finished the division
and then goes on; "Keep showing results" stops it; another staff device on the same court never moves it.
"""
import time

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, app_path
from ksm_browser import launch_chromium
from ksm_server import local_worker

PLAY = """division => { let n = 0;
  while (KSMTest.app.state.currentDivision === division && KSMTest.app.state.allMatches[division].some(m => !m.done) && n++ < 20) {
    KSMTest.app.KSMCommands.scorePoint('W', 'M'); KSMTest.app.KSMCommands.finishMatch(); }
  return KSMTest.app.state.allMatches[division].every(m => m.done); }"""


def people(prefix, n=2):
    return [{'name': f'{prefix} {i}', 'dojo': f'{prefix} Dojo {i}', 'seed': '', 'status': 'Checked'} for i in range(1, n + 1)]


def order(app, court='a'):
    app.nav('overview')
    return app.page.evaluate("""c => [...document.querySelectorAll(`[data-testid="overview-order-${c}"] li span`)].map(x => x.textContent)""", court)


def move(app, division, way, court='a'):
    app.page.get_by_test_id(f'overview-order-{court}').get_by_role('button', name=f'{division}: {way}').click()


def text(app, testid):
    el = app.page.locator(f'#score [data-testid="{testid}"]')
    return el.text_content() if el.count() else None


def saved_order(app):
    return app.page.evaluate('()=>KSMTest.app.state.courtDivisionOrder')


def main():
    problems, started = [], time.time()
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        director = KsmApp.open_device(browser, base, 'Director', problems, tournament_name='Order Cup')
        tid = director.create_tournament()
        rr = lambda name, court: {'name': name, 'format': 'Round Robin', 'court': court, 'entrants': people(name[:2])}
        director.configure([rr('Kids', 'A'), rr('Juniors', 'A'), rr('Women', 'A'), rr('Masters', 'A'), rr('Teens', 'B'), rr('Open', 'B'), rr('Seniors', 'B')])
        director.save_now(); director.wait_idle()

        def device(name):
            app = KsmApp.open_device(browser, base, name, problems, app_path(tid, 'court', 'A'))
            app.wait_generated(); app.staff_login(); app.open_court('A')
            return app
        court = device('Court A')
        # The page's own timers have to belong to the test's clock, or run_for() only moves the time: before they start.
        court.page.clock.install(); court.reload(); court.wait_generated(); court.open_court('A')
        court.switch_division('Kids'); court.wait_idle()
        director.wait_for(lambda: order(director) == ['Juniors', 'Women', 'Masters'], message='the coming divisions of Court A')
        assert saved_order(director) is None, 'nothing stored before a change'
        before_b = order(director, 'b')
        assert len(before_b) == 2, before_b

        # Masters first: the court's Continue follows, Court B and Setup's order do not change.
        move(director, 'Masters', 'earlier'); move(director, 'Masters', 'earlier')
        assert order(director) == ['Masters', 'Juniors', 'Women'], order(director)
        # A division not drawn yet is not named, so that it does not come first once it is drawn.
        named = saved_order(director)['A']
        assert named == ['Kids', 'Masters', 'Juniors', 'Women'], named
        assert order(director, 'b') == before_b and list(saved_order(director)) == ['A']
        assert director.page.get_by_role('button', name='Masters: earlier').is_disabled()
        director.wait_idle()
        court.wait_for(lambda: (saved_order(court) or {}).get('A'), message='the order reached the court')
        assert court.page.evaluate(PLAY, 'Kids')
        court.wait_for(lambda: text(court, 'court-continue') == 'Continue to Masters →', message='the court goes on to Masters')
        assert text(court, 'court-continue-countdown') is None, 'no countdown unless Setup says so'
        court.wait_idle()

        # Setup's order again.
        director.wait_for(lambda: order(director) == ['Masters', 'Juniors', 'Women'], message='still in its own order')
        director.page.get_by_role('button', name='Use the order from Setup').click()
        assert order(director) == ['Juniors', 'Women', 'Masters'], order(director)
        assert director.page.get_by_role('button', name='Use the order from Setup').count() == 0
        director.wait_idle()
        court.wait_for(lambda: text(court, 'court-continue') == 'Continue to Juniors →', message='the court follows Setup again')

        # A spectator has no list.
        viewer = KsmApp.open_device(browser, base, 'Viewer', problems, app_path(tid, 'live'))
        viewer.wait_generated()
        assert viewer.page.evaluate("()=>document.querySelectorAll('.director-order').length") == 0

        # Two devices at once: Court A here, Court B there.
        director.page.context.set_offline(True)
        move(director, 'Women', 'earlier')
        order(court, 'b'); move(court, before_b[-1], 'earlier', 'b'); court.wait_idle()
        director.page.context.set_offline(False)
        for app in (director, court):
            app.wait_for(lambda: set(saved_order(app) or {}) == {'A', 'B'}, timeout=30, message=f'both orders on {app.name}')
        assert order(director)[0] == 'Women' and order(court)[0] == 'Women' and order(director, 'b')[-2] == before_b[-1]
        director.wait_idle(); court.wait_idle()

        # The same court on both: the saved one stays, on both devices.
        director.page.context.set_offline(True)
        move(director, 'Women', 'later')
        order(court); move(court, 'Masters', 'earlier'); court.wait_idle()
        kept = order(court)
        director.page.context.set_offline(False)
        director.wait_for(lambda: order(director) == kept, timeout=30, message='one order on both')
        director.wait_for(lambda: 'Order on a court' in director.page.evaluate('()=>document.body.innerText'), message='the other device is told')
        director.wait_idle()

        # ---- the automatic next division
        director.nav('setup')
        director.page.get_by_test_id('setup-autoNextDivision').select_option('Enabled')
        director.wait_idle()
        court.wait_for(lambda: court.page.evaluate("()=>KSMTest.app.getSetupSnapshot().autoNextDivision") == 'Enabled', message='the choice reached the court')
        second = device('Second staff device')
        court.open_court('A')
        first, then = kept[0], kept[1]
        court.wait_for(lambda: text(court, 'court-continue-countdown') is not None, message='the countdown')
        assert text(court, 'court-continue-countdown').startswith(f'Going to {first} in '), text(court, 'court-continue-countdown')
        assert text(second, 'court-continue-countdown') is None and text(second, 'court-continue'), 'only the device that finished it counts down'
        # A device that slept through the minute (its timers stood still) starts a new one when it wakes.
        court.page.clock.run_for(20000); court.page.clock.fast_forward(90000); court.page.clock.run_for(3000)
        assert court.court_screen()['division'] == 'Kids', 'it moved right after the device woke up'
        court.wait_for(lambda: '0:5' in (text(court, 'court-continue-countdown') or ''), message='a new minute after the sleep')
        # A page nobody can see (another tab in front, a locked screen) waits too.
        hidden = lambda value: court.page.evaluate("v=>Object.defineProperty(document,'hidden',{configurable:true,get:()=>v})", value)
        hidden(True); court.page.clock.run_for(90000)
        assert court.court_screen()['division'] == 'Kids', 'it moved on a hidden page'
        hidden(False); court.page.clock.run_for(3000)
        court.wait_for(lambda: '0:5' in (text(court, 'court-continue-countdown') or ''), message='a new minute once the page is seen')
        # Away from the court screen it waits; back again it is a new minute.
        court.page.clock.run_for(40000)
        court.nav('overview'); court.page.clock.run_for(90000)
        assert court.court_screen()['division'] == 'Kids', 'it moved while nobody saw it'
        # (The test's clock also runs in real time: a slow computer needs room on both sides of the minute.)
        court.open_court('A')
        court.wait_for(lambda: text(court, 'court-continue-countdown') is not None, message='a new countdown')
        court.page.clock.run_for(30000)
        assert court.court_screen()['division'] == 'Kids'
        court.page.clock.run_for(35000)
        court.wait_for(lambda: court.court_screen()['division'] == first and court.current_match(), message='the court went on by itself')
        court.wait_idle()
        assert second.page.evaluate("()=>KSMTest.app.state.courtState.A.division") in ('Kids', first)

        # The finished division opened again to look at stays, also after a reload.
        court.switch_division('Kids'); court.page.clock.run_for(70000)
        assert court.court_screen()['division'] == 'Kids' and text(court, 'court-continue') and text(court, 'court-continue-countdown') is None
        court.wait_idle(); court.reload(); court.wait_generated(); court.open_court('A'); court.page.clock.run_for(70000)
        assert court.court_screen()['division'] == 'Kids', 'after a reload'
        court.switch_division(first)

        # Undo during the countdown takes the box away; Redo starts it again.
        assert court.page.evaluate(PLAY, first)
        court.page.clock.run_for(20000); court.undo(); court.page.clock.run_for(70000)
        assert court.court_screen()['division'] == first and text(court, 'court-continue') is None
        court.redo(); court.page.clock.run_for(1500)
        court.wait_for(lambda: '0:5' in (text(court, 'court-continue-countdown') or '') or '1:00' in (text(court, 'court-continue-countdown') or ''), message='a new minute after Redo')

        # Keep showing results: it stays.
        assert court.page.evaluate(PLAY, first)
        court.page.clock.run_for(1500)
        court.wait_for(lambda: (text(court, 'court-continue-countdown') or '').startswith(f'Going to {then} in '), message='the next countdown')
        court.click('court-keep-results')
        court.page.clock.run_for(120000)
        assert court.court_screen()['division'] == first and text(court, 'court-close-results'), 'Keep showing results keeps them'
        # A finished division somebody opens to look at stays too.
        court.switch_division('Kids'); court.page.clock.run_for(120000)
        assert court.court_screen()['division'] == 'Kids' and text(court, 'court-continue-countdown') is None

        # A tournament from before this has neither.
        old = court.payload()
        old['setup'].pop('autoNextDivision'); old['state'].pop('courtDivisionOrder')
        # (Applied and read in one step: this court's own saves go on in between.)
        assert court.page.evaluate("p=>{KSMTest.applyLiveUpdate(p);return [KSMTest.app.getSetupSnapshot().autoNextDivision,KSMTest.app.state.courtDivisionOrder??null]}", old) == ['Disabled', None]
        assert not problems, '\n'.join(problems)
        browser.close()
    print(f'PASS a court has its own division order and goes on to the next division by itself when Setup says so ({time.time() - started:.0f}s)')


if __name__ == '__main__':
    main()
