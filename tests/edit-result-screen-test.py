"""Editing a finished result on the Results screen (#13, 1.8).

Staff open a division, press "Edit a result", choose a match, correct its points and save: the later round gets the new
winner, both courts stay on their match, Undo does not bring the old points back. A match a started one depends on is
refused and named; a tie is refused where a winner is needed; hansoku and Fusen-sho give the points they give on a court; a result
another device changed meanwhile is not written over. A spectator has no button and the command refuses.

    .venv/bin/python tests/edit-result-screen-test.py [folder for screenshots]
"""
import sys

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel
from ksm_browser import launch_chromium

checks = 0


def check(cond, msg):
    global checks
    assert cond, msg
    checks += 1


def main():
    problems, shots = [], sys.argv[1] if len(sys.argv) > 1 else ''
    with sync_playwright() as p:
        browser = launch_chromium(p)
        app = KsmApp.local(browser.new_page(viewport={'width': 1280, 'height': 900}), 'D', problems=problems)
        page = app.page
        page.evaluate('()=>{window.confirm=()=>true;window.alert=()=>{};window.prompt=()=>null}')
        app.configure([{'name': 'Op', 'format': 'Single Elimination', 'court': 'A',
                        'entrants': [{'name': f'P{i}', 'dojo': f'D{i}', 'seed': '', 'status': 'Checked'} for i in range(1, 5)]}])
        page.evaluate("()=>{KSMTest.prepareCourt('A');KSMTest.play([['W','M'],['W','K']])}")
        first, second = page.evaluate("()=>KSMTest.app.state.allMatches.Op.filter(m=>m.position==='Semifinal').map(m=>({w:m.white,r:m.red}))")
        final = "()=>{const m=KSMTest.app.state.allMatches.Op.find(m=>m.position==='Final');return [m.white,m.red]}"
        check(first['w'] in page.evaluate(final), 'the winner is in the Final')
        page.evaluate("()=>{const m=KSMTest.prepareCourt('A');KSMTest.app.point('W','M')}")
        court = "()=>{const s=KSMTest.app.state,m=s.matches[s.current];return [m.white,m.red,m.wp.join(''),s.score.W.join('')]}"
        was = page.evaluate(court)

        def open_editor():
            app.show_screen('results')
            page.evaluate("()=>KSMTest.app.openResultsBracket('Op')")
            page.locator(sel('edit-result-open')).click()

        def pick(name):
            page.locator(sel('edit-result-pick')).filter(has_text=name).first.click()

        preview, save = page.locator(sel('edit-result-preview')), page.locator(sel('edit-result-save'))
        white, red = page.locator(sel('edit-result-white')), page.locator(sel('edit-result-red'))
        open_editor()
        check(page.locator(sel('edit-result-pick')).count() == 1, 'only the finished match is listed')
        if shots:
            page.screenshot(path=f'{shots}/edit-list.png')
        pick(first['w'])
        check(save.is_disabled(), 'nothing to save yet')
        white.get_by_role('button', name="Remove White's point K").click()
        white.get_by_role('button', name="Remove White's point M").click()
        check('needs a winner' in preview.inner_text() and save.is_disabled(), preview.inner_text())
        white.get_by_role('button', name='White: one hansoku more').click()
        check(red.get_by_text('No points').count() == 1, 'one hansoku gives nothing')
        white.get_by_role('button', name='White: one hansoku more').click()
        check(red.get_by_role('button', name="Remove Red's point H").count() == 1, 'two hansoku give an H')
        text = preview.inner_text()
        check(f"{first['r']} wins" in text and f"Final: {first['r']} instead of {first['w']}" in text, text)
        if shots:
            page.screenshot(path=f'{shots}/edit-match.png')
            page.set_viewport_size({'width': 390, 'height': 844})
            page.screenshot(path=f'{shots}/edit-phone.png')
            wide = page.evaluate("()=>[...document.querySelectorAll('.edit-result *')].filter(e=>e.getBoundingClientRect().right>391).length")
            check(wide == 0, f'{wide} parts are wider than the phone')
            page.set_viewport_size({'width': 1280, 'height': 900})
        save.click()
        check('Saved' in page.locator(sel('edit-result-saved')).inner_text(), 'saved is said')
        check(first['r'] in page.evaluate(final) and first['w'] not in page.evaluate(final), page.evaluate(final))
        check(page.evaluate(court) == was, f'the court keeps its match and its point: {page.evaluate(court)}')
        page.evaluate('()=>{for(let i=0;i<4;i++)KSMTest.app.undo()}')
        done = "()=>{const m=KSMTest.app.state.allMatches.Op.find(m=>m.done);return m&&[m.wp,m.rp,m.wt]}"
        check(page.evaluate(done) == [[], ['H'], 2], f'Undo leaves the corrected result: {page.evaluate(done)}')

        # Another device corrects it while the editor is open.
        pick(first['w'])
        red.get_by_role('button', name="Remove Red's point H").click()
        white.get_by_role('button', name='White wins by Fusen-sho').click()
        check(white.get_by_role('button', name="Remove White's point F").count() == 2, 'Fusen-sho is two F')
        page.evaluate("""()=>{const c=KSMTest.app.KSMCommands,m=c.editableResults('Op')[0];c.saveResultEdit('Op',m.id,{wp:['D'],rp:[],wt:0,rt:0},m.seen)}""")
        if save.is_enabled():
            save.click()
        check('changed on another device' in preview.inner_text(), preview.inner_text())
        check(page.evaluate(done) == [['D'], [], 0], 'the other correction stands')

        # The Final has started.
        page.evaluate("()=>{KSMTest.prepareCourt('A');KSMTest.play([['R','M']]);KSMTest.prepareCourt('A');KSMTest.app.point('W','M')}")
        open_editor()
        pick(first['w'])
        white.get_by_role('button', name="Remove White's point D").click()
        red.get_by_role('button', name='Red Men').click()
        check('has started and depends on this result' in preview.inner_text() and save.is_disabled(), preview.inner_text())
        red.get_by_role('button', name="Remove Red's point M").click()
        white.get_by_role('button', name='White Tsuki').click()
        check('as before' in preview.inner_text(), preview.inner_text())
        save.click()
        check(page.evaluate(done) == [['T'], [], 0], 'the same winner can still be corrected')

        payload = app.payload()
        viewer = KsmApp.local(browser.new_page(), 'V', session='spectator', problems=problems)
        viewer.apply_live_update(payload)
        viewer.page.evaluate("()=>KSMTest.app.openResultsBracket('Op')")
        check(viewer.page.locator(sel('edit-result-open')).count() == 0, 'a spectator has no button')
        refused = viewer.page.evaluate("()=>{const c=KSMTest.app.KSMCommands,m=KSMTest.app.state.allMatches.Op.find(m=>m.done);return [c.editableResults('Op').length,c.saveResultEdit('Op',KSMTest.app.matchSyncIdentity(m),{wp:['M'],rp:[],wt:0,rt:0}).ok]}")
        check(refused == [0, False], refused)
        browser.close()
    assert not problems, problems[:5]
    print(f'PASS edit a result on the screen: {checks} checks')


main()
