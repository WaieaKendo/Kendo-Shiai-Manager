"""After a save conflict no score stays on players it was not scored for, on two real devices (#305, #316).

A court tablet is offline and scores; another device saves first; the tablet reconnects:
  1. #305's steps: the second tablet still holds the first match, or has finished it with the other winner. The Final
     point is not on the other player.
  2. A grand champion semifinalist corrected by the director: the Final the court scored after it goes too.
  3. #316: staff mark the player No Show while the court scores offline.
Each time the tablet ends as the server has it, is told in one notice, and no further save follows.
The many variants are dropped-score-rebase-test.py; the helpers are grand-champion-test.py's.

    .venv/bin/python tests/dropped-score-devices-test.py [305 | champion | noshow ...]
"""
import importlib.util
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, app_path, fetch_record
from ksm_browser import launch_chromium
from ksm_server import local_worker

_spec = importlib.util.spec_from_file_location('grand_champion', Path(__file__).resolve().parent / 'grand-champion-test.py')
gct = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gct)


def rows(all_matches, div):
    return [(m.get('white'), m.get('red'), bool(m.get('done')), m.get('wp') or [], m.get('rp') or [],
             (m.get('completedResult') or {}).get('winner') or '') for m in all_matches.get(div, [])]


def devices(browser, base, divisions, problems, name):
    """The director, with the draw made and saved."""
    a = KsmApp.open_device(browser, base, 'Director', problems, tournament_name=name)
    tid = a.create_tournament(); a.wait_idle()
    a.page.evaluate('entries=>KSMTest.configure(entries)', divisions)
    return a, tid


def tablet(browser, base, tid, name, court, problems):
    b = KsmApp.open_device(browser, base, name, problems, app_path(tid, 'court', court))
    b.wait_generated(); b.staff_login(); b.wait_idle(); b.open_court(court)
    return b


def win(app, side='W'):
    """Two points and Next Match on the court screen; the players."""
    m = app.current_match()
    assert m, f'{app.name}: nothing to score: {app.court_screen()}'
    app.score_point(side, 'M'); app.score_point(side, 'K'); app.next_match(settle=True)
    return m['white'], m['red']


def point(app, side='W'):
    m = app.current_match()
    assert m, f'{app.name}: nothing to score: {app.court_screen()}'
    app.score_point(side, 'M')
    return m['white'], m['red']


def reconnect(app):
    app.page.context.set_offline(False); app.save_now(); app.wait_idle()


def settled(base, tid, apps, problems, fails):
    """The server's copy once nothing more is saved; every device has it."""
    apps[0].page.wait_for_timeout(4000)  # a delayed save (3 s) is done
    record = fetch_record(base, tid)
    apps[0].page.wait_for_timeout(3500)
    if fetch_record(base, tid)['revision'] != record['revision']:
        fails.append('the devices keep saving')
    for app in apps:
        app.wait_revision(record['revision']); app.wait_idle()
    return record['payload']['state']


def check_copies(state, apps, div, fails):
    for app in apps:
        got = rows(app.all_matches(), div)
        if got != rows(state['allMatches'], div):
            fails.append(f'{app.name} differs from the server: {got} / {rows(state["allMatches"], div)}')


def check_told(app, texts, fails):
    """One notice says all of it: a second toast would replace the first."""
    toasts = app.page.evaluate('KSMTest.toasts()')
    if not any(all(text in t for text in texts) for t in toasts):
        fails.append(f'{app.name} is not told {texts} in one notice; notices: {[t for t in toasts if "saved" in t]}')


def own(app, state, court):
    mine = app.page.evaluate('KSMTest.clientId()')
    return [e['label'] for k in ('courtActionHistory', 'courtRedoHistory') for e in state[k][court]
            if e.get('clientId') == mine]


def issue_305(browser, base, how, problems, fails):
    div = 'Open'
    director, tid = devices(browser, base, [gct.division(div, 'A', 'Aki', 'Ben', 'Cora')], problems, f'305 {how}')
    director.page.evaluate('KSMTest.app.generatePools({validated:true})'); director.wait_idle()
    first = tablet(browser, base, tid, 'Tablet 1', 'A', problems)
    second = tablet(browser, base, tid, 'Tablet 2', 'A', problems)
    first.page.context.set_offline(True)
    pair = win(first, 'W')
    final = point(first)
    if how == 'held':
        assert point(second, 'R') == pair
        notice = f"{div}: {pair[0]} vs {pair[1]} is being scored on another device, so this court's score was not saved."
    else:
        assert win(second, 'R') == pair
        notice = f"{div}: {pair[0]} vs {pair[1]} was already finished on another device, so this court's result was not saved."
    second.wait_idle()
    theirs = rows(fetch_record(base, tid)['payload']['state']['allMatches'], div)
    reconnect(first)
    state = settled(base, tid, (director, first, second), problems, fails)
    got = rows(state['allMatches'], div)
    if got != theirs:
        fails.append(f'the server is not as the second tablet saved it: {got} / {theirs}')
    check_copies(state, (director, first, second), div, fails)
    check_told(first, [notice, f"{div}: the players changed on another device, so this court's score for "
                               f"{final[0]} vs {final[1]} was not saved."], fails)
    if own(first, state, 'A'):
        fails.append(f'the dropped actions are still on Undo/Redo: {own(first, state, "A")}')
    for app in (director, first, second):
        app.page.context.close()


def champion(browser, base, problems, fails):
    director, tid = devices(browser, base, gct.ON_A, problems, 'Champion corrected')
    director.page.evaluate('KSMTest.app.setDraw({generated:false})')
    gc = gct.bracket_gc(director, ['Open', 'Women', 'Masters'])
    for name in ('Open', 'Women', 'Masters'):
        gct.decide(director, name)
    director.save_now(); director.wait_idle()
    court = tablet(browser, base, tid, 'Court B', 'B', problems)
    court.page.context.set_offline(True)
    semi = win(court, 'W')
    final = win(court, 'W')
    source = court.page.evaluate("([gc,n])=>KSMTest.payload().state.singleElimComps[gc].find(p=>p.name===n).winnerOf",
                                 [gc, semi[0]])
    gct.reopen(director, source)
    director.page.evaluate("d=>{KSMTest.app.chooseCourt('A');KSMTest.app.selectScorekeeperDivision(d);"
                           "KSMTest.prepareCourt('A');KSMTest.play([['R','M']])}", source)
    director.save_now(); director.wait_idle()
    reconnect(court)
    state = settled(base, tid, (director, court), problems, fails)
    scored = [r for r in rows(state['allMatches'], gc) if r[2] or r[3] or r[4]]
    if scored:
        fails.append(f'a grand champion match is still scored: {scored}')
    check_copies(state, (director, court), gc, fails)
    told = "Champions: the players changed on another device, so this court's score for "
    check_told(court, [f'{told}{semi[0]} vs {semi[1]} was not saved.', f'{told}{final[0]} vs {final[1]} was not saved.'], fails)
    if own(court, state, 'B'):
        fails.append(f'the dropped actions are still on Undo/Redo: {own(court, state, "B")}')
    # Setup names no grand champion.
    director.nav('setup')
    text = director.page.locator('#setup').inner_text()
    if 'Grand Champion: ' in text:
        fails.append(f'Setup still names a Grand Champion: {text[text.index("Grand Champion: "):][:60]!r}')
    for app in (director, court):
        app.page.context.close()


def noshow(browser, base, problems, fails):
    div = 'Open'
    director, tid = devices(browser, base, [gct.division(div, 'A', 'Aki', 'Ben', 'Cora', 'Dee')], problems, 'No show')
    director.page.evaluate('KSMTest.app.generatePools({validated:true})'); director.wait_idle()
    court = tablet(browser, base, tid, 'Court A', 'A', problems)
    court.page.context.set_offline(True)
    first = win(court, 'W')
    win(court, 'W')
    win(court, 'W')
    absent = first[0]
    director.expect_dialog('Mark ', accept=True)
    director.page.evaluate("""name=>{const at=()=>KSMTest.payload().state.competitors.findIndex(c=>c.name===name);
      for(let i=0;i<3&&KSMTest.payload().state.competitors[at()].status!=='NoShow';i++)KSMTest.app.cycleCompetitorStatus(at())}""", absent)
    director.save_now(); director.wait_idle()
    theirs = fetch_record(base, tid)['payload']['state']['allMatches']
    assert not any(absent in (r[0], r[1]) for r in rows(theirs, div)), f'{absent} is not out of the bracket: {rows(theirs, div)}'
    reconnect(court)
    state = settled(base, tid, (director, court), problems, fails)
    for r in rows(state['allMatches'], div):
        if absent in (r[0], r[1]):
            fails.append(f'the No Show {absent} is still in a match: {r}')
    if any(r[2] and r[5] == absent for r in rows(state['allMatches'], div)):
        fails.append(f'a match stays won by the No Show {absent}')
    final = state['allMatches'][div][-1]
    if final.get('done') or final.get('wp') or final.get('rp'):
        fails.append(f'the Final stays scored on a result that is gone: {rows(state["allMatches"], div)[-1]}')
    check_copies(state, (director, court), div, fails)
    toasts = court.page.evaluate('KSMTest.toasts()')
    if not any(f'{div}' in t and 'not saved' in t and (f'{first[0]} vs {first[1]}' in t or 'bracket was changed' in t) for t in toasts):
        fails.append(f'the court is not told of {first[0]} vs {first[1]}: {[t for t in toasts if "saved" in t]}')
    if any(absent in label for label in own(court, state, 'A')):
        fails.append(f'the dropped action is still on Undo/Redo: {own(court, state, "A")}')
    for app in (director, court):
        app.page.context.close()


CASES = {
    '305, first match held': lambda *a: issue_305(a[0], a[1], 'held', a[2], a[3]),
    '305, first match finished': lambda *a: issue_305(a[0], a[1], 'finished', a[2], a[3]),
    'champion, semifinalist corrected': champion,
    'noshow while the court scores offline': noshow,
}


def main():
    wanted = sys.argv[1:]
    failed = []
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        for name, case in CASES.items():
            if wanted and not any(w in name for w in wanted):
                continue
            problems, fails = [], []
            try:
                case(browser, base, problems, fails)
            except Exception as e:  # reported with the others
                fails.append(f'ERROR {type(e).__name__}: {e}')
            fails += problems
            print(f"{'FAIL' if fails else 'ok  '} {name}", flush=True)
            for f in fails:
                print(f'       {f}', flush=True)
            if fails:
                failed.append(name)
        browser.close()
    assert not failed, f'{len(failed)} cases failed: {failed}'
    print('PASS two devices: no score stays on players it was not scored for, and the court is told (#305, #316)')


if __name__ == '__main__':
    main()
