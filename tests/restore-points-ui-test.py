"""#261 part 2: the Director Danger zone's "Restore points" list, through the real app and a local backend.

  * after Generate and a finished division, Setup -> Advanced -> Danger zone lists the server's restore points
    (GET /api/tournaments/<id>/checkpoints), newest first, each with a plain label ("Before Generate",
    "Open started", "Open finished"), its time and its finished-match count;
  * only a director (a staff session of a cloud tournament) sees it: a spectator, a court device that has not
    logged in (scorekeeper link, no Staff Login) and a TV see no list and never ask for it;
  * Restore on "Before Generate" asks to confirm (it says later results are replaced and that a
    "Before a restore" point is kept); Cancel changes nothing; OK sends checkpoint: true and the device shows
    the restored tournament (not generated); a spectator open meanwhile follows it;
  * the list then shows a "Before a restore" point;
  * a stale revision (another device saved since the list loaded) is refused: the app says the tournament
    changed and reloads the list; a 503 restore-point-not-written says try again. Neither changes the server;
  * another device's save that reaches this device while Restore first saves this device's own change (the
    pre-restore flush) refuses the restore too: the other device's work and this device's change stay;
  * restoring #129's live regenerate point from the list keeps the replaced tournament as "Before a restore".
"""
import json
import urllib.request

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, app_path, fetch_record, put_record, sel, staff_token, CLIENT_SCHEMA
from ksm_browser import launch_chromium
from ksm_server import local_worker

people = lambda p, n: [{'name': f'{p} {i}', 'dojo': f'{p} Dojo {i}', 'seed': '', 'status': 'Checked'} for i in range(1, n + 1)]
finished = lambda matches: sum(bool(m.get('done')) for ms in (matches or {}).values() for m in ms)
SECTION, ROW = 'setup-restore-points', 'restore-point'


def checkpoints(base, tid):
    req = urllib.request.Request(f'{base}/api/tournaments/{tid}/checkpoints', headers={'x-ksm-role': 'staff', 'x-ksm-session-key': staff_token(base, tid), **CLIENT_SCHEMA})
    with urllib.request.urlopen(req) as r:
        return json.load(r)['checkpoints']


def open_advanced(app):
    app.show_screen('setup')
    app.page.locator('#setup-tournament-actions details').evaluate('el => { el.open = false; }')
    app.page.wait_for_timeout(50)
    app.page.locator('#setup-tournament-actions details').evaluate('el => { el.open = true; }')


def rows(app):
    """The listed points as the director sees them: [{id, kind, label, info}] in list order."""
    return app.page.evaluate("""() => [...document.querySelectorAll('[data-testid="setup-restore-points"] [data-testid="restore-point"]')].map(r => ({
      id: r.dataset.id, kind: r.dataset.kind,
      label: r.querySelector('[data-testid="restore-point-label"]')?.textContent.trim(),
      info: r.querySelector('[data-testid="restore-point-info"]')?.textContent.trim()}))""")


def wait_rows(app, ids, message):
    app.wait_for(lambda: [r['id'] for r in rows(app)] == ids, message=f'{message}: {rows(app)}')
    return rows(app)


def restore_button(app, point_id):
    return app.page.locator(f'{sel(SECTION)} {sel(ROW)}[data-id="{point_id}"] {sel("restore-point-restore")}')


def watch_checkpoint_requests(app):
    seen = []
    app.page.context.on('request', lambda req: seen.append(req.url) if '/checkpoints' in req.url or '/restore-point' in req.url else None)
    return seen


def main():
    problems = []
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)

        director = KsmApp.open_device(browser, base, 'Director', problems, tournament_name='Restore Cup')
        tid = director.create_tournament()
        director.configure([{'name': 'Open', 'format': 'Single Elimination', 'court': 'A', 'entrants': people('O', 2)},
                            {'name': 'Kids', 'format': 'Round Robin', 'court': 'B', 'entrants': people('K', 3)}])
        director.wait_generated()
        director.save_now()
        director.wait_idle()
        # Open's only match (its final): Open started and finished in this save.
        director.page.evaluate("() => { KSMTest.prepareCourt('A'); KSMTest.play([['W','M'],['W','M']]); }")
        director.save_now()
        director.wait_idle()
        server = checkpoints(base, tid)
        kinds = [(e['kind'], e.get('division')) for e in server]
        assert ('before-generate', None) in kinds and ('division-finish', 'Open') in kinds, kinds
        generate_point = next(e for e in server if e['kind'] == 'before-generate')

        # ---- the director's list: the server's points, newest first, with labels, time and counts
        open_advanced(director)
        listed = wait_rows(director, [e['id'] for e in server], 'the Restore points list')
        assert director.page.locator(f'{sel("setup-danger-zone")} {sel(SECTION)}').count() == 1, 'the list is not in the Danger zone'
        by_id = {r['id']: r for r in listed}
        assert by_id[generate_point['id']]['label'] == 'Before Generate', listed
        assert by_id[generate_point['id']]['kind'] == 'before-generate', listed
        for e in server:
            row = by_id[e['id']]
            if e['kind'] == 'division-start':
                assert row['label'] == f"{e['division']} started", row
            if e['kind'] == 'division-finish':
                assert row['label'] == f"{e['division']} finished", row
            n = e['finishedMatches']
            assert f'{n} finished {"match" if n == 1 else "matches"}' in row['info'], row
            assert any(ch.isdigit() for ch in row['info'].replace(f'{n} finished', '')), f'no time in {row}'
        button = restore_button(director, generate_point['id'])
        assert button.count() == 1 and 'danger' in (button.get_attribute('class') or ''), 'Restore is not a danger button'

        # ---- who sees it: a spectator, a court link before Staff Login and a TV see no list and never ask for it
        spectator = KsmApp.open_device(browser, base, 'Spectator', problems, app_path(tid))
        spectator_requests = watch_checkpoint_requests(spectator)
        spectator.wait_generated()
        open_advanced(spectator)
        court = KsmApp.open_device(browser, base, 'Court A', problems, app_path(tid, 'court', 'A'))
        court_requests = watch_checkpoint_requests(court)
        court.wait_generated()
        assert not court.staff_session()
        open_advanced(court)
        tv = KsmApp.open_device(browser, base, 'TV A', problems, app_path(tid, 'tv', 'A'))
        tv_requests = watch_checkpoint_requests(tv)
        tv.wait_generated()
        spectator.page.wait_for_timeout(800)
        for app, seen in ((spectator, spectator_requests), (court, court_requests), (tv, tv_requests)):
            assert app.page.locator(sel(SECTION)).count() == 0, f'{app.name} sees Restore points'
            assert app.page.locator(sel('restore-point-restore')).count() == 0, f'{app.name} sees a Restore button'
            assert not seen, f'{app.name} asked for restore points: {seen}'
        court.close()
        tv.close()

        # ---- Restore "Before Generate": Cancel changes nothing
        before = fetch_record(base, tid)
        director.wait_revision(before['revision'])
        sent = []
        director.page.on('request', lambda req: sent.append(req.post_data_json) if req.url.endswith('/restore-point') and req.method == 'POST' else None)
        director.expect_dialog('Restore ', accept=False)
        director.seen_dialogs.clear()
        button.click()
        seen = director.wait_for_dialogs()
        assert 'Before Generate' in seen[0] and 'replaced' in seen[0] and 'Before a restore' in seen[0], seen
        director.page.wait_for_timeout(500)
        assert not sent, f'Cancel sent a restore: {sent}'
        assert fetch_record(base, tid)['revision'] == before['revision']
        assert director.page.evaluate('KSMTest.generated()')

        # ---- OK restores: checkpoint: true, the restored record on this device and on the spectator
        director.expected.clear()
        director.expect_dialog('Restore ', accept=True)
        director.seen_dialogs.clear()
        button.click()
        director.wait_for_dialogs()
        director.wait_for(lambda: fetch_record(base, tid)['revision'] == before['revision'] + 1, message='the restore written')
        assert sent and sent[-1] == {'revision': before['revision'], 'restorePointId': generate_point['id'], 'checkpoint': True}, sent
        restored = fetch_record(base, tid)
        assert restored['restored']['checkpoint'] == generate_point['id'], restored.get('restored')
        assert not restored['payload']['state'].get('generated'), 'the server copy is not the one from before Generate'
        director.wait_revision(restored['revision'])
        director.wait_for(lambda: not director.page.evaluate('KSMTest.app.state.generated'), message='the director shows the restored tournament')
        spectator.wait_revision(restored['revision'])
        spectator.wait_for(lambda: not spectator.page.evaluate('KSMTest.app.state.generated'), message='the spectator follows the restore')

        # ---- the list then shows a "Before a restore" point (newest first)
        server = checkpoints(base, tid)
        assert server[0]['kind'] == 'before-restore', [e['kind'] for e in server]
        open_advanced(director)
        listed = wait_rows(director, [e['id'] for e in server], 'the list after the restore')
        assert listed[0]['label'] == 'Before a restore' and listed[0]['kind'] == 'before-restore', listed
        assert finished(before['payload']['state']['allMatches']) == 1 and '1 finished match' in listed[0]['info'], listed[0]

        # ---- a stale revision: another device saved after the list was shown
        director.wait_idle()
        current = fetch_record(base, tid)
        target = next(e for e in server if e['kind'] == 'division-finish')
        director.expected.clear()
        director.expect_dialog('Restore ', accept=True)
        director.expect_dialog('The tournament changed', accept=True)
        director.seen_dialogs.clear()

        def other_device_saves(route):
            record = fetch_record(base, tid)
            payload = record['payload']
            payload['setup']['notes'] = 'saved by another device'
            put_record(base, tid, payload, record['revision'], client_id='other-director', name='Other director')
            route.continue_()
        director.page.route('**/restore-point', other_device_saves)
        restore_button(director, target['id']).click()
        seen = director.wait_for_dialogs(2)
        assert seen[1].startswith('The tournament changed'), seen
        director.page.unroute('**/restore-point')
        after = fetch_record(base, tid)
        assert after['revision'] == current['revision'] + 1 and after['payload']['setup'].get('notes') == 'saved by another device', 'the stale restore wrote a revision'
        director.wait_revision(after['revision'])
        wait_rows(director, [e['id'] for e in checkpoints(base, tid)], 'the list reloaded after the refused restore')

        # ---- 503 restore-point-not-written: try again, nothing changed
        director.wait_idle()
        director.page.route('**/restore-point', lambda route: route.fulfill(status=503, content_type='application/json',
                            body=json.dumps({'error': 'The restore point could not be written. Try again.', 'code': 'restore-point-not-written'})))
        director.expected.clear()
        director.expect_dialog('Restore ', accept=True)
        director.expect_dialog('', accept=True)  # the message after the confirmation
        director.seen_dialogs.clear()
        restore_button(director, target['id']).click()
        seen = director.wait_for_dialogs(2)
        assert 'try again' in seen[1].lower(), seen
        director.page.unroute('**/restore-point')
        assert fetch_record(base, tid)['revision'] == after['revision']

        # ---- another device's save reaches this device during the pre-restore flush of its own change:
        # the restore is refused (its revision moved by more than this device's own save), nothing restored
        director.wait_idle()
        flush_start = fetch_record(base, tid)
        remote_saved = []

        def other_device_saves_first(route):
            if route.request.method == 'PUT' and not remote_saved:
                record = fetch_record(base, tid)
                payload = record['payload']
                payload['state']['competitors'] = payload['state']['competitors'] + [{'name': 'Remote entry', 'dojo': 'Remote Dojo', 'division': 'Kids', 'seed': '', 'status': 'Checked'}]
                remote_saved.append(put_record(base, tid, payload, record['revision'], client_id='other-director', name='Other director'))
            route.continue_()
        director.page.route(f'**/api/tournaments/{tid}', other_device_saves_first)
        restores_sent = len(sent)
        director.expected.clear()
        director.expect_dialog('Restore ', accept=True)
        director.expect_dialog('The tournament changed', accept=True)
        director.seen_dialogs.clear()
        # A change of this device, still unsaved when Restore is clicked (same task: no autosave in between).
        director.page.evaluate("""id => {
          KSMTest.app.ksmSetSetting('tLocation', 'Late venue');
          KSMTest.saveNow('director edit');
          document.querySelector(`[data-testid="setup-restore-points"] [data-testid="restore-point"][data-id="${id}"] [data-testid="restore-point-restore"]`).click();
        }""", target['id'])
        seen = director.wait_for_dialogs(2, timeout=20)
        assert seen[1].startswith('The tournament changed'), seen
        director.page.unroute(f'**/api/tournaments/{tid}')
        assert remote_saved, 'the other device did not save during the flush'
        director.wait_idle()
        flushed = fetch_record(base, tid)
        assert len(sent) == restores_sent, f'a restore was sent after another device saved during the flush: {sent[restores_sent:]}'
        assert not flushed.get('restored') or flushed['restored']['revision'] <= flush_start['revision'], flushed.get('restored')
        names = [c['name'] for c in flushed['payload']['state']['competitors']]
        assert 'Remote entry' in names, f'the other device\'s save was replaced: {names}'
        assert flushed['payload']['setup'].get('tLocation') == 'Late venue', f"this device's change was not saved: {flushed['payload']['setup']}"

        # ---- this device's own saves only (one already in flight, one more change queued behind it) never
        # refuse the restore: nothing of another device came in
        director.wait_idle()
        own_start = fetch_record(base, tid)
        open_advanced(director)
        wait_rows(director, [e['id'] for e in checkpoints(base, tid)], 'the list before the own-saves restore')
        restores_sent = len(sent)
        director.expected.clear()
        director.expect_dialog('Restore ', accept=True)
        director.seen_dialogs.clear()
        director.page.evaluate("""id => {
          KSMTest.app.ksmSetSetting('tLocation', 'Own venue 1');
          KSMTest.saveNow('director edit 1');
          KSMTest.app.ksmSetSetting('tHost', 'Own host 2');
          document.querySelector(`[data-testid="setup-restore-points"] [data-testid="restore-point"][data-id="${id}"] [data-testid="restore-point-restore"]`).click();
        }""", target['id'])
        director.wait_for_dialogs()
        # page.wait_for_timeout lets Playwright deliver the page's request and dialog events while polling
        director.wait_for(lambda: director.page.wait_for_timeout(200) or len(sent) == restores_sent + 1, timeout=20,
                          message="the restore after this device's own saves")
        director.wait_for(lambda: (fetch_record(base, tid).get('restored') or {}).get('revision', 0) > own_start['revision'],
                          timeout=20, message='the restore after own saves')
        assert not [d for d in director.seen_dialogs if d.startswith('The tournament changed')], director.seen_dialogs

        # ---- a list restore of the live #129 regenerate point keeps a "Before a restore" point too
        record = fetch_record(base, tid)
        regenerated = json.loads(json.dumps(record['payload']))
        regenerated['setup']['notes'] = 'regenerated'
        req = urllib.request.Request(f'{base}/api/tournaments/{tid}', method='PUT', data=json.dumps({
            'tournamentId': tid, 'revision': record['revision'], 'payload': regenerated, 'restorePoint': 'regenerate', 'restorePointId': 'regen-ui'}).encode(),
            headers={'content-type': 'application/json', 'x-ksm-role': 'staff', 'x-ksm-session-key': staff_token(base, tid),
                     'x-ksm-client-id': 'other-director', 'x-ksm-client-name': 'Other director', **CLIENT_SCHEMA})
        with urllib.request.urlopen(req) as r:
            regen_record = json.load(r)
        director.wait_revision(regen_record['revision'])
        server = checkpoints(base, tid)
        assert any(e['id'] == 'regen-ui' for e in server), [e['id'] for e in server]
        open_advanced(director)
        wait_rows(director, [e['id'] for e in server], 'the list with the regenerate point')
        befores = sum(e['kind'] == 'before-restore' for e in server)
        director.expected.clear()
        director.expect_dialog('Restore ', accept=True)
        director.seen_dialogs.clear()
        restore_button(director, 'regen-ui').click()
        director.wait_for_dialogs()
        director.wait_for(lambda: fetch_record(base, tid)['revision'] == regen_record['revision'] + 1, message='the regenerate point restored')
        server = checkpoints(base, tid)
        assert sum(e['kind'] == 'before-restore' for e in server) == befores + 1 and server[0]['kind'] == 'before-restore', [(e['kind'], e['revision']) for e in server]
        assert server[0]['revision'] == regen_record['revision'], server[0]

        spectator.close()
        assert not problems, problems
        browser.close()
    print('PASS restore points: director list, who sees it, confirm/cancel, restore on two devices, before-restore point, 409, 503')


if __name__ == '__main__':
    main()
