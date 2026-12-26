"""#119: "All Finals on the third court": every bracket's Final is played there, as soon as it is ready.

One device: which matches go there, a Final moved back or already started, the setting changed during the event.
Several devices: center court goes on to whichever Final is ready first, live, with its TV; the setting through a save conflict.
"""
import importlib.util
from pathlib import Path

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, fetch_record
from ksm_browser import launch_chromium
from ksm_server import local_worker

_spec = importlib.util.spec_from_file_location('third_court', Path(__file__).resolve().parent / 'third-court-test.py')
third = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(third)
gc, saved, card, settle, switch = third.gc, third.saved, third.card, third.settle, third.switch

OPEN, WOMEN = gc.division('Open', 'A', 'Aki', 'Ben', 'Cy', 'Di'), gc.division('Women', 'B', 'Cora', 'Dee', 'Ema', 'Flo')
POOLS = {**gc.division('Pools', 'split', *[f'P{i}' for i in range(8)]), 'format': 'Round Robin'}
GENERATE = 'KSMTest.app.generatePools({validated:true})'


def finals(app, on=True):
    app.nav('setup')
    app.page.locator('#centerCourtFinals').select_option('Enabled' if on else 'Disabled')


def courts(state):
    """Each bracket match's court, by division: {'Open': {'Semifinal': {'A'}, 'Final': {'C'}}}."""
    out = {}
    nodes = {n['id']: n['round'] for kind in ('singleElimNodes', 'championshipNodes', 'teamBracketNodes') for d in (state.get(kind) or {}).values() for n in d or []}
    for d, matches in state['allMatches'].items():
        for m in matches:
            node = m.get('elimNodeId') or m.get('champNodeId') or m.get('teamNodeId')
            if node:
                out.setdefault(d, {}).setdefault(nodes[node], set()).add(m['court'])
    return out


def play(app, court):
    """The court's next match, finished."""
    app.page.evaluate("c=>{KSMTest.app.chooseCourt(c);KSMTest.prepareCourt(c);KSMTest.play([['W','M'],['W','M']])}", court)


def final_of(state, div):
    return [m for m in state['allMatches'][div] if m['elimNodeId'] == 'F'][0]


def drawn_case(browser):
    problems = []
    app = gc.local_app(browser, [OPEN, WOMEN, POOLS], problems)
    page = app.page
    switch(app); finals(app)
    page.evaluate(GENERATE)
    want = {'Open': {'Semifinal': {'A'}, 'Final': {'C'}}, 'Women': {'Semifinal': {'B'}, 'Final': {'C'}}, 'Pools': {'Semifinal': {'A', 'B'}, 'Final': {'C'}}}
    assert courts(saved(app)) == want, courts(saved(app))
    # One Final moved back by hand stays there; a new draw sends it to the third court again.
    app.nav('overview'); box = card(app, 'C'); box.locator('.director-move-open').click()
    box.locator('li').filter(has_text='Winner SF').first.get_by_role('button', name='Move back').click()
    app.wait_for(lambda: sum(c['Final'] == {'C'} for c in courts(saved(app)).values()) == 2, message='one Final is back')
    page.evaluate(GENERATE)
    assert courts(saved(app)) == want, 'drawn again'
    # The division's own court changed: its Final still goes to the third court.
    app.nav('setup')
    page.locator('[data-testid=setup-division-row]').filter(has=page.locator('[aria-label="Enabled — Open"]')).locator('[data-testid=setup-division-court]').select_option('B')
    assert courts(saved(app))['Open'] == {'Semifinal': {'B'}, 'Final': {'C'}}, courts(saved(app))
    # Neither renaming the third court nor a refused switch-off moves a Final staff put elsewhere.
    app.nav('overview'); box = card(app, 'C'); box.locator('.director-move-open').click()
    box.locator('li').filter(has_text='Winner SF').first.get_by_role('button', name='Move back').click()
    app.wait_for(lambda: sum(c['Final'] == {'C'} for c in courts(saved(app)).values()) == 2, message='one Final is back again')
    page.locator('[data-testid=nav-setup]').click()
    page.locator('[data-testid=setup-division-row]').filter(has=page.locator('[aria-label="Enabled — Women"]')).locator('[data-testid=setup-division-court]').select_option('C')
    before = courts(saved(app))
    page.locator('#court3Name').fill('Main Hall'); page.locator('#court3Name').blur()
    app.wait_for(lambda: 'Main Hall' in third.menu(app), message='renamed')
    assert courts(saved(app)) == before, ('renamed', before, courts(saved(app)))
    switch(app, on=False)
    app.wait_for(lambda: page.locator('#centerCourt').input_value() == 'Enabled', message='Women is on it: it stays on')
    assert courts(saved(app)) == before, ('refused', before, courts(saved(app)))
    app.close(); assert not problems, problems
    print('PASS every bracket\'s Final is drawn on the third court, and can be moved back')


def team_and_champion_case(browser):
    problems = []
    team_event = {'team': True, 'format': '3-Person Team', 'tournament': 'Single Elimination', 'teams': 4, 'court': 'Both'}
    app = gc.local_app(browser, [OPEN, WOMEN, team_event], problems)
    switch(app); finals(app)
    champions = gc.bracket_gc(app, ['Open', 'Women'], court='A')
    state = saved(app)
    assert state['matchCourts'][champions] == {'elim:F': 'C'}, state['matchCourts']
    team = [d for d in state['teamBracketNodes'] if state['teamBracketNodes'][d]]
    assert team and [k for k, c in state['matchCourts'][team[0]].items() if c == 'C'] == [f"team:{n['id']}" for n in state['teamBracketNodes'][team[0]] if n['round'] == 'Final'], (team, state['matchCourts'])
    app.close(); assert not problems, problems
    print('PASS the Finals of a team event and a grand champion go there too')


def changed_during_case(browser):
    problems = []
    app = gc.local_app(browser, [OPEN, WOMEN, POOLS], problems)
    page = app.page
    page.evaluate(GENERATE)
    for _ in range(2):
        play(app, 'A'); play(app, 'B')
    page.evaluate("KSMTest.app.chooseCourt('A')")
    app.score_point('W', 'M')  # Open's Final has started on Court A
    switch(app); finals(app)
    at = lambda: {d: final_of(saved(app), d)['court'] for d in ('Open', 'Women')}
    app.wait_for(lambda: at() == {'Open': 'A', 'Women': 'C'}, message='only the Final not started yet moves')
    finals(app, on=False)
    app.wait_for(lambda: at() == {'Open': 'A', 'Women': 'B'}, message='and it goes back')
    finals(app)
    app.wait_for(lambda: at() == {'Open': 'A', 'Women': 'C'}, message='chosen again, it moves again')
    # A Final another device holds stays, so the switch-off is refused whole: nothing moves and the choice is kept.
    hold = "at=>{const p=KSMTest.app.tournamentPayload();const m=p.state.allMatches.Women.find(m=>m.elimNodeId==='F');if(at)m.scoredBy={clientId:'other',tabId:'x',name:'Other',at:Date.now()};else delete m.scoredBy;KSMTest.app.applyTournamentPayload(p)}"
    page.evaluate(hold, True)
    app.nav('setup'); page.locator('#centerCourt').select_option('Disabled')
    app.wait_for(lambda: page.locator('#centerCourt').input_value() == 'Enabled', message='held: it stays on')
    assert at() == {'Open': 'A', 'Women': 'C'} and page.locator('#centerCourtFinals').input_value() == 'Enabled', at()
    assert courts(saved(app))['Pools']['Final'] == {'C'}, 'the other waiting Final did not leave either'
    page.evaluate(hold, False)
    # The third court switched off: its waiting Finals go home with it.
    switch(app, on=False)
    app.wait_for(lambda: at() == {'Open': 'A', 'Women': 'B'} and page.evaluate('KSMTest.payload().setup')['centerCourt'] == 'Disabled', message='off, with its Final back')
    app.close(); assert not problems, problems
    print('PASS the setting changed during the event moves only Finals that have not started')


def live_case(browser, base):
    """Center court's tablet and TV, untouched, go on to the Final that is ready first; then staff continue to the next."""
    problems = []
    desk = KsmApp.open_device(browser, base, 'Desk', problems, tournament_name='Finals live')
    tid = desk.create_tournament(); desk.wait_idle()
    desk.page.evaluate('entries=>KSMTest.configure(entries)', [OPEN, WOMEN])
    switch(desk); finals(desk)
    desk.page.evaluate(GENERATE); desk.save_now(); desk.wait_idle()
    center = KsmApp.open_device(browser, base, 'Center', problems, f'?tournament={tid}')
    center.staff_login(); center.wait_idle(); center.click('nav-courts'); center.click('nav-court-c'); center.wait_idle()
    tv = center.page.context.new_page(); tv.goto(f'{base}/t/{tid}/tv/c')
    assert center.court_screen()['white'] == '—', center.court_screen()
    for _ in range(2):
        play(desk, 'B')
    desk.save_now(); desk.wait_idle()
    f = final_of(saved(desk), 'Women')
    center.wait_for(lambda: center.court_screen()['white'] == f['white'], message="Women's Final on center court by itself")
    tv.wait_for_function('n=>document.body.innerText.toUpperCase().includes(n.toUpperCase())', arg=f['white'], timeout=20000)
    for _ in range(2):
        play(desk, 'A')
    desk.save_now(); desk.wait_idle(); center.wait_idle()
    assert center.court_screen()['division'] == 'Women', 'it stays on the Final it has'
    center.score_point('W', 'M'); center.score_point('W', 'M'); center.next_match(settle=False)
    center.page.get_by_role('button', name='Continue to Open').first.click()
    o = final_of(saved(center), 'Open')
    center.wait_for(lambda: center.court_screen()['white'] == o['white'], message="Open's Final next")
    state = settle(base, tid, desk, center)
    assert final_of(state, 'Women')['done'] and final_of(state, 'Women')['court'] == 'C'
    tv.close(); desk.close(); center.close(); assert not problems, problems
    print('PASS center court takes the Final that is ready first, live, and goes on to the next')


def conflict_case(browser, base):
    """The setting switched on while a court, offline, starts its Final: that Final stays and its points are kept."""
    problems = []
    desk = KsmApp.open_device(browser, base, 'Desk', problems, tournament_name='Finals conflict')
    tid = desk.create_tournament(); desk.wait_idle()
    desk.page.evaluate('entries=>KSMTest.configure(entries)', [OPEN, WOMEN])
    switch(desk); desk.page.evaluate(GENERATE)
    for _ in range(2):
        play(desk, 'A'); play(desk, 'B')
    desk.page.evaluate("KSMTest.app.chooseCourt('B')")
    desk.save_now(); desk.wait_idle()
    a = KsmApp.open_device(browser, base, 'A', problems, f'?tournament={tid}')
    a.staff_login(); a.wait_idle(); a.open_court('A'); a.wait_idle()
    a.page.context.set_offline(True)
    a.score_point('W', 'M')
    finals(desk); desk.save_now(); desk.wait_idle()
    a.page.context.set_offline(False); a.save_now()
    state = settle(base, tid, desk, a)
    assert (final_of(state, 'Open')['court'], final_of(state, 'Open')['wp']) == ('A', ['M']), final_of(state, 'Open')
    assert final_of(state, 'Women')['court'] == 'C', final_of(state, 'Women')
    assert a.court_screen()['division'] == 'Open' and a.court_screen()['white_points'] == 'M', a.court_screen()
    desk.close(); a.close(); assert not problems, problems
    print('PASS a Final started offline meanwhile stays on its court with its points')


def drawn_offline_case(browser, base, draws_offline, off=False):
    """One device draws while the other switches the setting on (#334): every Final is on the third court, whoever saves first.
    `off`: the other device switches it off instead: every Final is on its own court."""
    problems = []
    desk = KsmApp.open_device(browser, base, 'Desk', problems, tournament_name=f"Finals drawn {'offline' if draws_offline else 'online'}{' off' if off else ''}")
    tid = desk.create_tournament(); desk.wait_idle()
    desk.page.evaluate('entries=>KSMTest.configure(entries)', [OPEN, WOMEN])
    if off:
        switch(desk); finals(desk)
    desk.save_now(); desk.wait_idle()
    a = KsmApp.open_device(browser, base, 'Tablet', problems, f'?tournament={tid}')
    a.staff_login(); a.wait_idle()
    offline, online = a, desk
    drawer, chooser = (offline, online) if draws_offline else (online, offline)
    offline.page.context.set_offline(True)
    drawer.page.evaluate(GENERATE)
    if off:
        finals(chooser, on=False)
    else:
        switch(chooser); finals(chooser)
    online.save_now(); online.wait_idle()
    offline.page.context.set_offline(False); offline.save_now()
    state = settle(base, tid, desk, a)
    want = {'Open': {'Semifinal': {'A'}, 'Final': {'A' if off else 'C'}}, 'Women': {'Semifinal': {'B'}, 'Final': {'B' if off else 'C'}}}
    assert courts(state) == want, (draws_offline, courts(state))
    assert off or {d: m.get('elim:F') for d, m in state['matchCourts'].items()} == {'Open': 'C', 'Women': 'C'}, state['matchCourts']
    desk.close(); a.close(); assert not problems, problems
    print(f"PASS drawn {'offline' if draws_offline else 'online'} while the other device switched the third court's Finals {'off: they are on their own courts' if off else 'on: they go there'}")


if __name__ == '__main__':
    with sync_playwright() as p, local_worker() as base:
        browser = launch_chromium(p)
        drawn_case(browser)
        team_and_champion_case(browser)
        changed_during_case(browser)
        live_case(browser, base)
        conflict_case(browser, base)
        for draws_offline in (True, False):
            drawn_offline_case(browser, base, draws_offline)
            drawn_offline_case(browser, base, draws_offline, off=True)
        browser.close()
