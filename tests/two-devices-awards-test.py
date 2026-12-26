"""An award typed in while another device's awards arrive stays on its own row (#331): it never writes over theirs.

    .venv/bin/python tests/two-devices-awards-test.py
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, fetch_record
from ksm_browser import launch_chromium
from ksm_server import local_worker

FOCUS = """()=>{const rows=[...document.querySelectorAll('.award-edit-row')].map(r=>[...r.querySelectorAll('input')]);const e=document.activeElement;
  const row=rows.findIndex(r=>r.includes(e));return row<0?null:[row,rows[row].indexOf(e),e.value]}"""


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
        y.wait_for(lambda: names(y) == ['Aya', 'Be'], message="the other device's award arrives while typing")
        y.wait_for(lambda: y.page.evaluate(FOCUS) == [1, 1, 'Be'], message='the cursor went along with the award')
        y.page.keyboard.type('n'); y.page.keyboard.press('Tab')
        y.page.keyboard.type('Aiea'); y.page.keyboard.press('Tab')  # the dojo next to it
        y.save_now(); y.wait_idle()
        saved = [(r['name'], r['dojo']) for r in fetch_record(base, tid)['payload']['state']['awards']]
        assert saved == [('Aya', ''), ('Ben', 'Aiea')], saved
        shown = y.page.evaluate("[...document.querySelectorAll('.award-edit-row')].map(r=>[...r.querySelectorAll('input')].slice(1).map(i=>i.value))")
        assert shown == [['Aya', ''], ['Ben', 'Aiea']], shown

        # The cursor in an empty name, nothing typed yet, when Dan's award comes above it: the name stays empty.
        x.wait_for(lambda: names(x) == ['Aya', 'Ben'], message='both on X'); x.wait_idle()
        y.page.context.set_offline(True)
        x.page.get_by_role('button', name='+ Add Award').click()
        x.page.get_by_label('Recipient name').nth(2).fill('Dan'); x.page.get_by_label('Recipient name').nth(2).blur()
        x.save_now(); x.wait_idle()
        y.page.get_by_role('button', name='+ Add Award').click()
        y.page.get_by_label('Recipient name').nth(2).click()
        y.page.context.set_offline(False)
        y.page.evaluate("()=>{KSMTest.app.saveTournamentToCloudWithReason('test',true)}")
        y.wait_for(lambda: y.page.evaluate(FOCUS) == [3, 1, ''], message='the cursor went along, with nothing typed')
        y.page.keyboard.type('Eri'); y.page.keyboard.press('Tab'); y.save_now(); y.wait_idle()
        assert names(y) == ['Aya', 'Ben', 'Dan', 'Eri'], names(y)
        for _ in range(2):
            y.page.get_by_role('button', name='Remove award').nth(2).click()
        y.save_now(); y.wait_idle()

        # Ben is typed over here while it is removed there and Cy's comes in its place: Cy's row is not written over.
        x.wait_for(lambda: names(x) == ['Aya', 'Ben'], message='both on X'); x.wait_idle()
        y.page.context.set_offline(True)
        x.page.get_by_role('button', name='Remove award').nth(1).click()
        x.page.get_by_role('button', name='+ Add Award').click()
        x.page.get_by_label('Recipient name').nth(1).fill('Cy'); x.page.get_by_label('Recipient name').nth(1).blur()
        x.save_now(); x.wait_idle()
        y.page.get_by_role('button', name='+ Add Award').click()
        y.page.get_by_label('Recipient name').nth(1).click(); y.page.keyboard.press('End'); y.page.keyboard.type('ji')
        y.page.context.set_offline(False)
        y.page.evaluate("()=>{KSMTest.app.saveTournamentToCloudWithReason('test',true)}")
        y.wait_for(lambda: 'Cy' in names(y), message="Cy's award arrives")
        y.page.keyboard.press('Tab')
        y.wait_for(lambda: 'Your change to an award was not saved' in y.toast(), message='told that Ben is gone')
        y.save_now(); y.wait_idle()
        saved = [r['name'] for r in fetch_record(base, tid)['payload']['state']['awards']]
        assert 'Aya' in saved and 'Cy' in saved and not any('ji' in n for n in saved), saved
        x.close(); y.close(); browser.close()
        assert not problems, problems
    print('PASS an award typed in while others arrive stays on its own row (#331)')


if __name__ == '__main__':
    main()
