"""#261 part 4: tournament files (Download, Load, the Library's server copy) are an admin tool where sign-in is on.

Admin, creator, owner, director, spectator, and a site without sign-in. Buttons are hidden and the actions refuse too.
Directors keep the recovery files, the bracket and results exports, and the copy that downloads before a regenerate."""
import json
import subprocess
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from ksm_browser import launch_chromium, install_test_api
from ksm_server import local_worker
from ksm_app import CLIENT_SCHEMA

ROOT = Path(__file__).resolve().parents[1]
KEPT = ['setup-download-recovery', 'setup-load-recovery', 'setup-export-brackets', 'setup-export-results']


def open_advanced(page):
    # The live connection opens last, so nothing in the startup can still move the page or redraw Setup.
    page.wait_for_function("KSMTest.pendingReason().socket === 'open'")
    page.get_by_test_id('setup-tournament-name').wait_for()
    page.evaluate("document.querySelector('[data-testid=setup-download-file]').closest('details').open = true")


def open_export(page):
    """The Library card with its Export menu open. The list is drawn again when the account's rows arrive, which closes the menu."""
    page.wait_for_load_state('networkidle')
    card = page.get_by_test_id('home-tournament').filter(has_text='File Cup')
    card.locator('summary').click()
    return card


def downloads(page):
    """Counts the downloads the page starts (an <a download> click), without saving a file."""
    page.evaluate("""() => { window.__files = []; const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () { if (this.download) window.__files.push(this.download); else click.call(this); }; }""")


def files(page):
    return page.evaluate('window.__files.splice(0)')


def refuses(page, tid, who):
    """Every way to a tournament file does nothing, and nothing about the open tournament changes."""
    before = page.evaluate('JSON.stringify(KSMTest.app.state)')
    messages = []
    listener = lambda dialog: (messages.append(dialog.message), dialog.accept())
    page.on('dialog', listener)
    downloads(page)
    page.evaluate('KSMTest.app.downloadTournamentFile()')
    page.evaluate("id => KSMTest.app.ksmExportLibraryTournament(id, 'file')", tid)
    assert files(page) == [], f'{who}: a tournament file was downloaded'
    picked = page.evaluate("""() => { let n = 0; const input = document.getElementById('ksmLoadFile'), click = input.click;
      input.click = () => { n++; }; KSMTest.app.triggerLoadTournament(); input.click = click; return n; }""")
    assert picked == 0, f'{who}: the file picker opened'
    payload = page.evaluate('KSMTest.app.tournamentFilePayload()')
    page.evaluate("file => KSMTest.app.confirmTournamentFileLoad(file, 'x.ksm')", payload)
    for button in ['file-load-new', 'file-load-replace']:
        expect(page.get_by_test_id(button)).to_have_count(0)
    # A dialog left open when the account lost its admin role: its buttons refuse too.
    page.evaluate("""async file => { file.setup.tName = 'Not loaded';
      KSMTest.app.ksmPendingTournamentFile = { payload: file, fileName: 'x.ksm' };
      await KSMTest.app.replaceTournamentFromFile(); await KSMTest.app.loadTournamentFileAsNew();
      KSMTest.app.ksmPendingTournamentFile = null; }""", payload)
    assert page.evaluate('JSON.stringify(KSMTest.app.state)') == before, f'{who}: the open tournament changed'
    assert messages and all('admin' in message.lower() for message in messages), f'{who}: {messages}'
    page.remove_listener('dialog', listener)


def signed_in(p, browser):
    mock = subprocess.Popen(['node', str(ROOT / 'tests/lib/mock-auth0.mjs')], cwd=ROOT, stdout=subprocess.PIPE, text=True)
    try:
        config = json.loads(mock.stdout.readline())
        variables = {'AUTH0_DOMAIN': config['issuer'], 'AUTH0_AUDIENCE': config['audience'], 'AUTH0_CLIENT_ID': config['clientId'], 'ADMIN_EMAILS': 'admin@example.com'}
        with urllib.request.urlopen(config['issuer'] + 'test/token?email=admin@example.com') as r:
            token = json.load(r)['token']
        with local_worker(variables=variables) as base:
            api = p.request.new_context(base_url=base, extra_http_headers={'authorization': 'Bearer ' + token, **CLIENT_SCHEMA, 'x-ksm-role': 'staff'})
            seed = browser.new_page()
            install_test_api(seed)
            seed.goto(base)
            seed.wait_for_function('!!window.ksmAuthBridge')
            payload = seed.evaluate('KSMTest.payload()')
            seed.close()
            payload['setup']['tName'] = 'File Cup'
            created = api.post('/api/tournaments', data={'staffPassword': 'fallback-pass', 'payload': payload, 'revision': 0})
            assert created.ok, created.text()
            tid = created.json()['tournamentId']
            assert api.put(f'/api/tournaments/{tid}/visibility', data={'isPublic': True}).ok
            assert api.post(f'/api/tournaments/{tid}/directors', data={'email': 'director@example.com'}).ok

            def device(email):
                context = browser.new_context(viewport={'width': 1280, 'height': 850})
                page = context.new_page()
                install_test_api(page)
                page.goto(base)
                page.get_by_test_id('library-sign-in').click()
                page.get_by_label('Email', exact=True).fill(email)
                page.get_by_role('button', name='Continue', exact=True).click()
                page.wait_for_url(base + '/')
                expect(page.get_by_test_id('library-account')).to_contain_text(email)
                return context, page

            # Admin: everything, in the Library and in Setup.
            admin_context, admin = device('admin@example.com')
            expect(admin.get_by_test_id('library-load-file')).to_be_visible()
            card = open_export(admin)
            expect(card.get_by_test_id('library-export-file')).to_be_visible()
            downloads(admin)
            card.get_by_test_id('library-export-file').click()
            admin.wait_for_function('window.__files.length === 1')
            assert files(admin) == ['File_Cup.ksm']
            admin.goto(base + f'/t/{tid}/setup')
            expect(admin.get_by_test_id('account-role')).to_contain_text('Admin')
            open_advanced(admin)
            expect(admin.get_by_test_id('setup-download-file')).to_be_visible()
            downloads(admin)
            admin.get_by_test_id('setup-download-file').click()
            assert files(admin) == ['File_Cup.ksm']
            admin.evaluate("file => KSMTest.app.confirmTournamentFileLoad(file, 'x.ksm')", admin.evaluate('KSMTest.app.tournamentFilePayload()'))
            expect(admin.get_by_test_id('file-load-replace')).to_be_visible()
            admin.get_by_test_id('file-load-cancel').click()
            # The role is lost while Setup is open: the button goes without a reload, and comes back with the role.
            admin.evaluate("window.ksmAuthBridge.update({ globalRole: 'spectator', role: 'director', tournamentId: window.ksmAuthBridge.tournament() })")
            expect(admin.get_by_test_id('setup-download-file')).to_be_hidden()
            admin.evaluate("window.ksmAuthBridge.update({ globalRole: 'admin' })")
            expect(admin.get_by_test_id('setup-download-file')).to_be_visible()

            # Creator, then owner of the tournament they create.
            assert api.post('/api/people/roles', data={'email': 'creator@example.com', 'role': 'creator'}).ok
            creator_context, creator = device('creator@example.com')
            expect(creator.get_by_test_id('library-account')).to_contain_text('Creator')
            expect(creator.get_by_test_id('home-new-tournament')).to_be_visible()
            expect(creator.get_by_test_id('library-load-file')).to_have_count(0)
            answer = lambda dialog: dialog.accept('Owner Cup' if dialog.message == 'Tournament Name' else 'owner-cup')
            creator.on('dialog', answer)
            creator.get_by_test_id('home-new-tournament').click()
            expect(creator.get_by_test_id('account-role')).to_contain_text('Owner · Owner Cup')
            creator.remove_listener('dialog', answer)
            open_advanced(creator)
            expect(creator.get_by_test_id('setup-download-file')).to_be_hidden()
            for testid in KEPT:
                expect(creator.get_by_test_id(testid)).to_be_visible()
            refuses(creator, creator.evaluate('window.ksmAuthBridge.tournament()'), 'owner')

            # Director.
            director_context, director = device('director@example.com')
            expect(director.get_by_test_id('library-load-file')).to_have_count(0)
            card = open_export(director)
            expect(card.get_by_test_id('library-export-brackets')).to_be_visible()
            expect(card.get_by_test_id('library-export-results')).to_be_visible()
            expect(card.get_by_test_id('library-export-file')).to_have_count(0)
            director.goto(base + f'/t/{tid}/setup')
            expect(director.get_by_test_id('account-role')).to_contain_text('Director')
            open_advanced(director)
            expect(director.get_by_test_id('setup-download-file')).to_be_hidden()
            for testid in KEPT:
                expect(director.get_by_test_id(testid)).to_be_visible()
            refuses(director, tid, 'director')
            # The safety copy before a regenerate is not an export: it still downloads.
            director.evaluate('KSMTest.app.manualSaveTournament({ throwOnError: true })')
            assert files(director) == ['File_Cup.ksm']

            # The admin role is lost while a dialog that was opened with it is still up.
            admin.goto(base + f'/t/{tid}/setup')
            expect(admin.get_by_test_id('account-role')).to_contain_text('Admin')
            open_advanced(admin)
            messages = []
            admin.on('dialog', lambda dialog: (messages.append(dialog.message), dialog.accept()))
            director_token = director.evaluate('window.ksmAuthBridge.state().token')
            demote = lambda: admin.evaluate("token => window.ksmAuthBridge.update({ token, globalRole: 'spectator', role: 'director', tournamentId: window.ksmAuthBridge.tournament() })", director_token)
            promote = lambda: admin.evaluate("token => window.ksmAuthBridge.update({ token, globalRole: 'admin' })", token)
            server_name = lambda: api.get(f'/api/tournaments/{tid}').json()['payload']['setup']['tName']
            # The delete dialog's backup.
            downloads(admin)
            admin.get_by_test_id('setup-delete-tournament').click()
            demote()
            admin.get_by_test_id('delete-backup').click()
            assert files(admin) == [], 'the delete dialog gave a director a tournament file'
            assert len(messages) == 1 and 'admin' in messages[0].lower(), messages
            promote()
            admin.get_by_test_id('delete-backup').click()
            assert files(admin) == ['File_Cup.ksm']
            admin.reload()
            expect(admin.get_by_test_id('account-role')).to_contain_text('Admin', timeout=20000)
            # "Replace anyway", asked because another device saved while the Replace was on its way.
            held, holding = [], [True]
            admin.route(f'**/api/tournaments/{tid}*', lambda route: held.append(route) if holding[0] and route.request.method == 'PUT' and 'From File' in (route.request.post_data or '') else route.continue_())
            file = admin.evaluate('KSMTest.app.tournamentFilePayload()')
            file['setup']['tName'] = 'From File'
            admin.evaluate("file => KSMTest.app.confirmTournamentFileLoad(file, 'x.ksm')", file)
            admin.get_by_test_id('file-load-replace').click()
            for _ in range(100):
                if held:
                    break
                admin.wait_for_timeout(100)
            assert held, 'the Replace was not sent'
            with director.expect_response(lambda r: r.request.method == 'PUT' and r.url == base + f'/api/tournaments/{tid}' and r.status == 200):
                director.get_by_test_id('setup-tournament-name').fill('Other Device')
                director.get_by_test_id('setup-tournament-name').blur()
            holding[0] = False
            for route in held:
                route.continue_()
            admin.get_by_test_id('replace-conflict-anyway').wait_for()
            del messages[:]
            demote()
            admin.get_by_test_id('replace-conflict-anyway').click()
            admin.wait_for_timeout(1500)
            assert server_name() == 'Other Device', 'Replace anyway went through without the admin role'
            assert len(messages) == 1 and 'admin' in messages[0].lower(), messages
            # The question stays, and Cancel still settles it.
            admin.get_by_test_id('replace-conflict-cancel').click()
            expect(admin.get_by_test_id('setup-tournament-name')).to_have_value('Other Device')

            # Spectator (signed out, the public tournament).
            guest_context = browser.new_context()
            guest = guest_context.new_page()
            install_test_api(guest)
            guest.goto(base)
            expect(guest.get_by_test_id('home-tournament').filter(has_text='Other Device')).to_be_visible()
            expect(guest.get_by_test_id('library-load-file')).to_have_count(0)
            expect(guest.get_by_test_id('library-export')).to_have_count(0)
            guest.goto(base + f'/t/{tid}/overview')
            guest.wait_for_function("document.documentElement.classList.contains('ksm-ui-ready') && window.ksmAuthBridge.state().enabled")
            refuses(guest, tid, 'spectator')
            for context in [admin_context, creator_context, director_context, guest_context]:
                context.close()
    finally:
        mock.terminate()
        mock.wait(timeout=10)


def without_sign_in(browser):
    """Production today: no accounts, so staff keep the files as before."""
    with local_worker() as base:
        page = browser.new_page()
        install_test_api(page)
        page.goto(base)
        expect(page.get_by_test_id('library-load-file')).to_be_visible()
        answers = {'Tournament Name': 'Open Cup'}
        page.on('dialog', lambda d: d.accept(answers.get(d.message, 'open-cup' if 'password' not in d.message.lower() else 'staff-pass')))
        page.get_by_test_id('home-new-tournament').click()
        open_advanced(page)
        expect(page.get_by_test_id('setup-download-file')).to_be_visible()
        downloads(page)
        page.get_by_test_id('setup-download-file').click()
        assert files(page) == ['Open_Cup.ksm']
        page.evaluate("file => KSMTest.app.confirmTournamentFileLoad(file, 'x.ksm')", page.evaluate('KSMTest.app.tournamentFilePayload()'))
        expect(page.locator('[data-testid=file-load-replace], [data-testid=file-load-new]')).to_be_visible()
        page.close()


def main():
    with sync_playwright() as p:
        browser = launch_chromium(p)
        signed_in(p, browser)
        without_sign_in(browser)
        browser.close()
    print('PASS tournament files: admin only with sign-in on (buttons and actions), staff as before without it, safety copy and recovery files kept')


if __name__ == '__main__':
    main()
