"""#214: a TV tab in the same browser as a court tab shows the court's changes at once (BroadcastChannel);
the cloud stays the source of truth.

1. A point shows on the TV tab while the court's save is still held at the network. A TV of the other court,
   a TV of another tournament (same browser) and a TV on another device do not show it; once the save is
   through, the other device's TV does.
2. Offline: points, the match end with Next Match, Undo and Redo show; back online all TVs agree with the cloud.
3. A TV opened (or reloaded) while the court has unsaved work shows that work.
4. The cloud decides: another device's save, arriving while the court is still saving, waits a moment and then
   replaces what came from the court tab; the court's own save brings the point back.
5. The TV never writes what it got from the court tab to the browser's autosave.
6. A change the cloud never gets (its tab closed) leaves the TV at the next check.
7. On a normal connection a point scored soon after Next Match never leaves the TV.
"""
import time

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, app_path, fetch_record
from ksm_browser import launch_chromium
from ksm_network import assert_points, converge, two_courts
from ksm_server import local_worker

# Well under the 2 s after which the court tab's edit is saved at all.
AT_ONCE = 1.5


def open_tv(context, base, tid, court, name, problems):
    tv = KsmApp(context.new_page(), name, problems)
    tv.page.on('pageerror', lambda error: problems.append(f'{name}: {error}'))
    tv.page.goto(base + app_path(tid, 'tv', court), wait_until='domcontentloaded')
    ready(tv)
    return tv


def ready(tv):
    tv.page.wait_for_function('window.KSMTest && KSMTest.booted()')
    tv.page.wait_for_function("KSMTest.pendingReason().socket === 'open'")
    tv.wait_for(lambda: tv.tv_screen()['live'], message='the TV match')


def score(tv):
    s = tv.tv_screen()
    return s['white_score'].replace(' ', ''), s['red_score'].replace(' ', '')


def shows(tv, white, red, timeout=AT_ONCE, message=None):
    try:
        tv.wait_for(lambda: score(tv) == (white, red), timeout=timeout, interval=.03, message='score')
    except AssertionError:
        raise AssertionError(f'{tv.name}: {message or "score"}: expected {(white, red)}, shows {score(tv)}') from None


def names(screen):
    return screen['white'], screen['red']


def fetch_revision_after(base, tid, revision):
    """The first server revision after `revision` (a released save needs a moment)."""
    deadline = time.time() + 3
    while time.time() < deadline:
        now = fetch_record(base, tid)['revision']
        if now > revision:
            return now
        time.sleep(.03)
    raise AssertionError('the released save did not reach the server')


def refuse_puts(app):
    app.page.route(KsmApp._SAVE_URL, lambda route: route.abort() if route.request.method == 'PUT' else route.continue_())


def main():
    problems = []
    started = time.time()
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        tid, a, b = two_courts(browser, base, problems, 'Same browser TV')
        other_tid, other_a, _ = two_courts(browser, base, problems, 'Another tournament')
        tv = open_tv(a.page.context, base, tid, 'A', 'TV A', problems)
        tv_b = open_tv(a.page.context, base, tid, 'B', 'TV B', problems)
        tv_other = open_tv(a.page.context, base, other_tid, 'A', 'TV of another tournament', problems)
        far = open_tv(browser.new_context(service_workers='block'), base, tid, 'A', 'TV on another device', problems)
        a.page.bring_to_front()
        empty = score(tv)
        assert empty == score(far) == score(tv_b) == score(tv_other), 'all start without points'
        blank = empty[0]

        # 1. at once, before the cloud has it
        shown = a.current_match()
        revision = fetch_record(base, tid)['revision']
        a.hold_next_save()
        a.score_point('W', 'M')
        shows(tv, 'M', blank, message='a point, before the save')
        a.wait_held_save()
        assert_points(fetch_record(base, tid)['payload'], 'A', shown, [], [])
        assert score(far) == empty and score(tv_b) == empty and score(tv_other) == empty, \
            (score(far), score(tv_b), score(tv_other))
        # 5. the TV's own autosave leaves the browser's copy alone
        saved = "() => localStorage.getItem('ksm.local.autosave.v3_1')"
        before = a.page.evaluate(saved)
        tv.page.evaluate("window.dispatchEvent(new Event('beforeunload'))")  # one of its autosave moments
        assert a.page.evaluate(saved) == before, 'the TV wrote the court tab\'s copy to the autosave'
        # 3. a TV reloaded while the court is still saving
        tv.page.reload(wait_until='domcontentloaded'); ready(tv)
        shows(tv, 'M', blank, timeout=3, message='a TV reloaded while the court has unsaved work')

        # 4. the court's save is still held: the cloud version (the reload's check) replaces its point
        shows(tv, *empty, timeout=10, message='the cloud version replaces a change that is still not saved')
        # another device's save arrives just after the court tab's next point
        b_shown = b.current_match()
        b.hold_next_save()
        b.score_point('R', 'K'); b.save_now(); b.wait_held_save()
        a.score_point('R', 'D')
        shows(tv, 'M', 'D', message='the next point, with the first still not saved')
        b.release_save()
        far.wait_revision(fetch_revision_after(base, tid, revision), timeout=3)
        assert score(tv) == ('M', 'D'), 'the points must not vanish the moment another court saves'
        shows(tv, *empty, timeout=10, message="another court's save replaces changes that are still not saved")
        assert tv.page.evaluate('KSMTest.revision()') > revision
        a.release_save()
        a.wait_idle()
        shows(tv, 'M', 'D', timeout=10, message='the saved points'); shows(far, 'M', 'D', timeout=10)
        assert_points(converge(base, tid, [a, b, tv, far]), 'B', b_shown, [], ['K'])

        # 2. offline on that device
        a.page.context.set_offline(True)
        a.score_point('W', 'K')
        a.wait_for(lambda: score(tv)[0] in ('MK', 'KM'), timeout=AT_ONCE, interval=.03, message='offline point')
        first = names(tv.tv_screen())
        a.next_match(settle=True)
        tv.wait_for(lambda: names(tv.tv_screen()) != first, timeout=AT_ONCE, interval=.03, message='offline next match')
        a.undo()
        tv.wait_for(lambda: names(tv.tv_screen()) == first, timeout=AT_ONCE, interval=.03, message='offline undo')
        a.redo()
        tv.wait_for(lambda: names(tv.tv_screen()) != first, timeout=AT_ONCE, interval=.03, message='offline redo')
        assert names(far.tv_screen()) == first and score(far) == ('M', 'D'), 'the other device waits for the cloud'
        a.page.context.set_offline(False)
        a.page.wait_for_function("KSMTest.pendingReason().socket === 'open'")
        a.wait_idle()
        payload = converge(base, tid, [a, b, tv, far])
        assert_points(payload, 'A', shown, ['M', 'K'], ['D'], True)
        far.wait_for(lambda: names(far.tv_screen()) != first, message='the other device follows the cloud')
        tv.wait_for(lambda: tv.tv_screen() == far.tv_screen(), message='both TVs show the cloud')

        # 7. a normal connection: a point soon after Next Match stays on the TV until (and after) the cloud has it
        before = names(tv.tv_screen())
        a.score_point('W', 'M'); a.score_point('W', 'K')
        a.wait_idle()  # their autosave must not carry the next match's point
        a.next_match(settle=True)
        tv.wait_for(lambda: names(tv.tv_screen()) != before, timeout=AT_ONCE, interval=.03, message='next match')
        a.page.wait_for_timeout(500)
        a.score_point('R', 'D')
        shows(tv, blank, 'D', message='a point after Next Match')
        end = time.time() + 6
        while time.time() < end:
            assert score(tv) == (blank, 'D'), f'the point left the TV {6 - (end - time.time()):.1f}s after it was scored'
            a.page.wait_for_timeout(50)
        a.wait_idle()
        a.score_point('R', 'M'); a.next_match(settle=True); a.wait_idle()
        converge(base, tid, [a, b, tv, far])
        shows(tv, *empty, timeout=10, message='the next match')

        # 6. the tab closes with work the cloud never got (no other staff tab in this browser takes it over)
        second = a.current_match()
        refuse_puts(a)
        a.score_point('R', 'M')
        shows(tv, blank, 'M', message='a point that will never be saved')
        a.page.close()
        shows(tv, *empty, timeout=25, message='a change the cloud never got must not stay')
        assert_points(fetch_record(base, tid)['payload'], 'A', second, [], [])
        browser.close()
    assert not problems, problems
    print(f'same-browser TV checks passed ({time.time() - started:.0f}s)')


main()
