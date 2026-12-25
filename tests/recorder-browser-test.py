"""#184: the tournament-day recorder in the app: two courts and a director, one court offline for a while.

The devices' files together hold every action; Undo is in them; a reload keeps the recording; the start copy plus the
changes gives the tournament on the screen. A spectator records nothing. Off, full and broken storage leave scoring alone.
Deleting the tournament deletes its recording. The time per action and the size are printed."""
import json
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, app_path, fetch_record, sel
from ksm_browser import launch_chromium
from ksm_network import two_courts
from ksm_server import local_worker


def advanced(app):
    app.nav('setup')
    app.page.evaluate("document.querySelector('[data-testid=setup-download-recording]').closest('details').open = true")


def recording(app):
    """Setup, Advanced, Download Recording: the file's contents."""
    advanced(app)
    with app.page.expect_download() as got:
        app.page.get_by_test_id('setup-download-recording').click()
    with open(got.value.path()) as f:
        data = json.load(f)
    assert data['fileType'] == 'KSM_RECORDING' and got.value.suggested_filename.endswith('.json'), got.value.suggested_filename
    return data


def entries(data):
    return [e for s in data['sessions'] for e in s['entries']]


def labels(data, court):
    return ['Next Match' if e['label'].startswith('Next Match') else e['label'] for e in entries(data) if e.get('label') and e.get('court') == court and not e.get('remote')]


def apply(value, changes):
    for c in changes:
        if not c['p']:
            value = c['v']
            continue
        at = value
        for key in c['p'][:-1]:
            at = at[key]
        key = c['p'][-1]
        if 's' in c:
            start, gone, items = c['s']
            at[key][start:start + gone] = items
        elif 'd' in c:
            del at[key]
        else:
            at[key] = c['v']
    return value


def rebuilt(session):
    state = None
    for e in session['entries']:
        if e['k'] == 'start':
            state = e['tournament']
        elif e.get('changes'):
            state = apply(state, e['changes'])
    return state


def win(app, letters='MK'):
    for letter in letters:
        app.score_point('W', letter)
    app.next_match()


with local_worker() as base, sync_playwright() as p:
    browser = launch_chromium(p)
    problems = []
    tid, a, b = two_courts(browser, base, problems, 'Recorder Cup')
    a.open_court('A')

    win(a)
    a.wait_idle()
    b.page.context.set_offline(True)
    b.score_point('W', 'M')
    b.score_point('R', 'D')
    b.undo()
    b.score_point('W', 'K')
    b.next_match()
    b.page.context.set_offline(False)
    b.wait_idle()
    win(a, 'DM')
    a.wait_idle()
    b.wait_revision(fetch_record(base, tid)['revision'])

    fa, fb = recording(a), recording(b)
    got_a, got_b = labels(fa, 'A'), labels(fb, 'B')
    assert got_a == ['White M', 'White K', 'Next Match', 'White D', 'White M', 'Next Match'], got_a
    assert got_b == ['White M', 'Red D', 'Undo: Red D', 'White K', 'Next Match'], got_b
    for name, data, app in [('A', fa, a), ('B', fb, b)]:
        assert data['tournamentId'] == tid
        assert app.page.evaluate('KSMTest.app.cloudSession.clientId') == data['clientId']
        times = [e['t'] for s in data['sessions'] for e in s['entries']]
        assert times == sorted(times), f'{name}: entries out of order'
        live = app.page.evaluate('''() => { const { courtActionHistory, courtRedoHistory, courtUndoLog, ...rest } = KSMStore.getState().tournament;
          return JSON.parse(JSON.stringify(rest)); }''')
        assert rebuilt(data['sessions'][-1]) == live, f'{name}: the recording does not lead to the tournament on the screen'
        size = len(json.dumps(data))
        steps = [e for e in entries(data) if e['k'] == 'step']
        print(f'Court {name}: {len(steps)} steps, {size} bytes, start copy {len(json.dumps(data["sessions"][0]["entries"][0]))} bytes')
    assert any(e['k'] == 'sync' and e['stage'] == 'offline' for e in entries(fb)), 'going offline is not in the file'
    assert any(e['k'] == 'sync' and e.get('serverRevision') for e in entries(fa)), 'no save in the file'
    # A's file has the bouts Court B played, as remote updates.
    assert any(e.get('remote') and e.get('changes') for e in entries(fa)), 'remote updates are not in the file'

    # A reload goes on in a new session; nothing recorded before is lost.
    before = len(entries(fa))
    a.reload()
    a.wait_idle()
    a.open_court('A')
    win(a)
    a.wait_idle()
    fa2 = recording(a)
    assert len(fa2['sessions']) > len(fa['sessions']) and len(entries(fa2)) > before
    assert labels(fa2, 'A') == got_a + ['White M', 'White K', 'Next Match'], labels(fa2, 'A')
    advanced(a)
    a.page.wait_for_function("/action/.test(document.getElementById('setupRecordingNote').textContent)")

    # The browser drops the storage connection (a tablet that slept): the next action is still written.
    b.page.evaluate('''() => { const plain = IDBDatabase.prototype.transaction; window.__refuse = 1;
      IDBDatabase.prototype.transaction = function (stores, mode) {
        if (mode === 'readwrite' && window.__refuse-- > 0) throw new DOMException('The database connection is closing.', 'InvalidStateError');
        return plain.call(this, stores, mode); }; }''')
    b.open_court('B')
    b.score_point('W', 'D')
    b.wait_idle()
    assert labels(recording(b), 'B') == got_b + ['White D'], 'an action was lost with the connection'

    # Switched off in Developer Tools: scoring goes on, nothing is added.
    a.open_developer_tools()
    a.page.get_by_test_id('diagnostics-recording').click()
    a.page.get_by_test_id('diagnostics-recording').filter(has_text='Start recording').wait_for()
    a.click('cloud-modal-close')
    count = len(entries(recording(a)))
    a.open_court('A')
    a.score_point('W', 'M')
    a.wait_idle()
    assert len(entries(recording(a))) == count, 'recorded while switched off'
    a.open_developer_tools()
    a.page.get_by_test_id('diagnostics-recording').click()
    a.click('cloud-modal-close')

    # Storage that refuses: the points still count and are saved.
    c = KsmApp.open_device(browser, base, 'No storage', problems, app_path(tid, 'court', 'A'))
    c.wait_generated()
    c.page.add_init_script("Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('no', 'SecurityError'); } })")
    c.staff_login()
    c.reload()
    c.wait_idle()
    c.open_court('A')
    if c.page.get_by_test_id('match-claim-take-over').count():
        c.take_over()
    done = lambda: sum(m['done'] for m in fetch_record(base, tid)['payload']['state']['allMatches']['Court A Open'])
    was = done()
    c.score_point('W', 'K')
    c.next_match()
    c.wait_idle()
    assert done() == was + 1, 'a device without storage could not score'

    # A spectator records nothing.
    s = KsmApp.open_device(browser, base, 'Spectator', problems, app_path(tid))
    s.wait_generated()
    s.page.wait_for_timeout(600)
    assert s.page.evaluate('KSMTest.recording().then(x => x.sessions)') == 0

    # The time a point takes in the app with recording on and off (median of 41; the write itself comes later).
    ms = """async on => { KSMTest.setRecording(on); const out = []; for (let i = 0; i < 41; i++) { const t = performance.now();
      KSMStore.dispatch({ type: 'device/matchShown', payload: i % 2 }); out.push(performance.now() - t); } out.sort((x, y) => x - y); return out[20]; }"""
    print('ms per dispatch, recording on / off:', b.page.evaluate(ms, True), b.page.evaluate(ms, False))
    b.page.evaluate('KSMTest.setRecording(true)')

    # Deleting the tournament deletes its recording here.
    a.wait_idle()
    a.delete_tournament('Recorder Cup')
    a.wait_for_library()
    a.page.wait_for_function('id => KSMTest.recording(id).then(x => x.sessions === 0)', arg=tid)
    assert not problems, problems
    print('PASS recorder')
