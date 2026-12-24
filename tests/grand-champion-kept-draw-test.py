"""#210: a grand champion changed in Setup while another device starts its match: the started draw is kept, whole.

The helpers are grand-champion-test.py's (this file is its own, so each stays within the suite's time limit per file).
"""
import importlib.util
from pathlib import Path

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, fetch_record
from ksm_browser import launch_chromium
from ksm_server import local_worker

_spec = importlib.util.spec_from_file_location('grand_champion', Path(__file__).resolve().parent / 'grand-champion-test.py')
gct = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gct)
ON_A = gct.ON_A
division = gct.division
bracket_gc = gct.bracket_gc
decide = gct.decide

def kept_draw_case(browser, base):
    """#210 review: the director changes the grand champion while Court B scores its first point (two saves meet). The
    started draw is kept, on its court; its row says the same again, the director is told, and Withdraw offers its divisions."""
    problems = []
    divisions = [*ON_A, division('Juniors', 'A', 'Gus', 'Hal')]
    cases = [('its divisions', {'sources': ['Open', 'Juniors', 'Masters']}, ('director',)),
             ('its divisions', {'sources': ['Masters', 'Women', 'Open']}, ('director',)),
             ('its format', {'format': 'Round Robin'}, ('director', 'court')),
             ('its court', {'court': 'A'}, ('director', 'court')),
             (None, None, ('director',))]  # removed
    for what, patch, order in cases:
        for offline in order:  # whose save comes second
            tag = f'{patch or "removed"}, the {offline} saves second'
            a = KsmApp.open_device(browser, base, 'A', problems, tournament_name=f'Kept draw {cases.index((what, patch, order))} {offline}')
            tid = a.create_tournament(); a.wait_idle()
            a.page.evaluate('entries=>KSMTest.configure(entries)', divisions)
            a.page.evaluate('KSMTest.app.setDraw({generated:false})')
            gc = bracket_gc(a, ['Open', 'Women', 'Masters'])
            decide(a, 'Open', 'Aki'); decide(a, 'Women', 'Cora')
            a.save_now(); a.wait_idle()
            b = KsmApp.open_device(browser, base, 'B', problems, f'?tournament={tid}')
            b.staff_login(); b.wait_idle(); b.open_court('B')
            b.wait_for(lambda: b.court_screen()['white'] == 'Cora', message='Court B on the semifinal')
            first, second = (b, a) if offline == 'director' else (a, b)
            second.page.context.set_offline(True)
            if patch:
                assert a.page.evaluate('([id,p])=>KSMTest.updateGrandChampion(id,p)', [gc, patch]) is None
            else:
                assert a.page.evaluate('id=>KSMTest.removeGrandChampion(id)', gc)
            b.score_point('W', 'M')
            first.save_now(); first.wait_idle()
            second.page.context.set_offline(False); second.save_now()
            for app in (first, second):
                app.wait_idle()
            a.page.wait_for_timeout(3500)  # the edit's own delayed save (3 s) is done
            record = fetch_record(base, tid)
            a.page.wait_for_timeout(1500)
            assert fetch_record(base, tid)['revision'] == record['revision'], f'{tag}: the devices keep saving'
            for app in (a, b):
                app.wait_revision(record['revision']); app.wait_idle()
            state = record['payload']['state']
            row = next((g for g in state['grandChampions'] if g['id'] == gc), None)
            assert row and (row['sources'], row['format'], row['court'], state['divisionCourts'][gc]) == (['Open', 'Women', 'Masters'], 'Single Elimination', 'B', 'B'), f'{tag}: {row}'
            sf1 = next(m for m in state['allMatches'][gc] if m['elimNodeId'] == 'SF1')
            assert (sf1['white'], sf1['red'], sf1['wp']) == ('Cora', 'Aki', ['M']), f'{tag}: the point: {sf1}'
            assert {m['court'] for m in state['allMatches'][gc]} == {'B'}, f'{tag}: the started match left its court'
            screen = b.court_screen()
            assert (screen['white'], screen['white_points']) == ('Cora', 'M'), f'{tag}: {screen}'
            told = 'Champions: a match had already started, so ' + (f'your change to {what} was not applied.' if patch else 'it was not removed.')
            assert told in a.page.evaluate('KSMTest.toasts()'), f'{tag}: {a.page.evaluate("KSMTest.toasts()")}'
            assert told not in b.page.evaluate('KSMTest.toasts()'), f'{tag}: the court is told of a change it did not make'
            if patch and patch.get('sources', ['', ''])[1] == 'Juniors':
                # Women is offered in Withdraw once its match is no longer started.
                b.undo(); b.wait_idle(); a.wait_revision(fetch_record(base, tid)['revision'])
                a.nav('setup')
                a.click('grand-champion-withdraw')
                assert {'source:Open', 'source:Women'} <= set(a.page.evaluate('KSMTest.grandChampionQuestion()')['choices']), f'{tag}: Withdraw'
            a.close(); b.close()
    assert not problems, problems


def main():
    with sync_playwright() as p:
        browser = launch_chromium(p)
        with local_worker() as base:
            kept_draw_case(browser, base)
        browser.close()
    print('PASS a started grand champion draw keeps its divisions, format and court, and the director is told')


if __name__ == '__main__':
    main()
