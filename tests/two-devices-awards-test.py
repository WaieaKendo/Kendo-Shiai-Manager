"""An award typed in while another device's awards arrive stays on its own row (#331): it never writes over theirs.

    .venv/bin/python tests/two-devices-awards-test.py
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, fetch_record
from ksm_browser import launch_chromium
from ksm_server import local_worker


def main():
    problems = []
    with sync_playwright() as p, local_worker() as base:
        browser = launch_chromium(p)
        x = KsmApp.open_device(browser, base, 'X', problems, tournament_name='Two awards')
        tid = x.create_tournament(); x.wait_idle()
        y = KsmApp.open_device(browser, base, 'Y', problems, f'?tournament={tid}')
        y.staff_login(); y.wait_idle()
        for app in (x, y):
            app.nav('results')
        names = lambda app: app.page.evaluate("KSMTest.payload().state.awards.map(r=>r.name)")
        y.page.context.set_offline(True)
        x.page.get_by_role('button', name='+ Add Award').click()
        x.page.get_by_label('Recipient name').first.fill('Aya'); x.page.get_by_label('Recipient name').first.blur()
        x.save_now(); x.wait_idle()

        y.page.get_by_role('button', name='+ Add Award').click()
        y.page.get_by_label('Recipient name').first.click()
        y.page.keyboard.type('Be')
        y.page.context.set_offline(False)
        y.page.evaluate("()=>{KSMTest.app.saveTournamentToCloudWithReason('test',true)}")
        y.wait_for(lambda: names(y) == ['Aya', ''], message="the other device's award arrives while typing")
        y.page.keyboard.type('n'); y.page.keyboard.press('Tab')
        y.page.keyboard.type('Aiea'); y.page.keyboard.press('Tab')  # the dojo next to it
        y.save_now(); y.wait_idle()
        saved = [(r['name'], r['dojo']) for r in fetch_record(base, tid)['payload']['state']['awards']]
        assert saved == [('Aya', ''), ('Ben', 'Aiea')], saved
        shown = y.page.evaluate("[...document.querySelectorAll('.award-edit-row')].map(r=>[...r.querySelectorAll('input')].slice(1).map(i=>i.value))")
        assert shown == [['Aya', ''], ['Ben', 'Aiea']], shown
        x.close(); y.close(); browser.close()
        assert not problems, problems
    print('PASS an award typed in while others arrive stays on its own row (#331)')


if __name__ == '__main__':
    main()
