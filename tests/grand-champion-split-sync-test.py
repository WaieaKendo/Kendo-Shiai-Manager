"""#208: a grand champion on both courts, with several devices: both halves scored at once, and Setup changed on two devices.

The helpers are grand-champion-split-test.py's (this file is its own, so each stays within the suite's time limit per file).
"""
import importlib.util
from pathlib import Path

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, fetch_record
from ksm_browser import launch_chromium
from ksm_server import local_worker

_spec = importlib.util.spec_from_file_location('grand_champion_split', Path(__file__).resolve().parent / 'grand-champion-split-test.py')
split = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(split)
divisions, split_gc, update, row_of, decide, FOUR = split.divisions, split.split_gc, split.update, split.row_of, split.decide, split.FOUR


def cloud(browser, base, name, problems, final='B'):
    a = KsmApp.open_device(browser, base, 'A', problems, tournament_name=name)
    tid = a.create_tournament(); a.wait_idle()
    a.page.evaluate('entries=>KSMTest.configure(entries)', divisions(5))
    a.page.evaluate('KSMTest.app.setDraw({generated:false})')
    gc = split_gc(a, FOUR, final)
    for d in FOUR:
        decide(a, d)
    a.save_now(); a.wait_idle()
    b = KsmApp.open_device(browser, base, 'B', problems, f'?tournament={tid}')
    b.staff_login(); b.wait_idle()
    return a, b, tid, gc


def settle(base, tid, *apps):
    for app in apps:
        app.wait_idle()
    apps[0].page.wait_for_timeout(4000)  # an edit's own delayed save (3 s) is done
    record = fetch_record(base, tid)
    apps[0].page.wait_for_timeout(4000)
    assert fetch_record(base, tid)['revision'] == record['revision'], 'the devices keep saving'
    for app in apps:
        app.wait_revision(record['revision']); app.wait_idle()
    return record['payload']['state']


def two_tablets_case(browser, base):
    """Both courts score their half at once, Court B offline: both results and the Final's court are kept."""
    problems = []
    a, b, tid, gc = cloud(browser, base, 'Split courts', problems)
    a.open_court('A'); a.switch_division('Champions')
    b.open_court('B'); b.switch_division('Champions')
    b.page.context.set_offline(True)
    a.score_point('W', 'M'); a.next_match(settle=False)
    b.score_point('R', 'K'); b.next_match(settle=False)
    a.save_now(); a.wait_idle()
    b.page.context.set_offline(False); b.save_now()
    state = settle(base, tid, a, b)
    m = {x['elimNodeId']: x for x in state['allMatches'][gc]}
    assert (m['SF1']['done'], m['SF1']['wp'], m['SF1']['court']) == (True, ['M'], 'A'), m['SF1']
    assert (m['SF2']['done'], m['SF2']['rp'], m['SF2']['court']) == (True, ['K'], 'B'), m['SF2']
    assert m['F']['court'] == 'B' and {m['F']['white'], m['F']['red']} == {m['SF1']['white'], m['SF2']['red']}, m['F']
    b.wait_for(lambda: b.court_screen()['white'] == m['F']['white'], message='Court B on the Final')
    a.close(); b.close()
    assert not problems, problems


def merged_edits_case(browser, base):
    """Two devices change the row at once, one the courts and one the divisions: the draw follows the merged row, on both orders."""
    for late in ('courts', 'divisions'):
        problems = []
        a, b, tid, gc = cloud(browser, base, f'Split merge {late}', problems, final='A')
        first, second = (b, a) if late == 'courts' else (a, b)
        second.page.context.set_offline(True)
        update(a, gc, {'finalCourt': 'B'})
        update(b, gc, {'sources': [*FOUR, 'Seniors']})
        first.save_now(); first.wait_idle()
        second.page.context.set_offline(False); second.save_now()
        state = settle(base, tid, a, b)
        row, m = row_of(state, gc), {x['elimNodeId']: x['court'] for x in state['allMatches'][gc]}
        assert (row['sources'], row['court'], row['finalCourt'], state['divisionCourts'][gc]) == ([*FOUR, 'Seniors'], 'split', 'B', 'split'), f'{late}: {row}'
        assert len([c for c in state['singleElimComps'][gc] if c]) == 5 and m['F'] == 'B' and {m['SF1'], m['SF2']} == {'A', 'B'}, f'{late}: {m}'
        a.close(); b.close()
        assert not problems, problems


def started_elsewhere_case(browser, base):
    """The split is changed while the other court starts its match: the started draw keeps its courts, the director is told."""
    for patch in ({'finalCourt': 'A'}, {'court': 'A'}):
        problems = []
        a, b, tid, gc = cloud(browser, base, f'Split kept {next(iter(patch))}', problems)
        b.open_court('B'); b.switch_division('Champions')
        a.page.context.set_offline(True)
        update(a, gc, patch)
        b.score_point('W', 'M'); b.save_now(); b.wait_idle()
        a.page.context.set_offline(False); a.save_now()
        state = settle(base, tid, a, b)
        row = row_of(state, gc)
        assert (row['court'], row['finalCourt'], state['divisionCourts'][gc]) == ('split', 'B', 'split'), f'{patch}: {row}'
        assert {x['elimNodeId']: x['court'] for x in state['allMatches'][gc]} == {'SF1': 'A', 'SF2': 'B', 'F': 'B'}, patch
        assert any('a match had already started, so your change to its' in t for t in a.page.evaluate('KSMTest.toasts()')), patch
        a.close(); b.close()
        assert not problems, problems


def one_court_case(browser, base):
    """A split choice that cannot be used now (three divisions, or a pool) stays on the Final's court through a save conflict."""
    for name, patch in (('three divisions', {'sources': FOUR[:3]}), ('pool', {'format': 'Round Robin'})):
        problems = []
        a, b, tid, gc = cloud(browser, base, f'Split unused {name}', problems)
        update(a, gc, patch)
        a.save_now(); a.wait_idle()
        b.wait_revision(fetch_record(base, tid)['revision']); b.wait_idle()
        b.open_court('B'); b.switch_division('Champions')
        a.page.context.set_offline(True)
        update(a, gc, {'name': 'Grand Final'})
        b.score_point('W', 'M'); b.save_now(); b.wait_idle()
        a.page.context.set_offline(False); a.save_now()
        state = settle(base, tid, a, b)
        row = row_of(state, gc)
        assert (row['name'], row['court'], row['finalCourt']) == ('Grand Final', 'split', 'B'), f'{name}: {row}'
        assert state['divisionCourts'][gc] == 'B', f'{name}: the court setting became {state["divisionCourts"][gc]}'
        assert {m['court'] for m in state['allMatches'][gc]} == {'B'}, f'{name}: a match left Court B'
        assert any(m['wp'] == ['M'] for m in state['allMatches'][gc]), f'{name}: the point is lost'
        a.close(); b.close()
        assert not problems, problems


def main():
    with sync_playwright() as p:
        browser = launch_chromium(p)
        with local_worker() as base:
            two_tablets_case(browser, base)
            merged_edits_case(browser, base)
            started_elsewhere_case(browser, base)
            one_court_case(browser, base)
        browser.close()
    print('PASS a split grand champion with two tablets, and through save conflicts')


if __name__ == '__main__':
    main()
