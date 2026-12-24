"""Stream overlay (/overlay) against a local backend: the real app, TV and overlay.

  * A director creates a tournament; the overlay opened before generation shows its
    idle state, then the first match once the tournament is generated.
  * Court A: the overlay shows the same current match and "Next" as the Court A TV,
    and follows a point, a hansoku and Next Match within seconds.
  * Court B runs a team round robin: ?court=B&red=left shows the teams, the current
    position and the bout, with Red on the left.
  * The staff TV menu offers a copyable overlay link per court.
  * The page is transparent, sends no PUT/POST/DELETE, and at 733x1303 on a landscape
    device (PRISM's portrait widget) switches to band mode at 74% of the height.
  * Layout (#41), on fixed states at 1080p, 720p and in band mode: three stacked rows
    (names, info, next), no text overflowing, nothing moving with the score.
"""
import json
import re
import time
from pathlib import Path

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel, app_path
from ksm_browser import launch_chromium
from ksm_server import local_worker

PLAYERS = ['Aoki Ken', 'Baba Jun', 'Chiba Rei', 'Doi Sho']
# A point reaches the server after the app's save debounce (~3 s), then the overlay through the live
# connection. 10 s was too tight once on a busy GitHub runner (a save that met a conflict and was
# replayed); 20 s still catches an update that never arrives, and the failure message says where it is.
UPDATE_SECONDS = 20


def overlay_page(browser, base, path, writes, viewport=None, screen=None):
    opts = {'viewport': viewport or {'width': 1920, 'height': 1080}, 'service_workers': 'block'}
    if screen:
        opts['screen'] = screen
    ctx = browser.new_context(**opts)
    page = ctx.new_page()
    page.on('request', lambda r: writes.append(f'{r.method} {r.url}') if r.method not in ('GET', 'HEAD', 'OPTIONS') else None)
    page.goto(f'{base}{path}', wait_until='domcontentloaded')
    page.wait_for_function("document.querySelector('[data-testid=overlay]')?.dataset.state !== 'loading'", timeout=15000)
    return page


def overlay(page):
    return page.evaluate("""() => {
      const root = document.querySelector('[data-testid="overlay"]');
      const t = id => (root.querySelector(`[data-testid="${id}"]`)?.textContent || '').trim();
      return {state: root.dataset.state, mode: root.dataset.mode, status: root.dataset.status,
              court: t('overlay-court'), division: t('overlay-division'), meta: t('overlay-meta'),
              white: t('overlay-white-name'), red: t('overlay-red-name'),
              white_sub: t('overlay-white-sub'), red_sub: t('overlay-red-sub'),
              white_points: t('overlay-white-points'), red_points: t('overlay-red-points'),
              red_hansoku: Number(root.querySelector('[data-testid="overlay-red-hansoku"]')?.dataset.count || 0),
              next: t('overlay-next').replace(/^Next:\\s*/, ''),
              sides: [...root.querySelectorAll('.ov-side')].map(e => e.dataset.testid)};
    }""")


def wait_overlay(page, predicate, message, timeout=UPDATE_SECONDS, source=None):
    """`source`: the scoring device's KsmApp, for its save state in the failure message."""
    deadline, last = time.time() + timeout, None
    while time.time() < deadline:
        last = overlay(page)
        if predicate(last):
            return last
        time.sleep(0.1)
    where = ''
    if source is not None:
        try:
            where = f'; scoring device: revision {source.page.evaluate("KSMTest.revision()")}, pending {source.page.evaluate("KSMTest.pending()")}'
        except Exception as error:  # the page may be gone
            where = f'; scoring device unreadable: {error}'
    raise AssertionError(f'overlay: timed out waiting for {message}; last={last}{where}')


# --- Layout (#41): fixed tournament states, the record GET and the live socket answered here -------
LAYOUT_ID = 'overlay-layout'
# Width, height, device screen (None: the page's own). 733x1303 on a landscape phone is band mode.
SIZES = {'1080p': (1920, 1080, None), '720p': (1280, 720, None), 'band': (733, 1303, {'width': 2340, 'height': 1080})}
PRESETS = re.findall(r"\['([^'\n]+)', 'Round Robin'", (Path(__file__).resolve().parents[1] / 'app' / 'engine' / 'division-lists.ts').read_text(encoding='utf-8'))
LONG_DIVISION = 'Women’s Yudansha 4 Dan and Above Invitational Championship (Memorial Cup, Afternoon Session)'
LONG_WHITE, LONG_RED = 'Alexandria Montgomery-Kawamoto', 'Christopher Nakamura-Featherstonehaugh'
LONG_DOJO_W, LONG_DOJO_R = 'Hawaii Kendo Federation Honolulu Dojo', 'University of Hawaii at Manoa Kendo Club'
VERY_LONG = ' '.join(['Maximiliano'] * 16)
# Rows and the parts that must sit inside them.
ROWS = {'overlay-white': ['overlay-white-name', 'overlay-white-sub', 'overlay-white-points', 'overlay-white-hansoku'],
        'overlay-red': ['overlay-red-name', 'overlay-red-sub', 'overlay-red-points', 'overlay-red-hansoku'],
        'overlay-info': ['overlay-court', 'overlay-division', 'overlay-meta'],
        'overlay-next': []}


def layout_record(division='Open', names=('Aoki Ken', 'Baba Jun'), dojos=('Dojo East', 'Dojo West'),
                  next_names=('Chiba Rei', 'Doi Sho'), score=False, team=False, empty=False):
    def match(white, red, wdojo, rdojo, **extra):
        m = {'division': division, 'type': 'individual', 'white': white, 'red': red, 'wdojo': wdojo, 'rdojo': rdojo,
             'wp': [], 'rp': [], 'done': False, 'pool': 'A', **extra}
        if team:
            m.update(type='teamPosition', position='Fukusho', teamWhite=wdojo, teamRed=rdojo, teamPair=f'{wdojo}|{rdojo}')
        return m
    scored = {'wp': ['M', 'K'], 'rp': ['D', 'T'], 'wt': 3, 'rt': 3} if score else {}
    matches = [match(*names, *dojos, **scored)]
    if next_names:
        nd = (f'{dojos[0]} B', f'{dojos[1]} B')
        matches.append(match(*next_names, *nd))
    if empty:
        matches = []
    state = {'allMatches': {division: matches}, 'divisionCourts': {division: 'A'},
             'courtState': {'A': {'division': division, 'index': 0}, 'B': {'division': None, 'index': 0}},
             'courtActiveDivision': {'A': division, 'B': None}}
    return {'tournamentId': LAYOUT_ID, 'revision': 1, 'payload': {'state': state}}


def layout_cases():
    """name -> (record arguments, query, expected texts)."""
    cases = {
        'base': ({}, '', {}),
        'scored': ({'score': True}, '', {}),
        'no next': ({'next_names': None}, '', {}),
        'red left': ({'score': True}, '?red=left', {}),
        'top': ({'score': True}, '?pos=top', {}),
        'long names': ({'names': (LONG_WHITE, LONG_RED), 'dojos': (LONG_DOJO_W, LONG_DOJO_R),
                        'next_names': (LONG_RED, LONG_WHITE), 'score': True}, '',
                       {'overlay-white-name': LONG_WHITE, 'overlay-red-name': LONG_RED, 'overlay-white-sub': LONG_DOJO_W,
                        'overlay-red-sub': LONG_DOJO_R, 'overlay-next': f'Next: {LONG_RED} vs {LONG_WHITE}'}),
        'long team names': ({'team': True, 'dojos': (LONG_DOJO_W, LONG_DOJO_R), 'score': True}, '',
                            {'overlay-white-sub': LONG_DOJO_W, 'overlay-red-sub': LONG_DOJO_R, 'overlay-meta': 'Fukusho'}),
        'very long name': ({'names': (VERY_LONG, 'W' * 70), 'dojos': (VERY_LONG, VERY_LONG),
                            'next_names': (VERY_LONG, VERY_LONG), 'score': True}, '', {}),
        'long division': ({'division': LONG_DIVISION, 'score': True}, '', {'overlay-division': LONG_DIVISION}),
    }
    for name in PRESETS:
        cases[f'preset {name}'] = ({'division': name}, '', {'overlay-division': name})
    return cases


MEASURE_JS = """() => {
  const root = document.querySelector('[data-testid="overlay"]');
  const rect = e => { const r = e.getBoundingClientRect(); return {x: r.x, y: r.y, w: r.width, h: r.height}; };
  const label = e => e.dataset.testid || e.getAttribute('class') || e.tagName.toLowerCase();
  const boxes = {}, texts = {}, fonts = {}, overflow = [];
  for (const e of root.querySelectorAll('[data-testid]')) {
    boxes[e.dataset.testid] = rect(e);
    texts[e.dataset.testid] = e.textContent;
    fonts[e.dataset.testid] = parseFloat(getComputedStyle(e).fontSize);
  }
  for (const e of root.querySelectorAll('*')) {
    if (!e.textContent.trim() || !e.clientWidth) continue;
    if (e.scrollWidth > e.clientWidth + 1) overflow.push(`${label(e)}: ${e.scrollWidth}px of text in ${e.clientWidth}px`);
    if (e.scrollHeight > e.clientHeight + 1) overflow.push(`${label(e)}: ${e.scrollHeight}px high in ${e.clientHeight}px`);
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    if (!node.textContent.trim()) continue;
    const range = document.createRange(), box = node.parentElement.closest('[data-testid]').getBoundingClientRect();
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) {
      if (r.left < Math.max(0, box.left) - 1 || r.right > Math.min(innerWidth, box.right) + 1) {
        overflow.push(`${label(node.parentElement)}: text drawn outside its box ("${node.textContent.slice(0, 30)}")`);
      }
    }
  }
  return {boxes, texts, fonts, overflow, mode: root.dataset.mode};
}"""


def layout_page(browser, base, size, shown, problems):
    """A page of one size; `shown` holds the record both the GET and the live socket answer with."""
    width, height, screen = SIZES[size]
    opts = {'viewport': {'width': width, 'height': height}, 'service_workers': 'block'}
    if screen:
        opts['screen'] = screen
    page = browser.new_context(**opts).new_page()
    page.on('pageerror', lambda e: problems.append(f'layout {size}: page error: {e}'))
    page.route(f'**/api/tournaments/{LAYOUT_ID}', lambda route: route.fulfill(
        status=200, content_type='application/json', body=json.dumps(shown['record'])))
    page.route_web_socket(re.compile(rf'.*/api/tournaments/{LAYOUT_ID}/live.*'),
                          lambda ws: ws.send(json.dumps({'type': 'connected', 'record': shown['record']})))
    return page


def show(page, base, shown, record, query, state='match'):
    shown['record'] = record
    page.goto(f'{base}/t/{LAYOUT_ID}/overlay/a{query}', wait_until='domcontentloaded')
    page.wait_for_function("""state => { const d = document.querySelector('[data-testid=overlay]')?.dataset;
      return d?.state === state && d.status === 'live'; }""", arg=state, timeout=15000)
    page.evaluate('async () => { await document.fonts.ready; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); }')
    return page.evaluate(MEASURE_JS)


def check_match_layout(m, size, query, args, expected, fail):
    width, height, _ = SIZES[size]
    u, boxes, texts = width / 1920, m['boxes'], m['texts']
    near = lambda a, b, tolerance=1: abs(a - b) <= tolerance
    for text in m['overflow']:
        fail(f'overflow: {text}')
    for testid, text in expected.items():
        got = (texts.get(testid) or '').strip()
        if got != text:
            fail(f'{testid} reads "{got}", expected the whole "{text}"')
    for testid, text in texts.items():  # anything shortened keeps whole words
        if testid.endswith(('-name', '-sub')) and text.endswith(' …') and not VERY_LONG.startswith(text[:-2] + ' '):
            fail(f'{testid} is cut inside a word: "{text}"')

    has_next = args.get('next_names', True) is not None
    rows = ['overlay-bar', 'overlay-info'] + (['overlay-next'] if has_next else [])
    missing = [t for t in rows + ['overlay-white', 'overlay-red'] if t not in boxes]
    if not has_next and 'overlay-next' in boxes:
        fail('overlay-next is rendered without a next match')
    if missing:
        fail(f'missing testid {", ".join(missing)}')
    for row, high in zip(rows, (124, 50, 44)):
        if row not in boxes:
            continue
        b = boxes[row]
        if not near(b['w'], 1728 * u) or not near(b['h'], high * u):
            fail(f'{row} is {b["w"]:.1f}x{b["h"]:.1f}, expected {1728 * u:.1f}x{high * u:.1f}')
        if not near(b['x'], width - b['x'] - b['w']):
            fail(f'{row} is not centred: margins {b["x"]:.1f} and {width - b["x"] - b["w"]:.1f}')
        if b['x'] < 96 * u - 1 or b['x'] + b['w'] > width - 96 * u + 1 or b['y'] < 54 * u - 1 or b['y'] + b['h'] > height - 54 * u + 1:
            fail(f'{row} leaves the 5% safe area: {b}')
    for above, below in zip(rows, rows[1:]):
        if above in boxes and below in boxes:
            end = boxes[above]['y'] + boxes[above]['h']
            if not near(boxes[below]['y'], end):
                fail(f'{below} starts at {boxes[below]["y"]:.1f}, expected right under {above} at {end:.1f}')
    if 'overlay-next' in texts and not texts['overlay-next'].startswith('Next: '):
        fail(f'overlay-next reads "{texts["overlay-next"]}"')
    for row, parts in ROWS.items():
        for part in parts:
            if row in boxes and part in boxes:
                o, i = boxes[row], boxes[part]
                if i['x'] < o['x'] - 1 or i['y'] < o['y'] - 1 or i['x'] + i['w'] > o['x'] + o['w'] + 1 or i['y'] + i['h'] > o['y'] + o['h'] + 1:
                    fail(f'{part} sticks out of {row}')
    if 'overlay-white' in boxes and 'overlay-red' in boxes:
        white, red = boxes['overlay-white'], boxes['overlay-red']
        if not near(white['w'], red['w']) or not near(white['w'], 864 * u):
            fail(f'halves are {white["w"]:.1f} and {red["w"]:.1f} wide, expected {864 * u:.1f} each')
        if (red['x'] < white['x']) != ('red=left' in query):
            fail('Red is on the wrong side')

    # Where the block sits: its names row for band and top, the bottom of the reserved next row otherwise.
    bar = boxes.get('overlay-bar')
    if not bar:
        return
    if m['mode'] == 'band':
        if not near(bar['y'], 0.74 * height, 2):
            fail(f'band: names row top at {bar["y"]:.1f}, expected {0.74 * height:.1f}')
    elif 'pos=top' in query:
        if not near(bar['y'], 54 * u):
            fail(f'top: names row top at {bar["y"]:.1f}, expected {54 * u:.1f}')
    elif not near(bar['y'], height - (54 + 218) * u):
        fail(f'bottom: names row top at {bar["y"]:.1f}, expected {height - (54 + 218) * u:.1f}')


def layout_checks(browser, base):
    """Every layout failure, raised together at the end."""
    failures, measured = [], {}
    assert len(PRESETS) == 7, f'DIVISION_PRESETS not read: {PRESETS}'
    for size, (width, height, _) in SIZES.items():
        shown = {}
        page = layout_page(browser, base, size, shown, failures)
        for name, (args, query, expected) in layout_cases().items():
            fail = lambda message: failures.append(f'{size}, {name}: {message}')
            m = measured[size, name] = show(page, base, shown, layout_record(**args), query)
            if m['mode'] != ('band' if size == 'band' else 'normal'):
                fail(f'mode is {m["mode"]}')
            check_match_layout(m, size, query, args, expected, fail)

        # Nothing in the names row moves with the score or with the next match.
        base_m = measured[size, 'base']
        for other in ('scored', 'no next'):
            m = measured[size, other]
            for testid in ('overlay-bar', 'overlay-white-name', 'overlay-red-name'):
                a, b = base_m['boxes'][testid], m['boxes'][testid]
                if any(abs(a[k] - b[k]) > 0.5 for k in a) or base_m['fonts'][testid] != m['fonts'][testid]:
                    failures.append(f'{size}, {other}: {testid} moves or changes size: {a} -> {b}')

        # Idle: one bar with the court, the division and the status.
        m = show(page, base, shown, layout_record(division=LONG_DIVISION, empty=True), '', state='idle')
        u, b = width / 1920, m['boxes']['overlay-idle']
        for text in m['overflow']:
            failures.append(f'{size}, idle: overflow: {text}')
        if not (1000 * u <= b['w'] <= 1200 * u and abs(b['h'] - 80 * u) <= 1 and abs(b['x'] - (width - b['x'] - b['w'])) <= 1):
            failures.append(f'{size}, idle: bar {b}, expected about {1100 * u:.0f}x{80 * u:.0f}, centred')
        if b['y'] < 54 * u - 1 or b['y'] + b['h'] > height - 54 * u + 1:
            failures.append(f'{size}, idle: outside the safe area: {b}')
        page.context.close()

    # 720p is a pure scale of 1080p.
    for name in layout_cases():
        full, small = measured['1080p', name]['boxes'], measured['720p', name]['boxes']
        for testid in ('overlay-bar', 'overlay-info', 'overlay-next', 'overlay-white', 'overlay-red',
                       'overlay-white-name', 'overlay-red-name'):
            if testid in full and testid in small and any(abs(small[testid][k] - full[testid][k] * 2 / 3) > 1 for k in full[testid]):
                failures.append(f'720p, {name}: {testid} is not 2/3 of 1080p: {small[testid]} vs {full[testid]}')

    assert not failures, f'{len(failures)} layout failure(s):\n' + '\n'.join(failures)


def main():
    problems, writes = [], []
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        layout_checks(browser, base)
        director = KsmApp.open_device(browser, base, 'Director', problems, tournament_name='Overlay Cup')
        tid = director.create_tournament()
        director.wait_idle()

        # --- Idle before the tournament is generated; transparent page ----------------
        ov_a = overlay_page(browser, base, app_path(tid, 'overlay', 'A'), writes)
        o = wait_overlay(ov_a, lambda o: o['state'] == 'idle', 'idle state')
        assert o['court'] == 'Court A', o
        bg = ov_a.evaluate("() => [getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.body).backgroundColor]")
        assert bg == ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'], f'overlay page must be transparent, got {bg}'

        director.configure([
            {'name': 'Court A Open', 'format': 'Round Robin', 'court': 'A',
             'entrants': [{'name': n, 'dojo': f'Dojo {i}', 'seed': '', 'status': 'Checked'} for i, n in enumerate(PLAYERS)]},
            {'team': True, 'format': '3-Person Team', 'tournament': 'Round Robin', 'teams': 3, 'court': 'B'},
        ])
        director.save_now('Overlay generate')
        director.wait_idle()
        wait_overlay(ov_a, lambda o: o['state'] == 'match', 'the first match after generation')

        # --- Court A: same match and "Next" as the TV ----------------------------------
        tv = KsmApp.open_device(browser, base, 'TV A', problems, director.tv_link('A').replace(base, ''))
        tv.wait_for(lambda: tv.tv_screen()['live'], message='TV current match')

        def tv_now():
            s, up = tv.tv_screen(), tv.tv_upcoming()
            return {'white': s['white'], 'red': s['red'], 'division': s['division'], 'meta': s['meta'],
                    'next': f'{up[0][0]} vs {up[0][1]}' if up and up[0] else ''}

        def same_as_tv(o):
            t = tv_now()
            return o['state'] == 'match' and (o['white'], o['red'], o['division'], o['meta'], o['next']) == \
                (t['white'], t['red'], t['division'], t['meta'], t['next'])

        o = wait_overlay(ov_a, same_as_tv, 'Court A overlay = Court A TV')
        assert o['white_sub'].startswith('Dojo') and o['red_sub'].startswith('Dojo') and o['next'], o
        assert o['sides'] == ['overlay-white', 'overlay-red'], o

        court = KsmApp.open_device(browser, base, 'Court A', problems, app_path(tid, 'court', 'A'))
        court.wait_generated()
        court.staff_login()
        court.open_court('A')
        m = court.wait_for(court.current_match, message='a match on Court A')
        assert (m['white'], m['red']) == (o['white'], o['red']), f'scorekeeper {m} vs overlay {o}'

        # The islands' change signal is the store's subscription since #15 item 14a (was the ksm:state-changed event).
        court.page.evaluate("() => { window.__ksmChanges = 0; window.KSMStore.subscribe(() => window.__ksmChanges++); }")
        started = time.time()
        court.score_point('W', 'M')
        wait_overlay(ov_a, lambda o: o['white_points'] == 'M', 'White Men on the overlay', source=court)
        point_s = time.time() - started
        assert court.page.evaluate('window.__ksmChanges') > 0, 'no store notification after a court action'
        court.hansoku('R')
        wait_overlay(ov_a, lambda o: o['red_hansoku'] == 1, 'Red hansoku indicator', source=court)

        first = (o['white'], o['red'])
        started = time.time()
        court.next_match()
        tv.wait_for(lambda: (tv.tv_screen()['white'], tv.tv_screen()['red']) != first, message='TV next match')
        o = wait_overlay(ov_a, lambda o: (o['white'], o['red']) != first and same_as_tv(o), 'overlay = TV after Next Match')
        next_s = time.time() - started
        assert o['white_points'] == '' and o['red_hansoku'] == 0, o

        # --- Court B: team match, Red on the left ---------------------------------------
        tv_b = KsmApp.open_device(browser, base, 'TV B', problems, director.tv_link('B').replace(base, ''))
        tv_b.wait_for(lambda: tv_b.tv_screen()['live'], message='TV B current match')
        ov_b = overlay_page(browser, base, app_path(tid, 'overlay', 'B') + '?red=left', writes)
        tb = tv_b.tv_screen()
        o = wait_overlay(ov_b, lambda o: o['state'] == 'match' and o['white_sub'] == tb['white_team'], 'Court B team match')
        assert o['court'] == 'Court B' and o['red_sub'] == tb['red_team'], (o, tb)
        assert o['meta'] == tb['meta'] == 'Senpo', (o, tb)
        assert o['white'] in tb['white'] and o['red'] in tb['red'], (o, tb)  # TV adds the bout number
        assert o['sides'] == ['overlay-red', 'overlay-white'], o

        # --- Staff TV menu: copy the overlay link ---------------------------------------
        court.page.evaluate("navigator.clipboard.writeText = async t => { window.__copied = t }")
        court.click('nav-tv')
        court.click('nav-overlay-a')
        link = court.page.wait_for_function('window.__copied').json_value()
        assert link == f'{base}/overlay-cup-2026/overlay/a', link
        court.click('nav-tv')
        assert court.page.is_visible(sel('nav-overlay-b')), 'no Court B overlay link'

        # --- Band mode: PRISM portrait widget on a landscape phone ----------------------
        band = overlay_page(browser, base, app_path(tid, 'overlay', 'A') + '?debug=1', writes,
                            viewport={'width': 733, 'height': 1303}, screen={'width': 2340, 'height': 1080})
        o = wait_overlay(band, lambda o: o['state'] == 'match', 'band-mode match')
        assert o['mode'] == 'band', o
        box = band.locator(sel('overlay-bar')).bounding_box()
        assert abs(box['width'] - 733 * 1728 / 1920) < 2, box
        assert abs(box['y'] - 0.74 * 1303) < 2 and box['height'] < 1303 * 0.1, box
        debug = band.inner_text(sel('overlay-debug'))
        assert '733×1303' in debug and 'page portrait' in debug and 'device landscape' in debug and 'band y=74%' in debug, debug
        custom = overlay_page(browser, base, app_path(tid, 'overlay', 'A') + '?y=50', writes,
                              viewport={'width': 733, 'height': 1303}, screen={'width': 2340, 'height': 1080})
        wait_overlay(custom, lambda o: o['state'] == 'match', 'y=50 match')
        assert abs(custom.locator(sel('overlay-bar')).bounding_box()['y'] - 0.5 * 1303) < 2
        normal = ov_a.locator(sel('overlay-bar')).bounding_box()
        assert overlay(ov_a)['mode'] == 'normal' and normal['y'] > 1080 * 0.7, normal

        assert not writes, f'overlay pages must be read-only: {writes}'
        assert not problems, '\n'.join(problems)
        print(f'PASS overlay matches the Court A TV (point {point_s:.1f}s, Next Match {next_s:.1f}s), '
              f'idle state, team match on Court B, copy link, transparent, read-only, band mode, layout')
        browser.close()


if __name__ == '__main__':
    main()
