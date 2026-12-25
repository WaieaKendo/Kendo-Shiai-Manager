"""The Draw column of Import CSV (#118): a draw made on paper is reproduced exactly.

Offline, through the UI, with made-up players:
  * a 10-player bracket by line number (its place numbers are not the lines) and 11 players in pools (A-a), rows out of order;
    Generate gives the sheet, seeds in the file do not move anyone, and the saved copy applied again (a reload, another device)
    has the same draw;
  * Registration shows the Draw column once a player has one, and it can be edited; Export CSV writes it;
  * a number given twice is listed and stops Generate; the corrected file imported again changes only the Draw;
    an empty cell changes nothing; one player twice in a file with two Draws is listed;
  * clubmates in a first match: a warning in the dialog, and Generate is still offered;
  * a division already drawn is left alone and listed, and once a match has a result it cannot be drawn again.
"""
import csv
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel
from ksm_browser import launch_chromium

BRACKET, POOLS = 'Paper Open', 'Paper Kids'
# The lines of KSM's 10-player bracket, top to bottom, as its place numbers.
LINES = [1, 2, 7, 8, 3, 4, 5, 6, 9, 10]


def main():
    problems = []
    tmp = Path(tempfile.mkdtemp())
    with sync_playwright() as p:
        browser = launch_chromium(p)
        page = browser.new_page(viewport={'width': 1280, 'height': 900})
        app = KsmApp.local(page, 'Director', problems=problems)
        app.answers['Create Staff password'] = ''  # offline harness: autosaves stay local
        app.expect_dialog('Imported', accept=True)
        page.evaluate("""([b, p]) => KSMTest.app.setDivisionLists({divisions: [b, p], divisionTypes: {[b]: 'Single Elimination', [p]: 'Round Robin'}, divisionCourts: {[b]: 'split', [p]: 'split'}})""", [BRACKET, POOLS])
        app.nav('registration')
        app.click('reg-tab-individual')

        def load(rows, header='Name,Dojo,Division,Seed,Draw'):
            path = tmp / f'draw{len(list(tmp.iterdir()))}.csv'
            path.write_text(header + '\n' + '\n'.join(','.join(r) for r in rows) + '\n', encoding='utf-8')
            app.seen_dialogs.clear()
            page.set_input_files(sel('reg-import-file'), str(path))
            return app.wait_for_dialogs(1)[0]

        state = lambda: app.payload()['state']
        draws = lambda div: {c['name']: c.get('draw', '') for c in state()['competitors'] if c['division'] == div}

        def check():
            app.nav('registration')
            app.click('generate-button')
            page.wait_for_selector(f'{sel("validation-modal")}:not(.hidden)')
            return page.inner_text(sel('validation-modal')), page.locator(sel('generate-confirm')).count() == 1

        def close(testid):
            app.click(testid)
            page.wait_for_selector(sel('validation-modal'), state='hidden')

        # Without a Draw the table and the file are as before.
        load([['Zed Zero', 'Kona', BRACKET, '', '']])
        page.wait_for_selector(sel('reg-row'))
        headers = lambda: page.locator('#regTable th').all_text_contents()
        assert headers() == ['Name', 'Dojo', 'Division', 'Seed', 'Status', ''], headers()
        app.expect_dialog('Remove', accept=True)
        app.click('reg-remove')

        bracket = [[f'B{i:02d}', f'Dojo {i}', BRACKET, '1' if i == 6 else '', str(i)] for i in range(1, 11)]
        slots = [f'{pool}-{s}' for pool, n in (('A', 4), ('B', 4), ('C', 3)) for s in 'abcd'[:n]]
        pools = [[f'K{i:02d}', f'Dojo {i}', POOLS, '', d] for i, d in enumerate(slots, 1)]
        bracket[4][4] = '4'  # B05 gets B04's line
        bracket[1][1] = bracket[0][1]  # B01 and B02, lines 1 and 2, are clubmates
        notice = load(sorted(bracket + pools, key=lambda r: r[0][::-1]))
        assert notice.startswith('Imported 21 players'), notice
        page.wait_for_selector(sel('reg-draw'))
        assert headers() == ['Name', 'Dojo', 'Division', 'Seed', 'Draw', 'Status', ''] and page.locator(sel('reg-draw')).count() == 21

        # A duplicate is listed and Generate is not offered.
        text, offered = check()
        assert not offered and 'Draw 4 is given to 2 players' in text and 'B04' in text and 'B05' in text, text
        close('validation-close')

        # The corrected file: only the Draw changes. An empty cell changes nothing; the same player twice is listed.
        before = state()['competitors']
        notice = load([['B05', 'Another Dojo', BRACKET, '9', '5'], ['B06', '', BRACKET, '', ''], ['K01', '', POOLS, '', 'A-a'], ['K01', '', POOLS, '', 'B-a']])
        assert 'Imported 0 players' in notice and 'Draw updated: 1 registered player.' in notice, notice
        assert 'K01: "A-a" kept, "B-a" not used' in notice, notice
        assert state()['competitors'] == [{**c, 'draw': '5'} if c['name'] == 'B05' else c for c in before]

        # A refused row does not stand in the way of the same player's correct one.
        notice = load([['Zoe Zane', '', BRACKET, 'Banana'], ['Zoe Zane', '', BRACKET, 'Registered']], 'Name,Dojo,Division,Status')
        assert 'Imported 1 player' in notice and 'Banana' in notice, notice
        page.locator(sel('reg-row')).filter(has=page.locator('input[value="Zoe Zane"]')).locator(sel('reg-remove')).click()
        page.wait_for_function("n => document.querySelectorAll('[data-testid=\"reg-row\"]').length === n", arg=21)

        # The column can be edited.
        cell = page.locator(sel('reg-row')).filter(has=page.locator('input[value="K11"]')).locator(sel('reg-draw'))
        cell.fill('C-d')
        cell.press('Tab')
        assert draws(POOLS)['K11'] == 'C-d'
        text, offered = check()
        assert not offered and 'Pool C has no player c' in text, text
        close('validation-close')
        cell.fill('C-c')
        cell.press('Tab')

        # Export CSV writes the column.
        _, exported = app.download('reg-export-csv')
        rows = list(csv.DictReader(Path(exported).read_text(encoding='utf-8').splitlines()))
        assert {r['Name']: r['Draw'] for r in rows} == {r[0]: r[4] for r in bracket + pools} | {'B05': '5'}, rows

        # Clubmates: a warning only. Generate reproduces the sheet.
        text, offered = check()
        assert offered and 'B01 and B02 are clubmates' in text, text
        close('generate-confirm')
        app.wait_generated()
        order = lambda: [state()['singleElimComps'][BRACKET][place - 1]['name'] for place in LINES]
        paper = [f'B{i:02d}' for i in range(1, 11)]
        assert order() == paper, order()
        want = {'A': ['K01', 'K02', 'K03', 'K04'], 'B': ['K05', 'K06', 'K07', 'K08'], 'C': ['K09', 'K10', 'K11']}
        got = {x['label']: [y['name'] for y in x['players']] for x in state()['pools'][POOLS]}
        assert got == want, got
        assert [[s for s, _ in v] for v in app.pool_slots(POOLS).values()] == [list('ABCD'), list('ABCD'), list('ABC')]
        firsts = {frozenset((m['red'], m['white'])) for m in state()['allMatches'][BRACKET] if m['red'] and m['white']}
        assert {frozenset(x) for x in (('B01', 'B02'),)} <= firsts, firsts

        # The saved copy applied again (a reload, another device).
        saved = app.payload()
        app.apply_live_update(saved)
        assert order() == paper and {x['label']: [y['name'] for y in x['players']] for x in state()['pools'][POOLS]} == want
        assert draws(BRACKET) == {n: str(i) for i, n in enumerate(paper, 1)}

        # Drawn already: a new file does not touch it, and says so.
        app.nav('registration')
        app.click('reg-tab-individual')
        notice = load([['B01', '', BRACKET, '', '2'], ['B02', '', BRACKET, '', '1']])
        assert 'Draw not changed, these divisions are already generated:' in notice and f'{BRACKET}: 2 players (B01, B02)' in notice, notice
        assert draws(BRACKET)['B01'] == '1' and order() == paper

        # A match with a result: the division is not drawn again.
        page.evaluate("""div => { const i = KSMTest.app.state.allMatches[div].findIndex(m => m.red && m.white);
          KSMTest.app.updateMatch(div, i, {done: true, wp: ['M', 'M']}); }""", BRACKET)
        app.expect_dialog('This division cannot be regenerated', accept=True)
        page.evaluate('d => KSMTest.app.regenerateSingleDivision(d)', BRACKET)
        assert order() == paper
        assert not problems, problems
        browser.close()
    print('PASS Draw column: a paper bracket and paper pools are reproduced exactly; what does not fit is listed')


if __name__ == '__main__':
    main()
