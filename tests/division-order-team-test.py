"""#200 part 2: team events are movable rows in Setup's division list; every screen and court follows.

Offline (one device per case) through the Setup buttons, then a live backend for reload and a
second device. Also the No Show fix: a No Show after the draw leaves a court on another division
where it is, and the affected court finds its place again in the same division (it sent both courts
to the first ready division). Individual-only moves (#31) are tests/division-order-test.py's.

Every case runs even when an earlier one fails; the failed ones are listed at the end.
The today_* case is a regression check: a tournament without divisionOrder behaves as before.

    .venv/bin/python tests/division-order-team-test.py [case name ...]
"""
import sys
import traceback

from playwright.sync_api import sync_playwright
from golden_screen import SPECTATOR_JS
from ksm_app import KsmApp, app_path, sel
from ksm_browser import launch_chromium
from ksm_server import local_worker

TEAM = 'Team Event'


def people(prefix, n=4):
    return [{'name': f'{prefix} {i}', 'dojo': f'{prefix} Dojo {i}', 'seed': '', 'status': 'Checked'} for i in range(1, n + 1)]


def individual(name, court='A', entrants=None):
    return {'name': name, 'format': 'Round Robin', 'court': court, 'entrants': people(name) if entrants is None else entrants}


def team_event(court='A', teams=2, tournament='Single Elimination'):
    return {'team': True, 'format': '3-Person Team', 'tournament': tournament, 'teams': teams, 'court': court}


def open_local(browser, problems, entries, team_name=TEAM):
    """A staff device with a generated tournament; the (first) team event is renamed `team_name`."""
    page = browser.new_page(viewport={'width': 1280, 'height': 900})
    app = KsmApp.local(page, 'Director', problems=problems)
    app.answers['Create Staff password'] = ''
    app.configure(entries)
    if any(e.get('team') for e in entries):
        page.evaluate('n => KSMTest.updateTeamDivision(KSMTest.teamDivisions()[0].id, {name: n})', team_name)
    return app


def state(app):
    return app.payload()['state']


def team_ids(app):
    return [d['id'] for d in sorted(state(app)['teamDivisions'], key=lambda d: d['order'])]


# A division the app lists by itself on a hand-configured tournament (it keeps its empty match list).
BUILT_IN = 'Women’s Open'


def court_list(app, court='A'):
    return [d for d in app.page.evaluate('c => KSMTest.app.ksmCourtDivisionList(c)', court) if d != BUILT_IN]


def set_order(app, order):
    payload = app.payload()
    payload['state']['divisionOrder'] = order
    app.apply_live_update(payload)


def button(app, name, direction):
    return app.setup_team_event_row(name).locator(sel(f'setup-team-event-{direction}'))


def pointers(app):
    cs = state(app)['courtState']
    return {c: (cs[c]['division'], cs[c]['index']) for c in 'AB'}


def point_court(app, court, division, label=None):
    """Court `court`'s scorekeeper picks `division` (its stable id; `label`: the name shown)."""
    app.open_court(court)
    app.switch_division(label or division)
    app.wait_for(lambda: state(app)['courtState'][court]['division'] == division, message=f'Court {court} on {division}')


# ------------------------------------------------------------------ today's behaviour
def today_old_tournament(browser, problems):
    """No divisionOrder: courts start on the first individual, lists are individuals then the team event, and
    moving individuals (or team events) among themselves writes no field."""
    app = open_local(browser, problems, [individual('Kids'), individual('Juniors'), team_event()])
    team = team_ids(app)[0]
    assert 'divisionOrder' not in state(app), state(app).get('divisionOrder')
    assert pointers(app)['A'][0] == 'Kids', pointers(app)
    assert court_list(app) == ['Kids', 'Juniors', team], court_list(app)
    app.nav('setup')
    app.move_division('Juniors', 'up')
    assert state(app)['divisions'] == ['Juniors', 'Kids'], state(app)['divisions']
    assert court_list(app) == ['Juniors', 'Kids', team], court_list(app)
    assert 'divisionOrder' not in state(app), 'moving individuals among themselves wrote divisionOrder'
    second = app.page.evaluate("KSMTest.addTeamDivision('Adults')")
    app.page.evaluate("id => KSMTest.moveTeamDivision(id, 'up')", second)
    assert team_ids(app) == [second, team], team_ids(app)
    assert 'divisionOrder' not in state(app), 'moving team events among themselves wrote divisionOrder'


# ------------------------------------------------------------------ the Setup rows
def rows_shown_with_no_team(browser, problems):
    """Teams on: the team event is a row (tagged, no switch/select/rename/remove) even with no team entered."""
    app = open_local(browser, problems, [individual('Kids'), individual('Juniors'), team_event(teams=[])])
    app.nav('setup')
    order = app.setup_running_order()
    assert order == ['Kids', 'Juniors', TEAM], order
    row = app.setup_team_event_row(TEAM)
    assert row.count() == 1
    text = row.inner_text()
    assert 'Team event' in text.replace(TEAM, '') and '3-Person Team' in text, text
    assert row.locator('input, select').count() == 0, 'no switch, format or court controls on a team row'
    assert row.locator('button').count() == 2, 'only the move buttons'
    assert button(app, TEAM, 'up').is_enabled() and button(app, TEAM, 'down').is_disabled()
    assert app.setup_division_row('Juniors').locator(sel('setup-division-down')).is_enabled(), 'the last individual can move below'
    assert 'divisionOrder' not in state(app), 'drawing the rows wrote divisionOrder'


def phone_team_row(browser, problems):
    """Phone: the team row's move buttons are 44px targets and nothing overflows sideways."""
    app = open_local(browser, problems, [individual('Kids'), team_event()])
    app.page.set_viewport_size({'width': 390, 'height': 844})
    app.nav('setup')
    for direction in ('up', 'down'):
        box = button(app, TEAM, direction).bounding_box(timeout=5000)
        assert box['width'] >= 44 and box['height'] >= 44, (direction, box)
    assert app.page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'phone overflow'


def move_with_mouse_and_keyboard(browser, problems):
    """A team event goes middle, first and last; the keyboard keeps the focus; every list agrees."""
    app = open_local(browser, problems, [individual('Kids'), individual('Juniors'), team_event()])
    team = team_ids(app)[0]
    app.nav('setup')
    app.move_team_event(TEAM, 'up')
    assert app.setup_running_order() == ['Kids', TEAM, 'Juniors'], app.setup_running_order()
    assert state(app)['divisionOrder'] == ['Kids', team, 'Juniors'], state(app).get('divisionOrder')
    assert court_list(app) == ['Kids', team, 'Juniors']
    button(app, TEAM, 'up').focus()
    app.page.keyboard.press('Enter')
    app.wait_for(lambda: app.setup_running_order() == [TEAM, 'Kids', 'Juniors'], message='first with the keyboard')
    assert button(app, TEAM, 'up').is_disabled()
    focused = app.page.evaluate("() => [document.activeElement.dataset.testid, document.activeElement.closest('tr')?.dataset.testid]")
    assert focused == ['setup-team-event-down', 'setup-team-event-row'], focused
    assert court_list(app) == [team, 'Kids', 'Juniors']
    # An individual move after an order exists still works (all moves go through one function).
    app.move_division('Juniors', 'up')
    assert app.setup_running_order() == [TEAM, 'Juniors', 'Kids'], app.setup_running_order()
    assert state(app)['divisions'] == ['Juniors', 'Kids'] and state(app)['divisionOrder'] == [team, 'Juniors', 'Kids'], state(app)
    for _ in range(2):
        app.move_team_event(TEAM, 'down')
    assert app.setup_running_order() == ['Juniors', 'Kids', TEAM], app.setup_running_order()
    assert court_list(app) == ['Juniors', 'Kids', team]


def both_tables_agree(browser, problems):
    """The Team divisions table's up / down swaps team events; the main list follows, with and without an order."""
    app = open_local(browser, problems, [individual('Kids'), individual('Juniors'), team_event()])
    first = team_ids(app)[0]
    second = app.page.evaluate("KSMTest.addTeamDivision('Adults')")
    app.nav('setup')
    team_table = app.page.locator(sel('team-division-row'))
    assert app.setup_running_order() == ['Kids', 'Juniors', TEAM, 'Adults'], app.setup_running_order()
    team_table.nth(1).locator(sel('team-division-up')).click()
    app.wait_for(lambda: app.setup_running_order() == ['Kids', 'Juniors', 'Adults', TEAM], message='no order: the main list follows')
    assert 'divisionOrder' not in state(app)
    app.move_team_event('Adults', 'up')
    app.move_team_event('Adults', 'up')
    assert app.setup_running_order() == ['Adults', 'Kids', 'Juniors', TEAM], app.setup_running_order()
    assert team_ids(app) == [second, first], 'the team table follows the main list'
    team_table.nth(0).locator(sel('team-division-down')).click()
    app.wait_for(lambda: app.setup_running_order() == [TEAM, 'Kids', 'Juniors', 'Adults'], message='with an order: the team events trade places')
    assert state(app)['divisionOrder'] == [first, 'Kids', 'Juniors', second], state(app)['divisionOrder']
    # Adults has no draw, so no court lists it (ksmCourtDivisionList()).
    assert court_list(app) == [first, 'Kids', 'Juniors'], court_list(app)


def merged_moves_disagree(browser, problems):
    """Two devices' moves merged field by field: divisionOrder says one thing, `divisions` and the team events' own
    `order` another. The saved order wins everywhere, both team-table buttons work, and loading writes nothing."""
    app = open_local(browser, problems, [individual('Kids'), individual('Juniors'), team_event()])
    first = team_ids(app)[0]
    second = app.page.evaluate("KSMTest.addTeamDivision('Adults')")
    payload = app.payload()
    st = payload['state']
    order = ['Kids', first, 'Juniors', second]
    st['divisionOrder'] = order
    st['divisions'] = ['Juniors', 'Kids']
    for d in st['teamDivisions']:
        d['order'] = 0 if d['id'] == second else 1
    app.apply_live_update(payload)
    app.nav('setup')
    names = app.page.locator(sel('team-division-name'))
    shown = lambda: [names.nth(i).input_value() for i in range(names.count())]
    rows = app.page.locator(sel('team-division-row'))
    assert app.setup_running_order() == ['Kids', TEAM, 'Juniors', 'Adults'], app.setup_running_order()
    assert shown() == [TEAM, 'Adults'], ('the team table follows the saved order', shown())
    assert state(app)['divisions'] == ['Juniors', 'Kids'] and team_ids(app) == [second, first], 'reading the order wrote a list'
    assert rows.nth(0).locator(sel('team-division-up')).is_disabled() and rows.nth(1).locator(sel('team-division-down')).is_disabled()
    options = app.registration_division('Kids 1')[1]
    assert options == ['Kids', 'Juniors'], ('the Registration select follows the saved order', options)
    app.nav('setup')
    rows.nth(0).locator(sel('team-division-down')).click()
    app.wait_for(lambda: shown() == ['Adults', TEAM], message='down on the first team event moves it')
    assert app.setup_running_order() == ['Kids', 'Adults', 'Juniors', TEAM], app.setup_running_order()
    rows.nth(1).locator(sel('team-division-up')).click()
    app.wait_for(lambda: shown() == [TEAM, 'Adults'], message='up on the second team event moves it back')
    assert state(app)['divisionOrder'] == order, state(app)['divisionOrder']
    assert state(app)['divisions'] == ['Kids', 'Juniors'] and team_ids(app) == [first, second], 'a move puts the lists in agreement again'


def rename_then_move_in_one_click(browser, problems):
    """A name typed in the Team divisions table is saved by the click on the main list's button, and the click still moves the row."""
    app = open_local(browser, problems, [individual('Kids'), individual('Juniors'), team_event()])
    app.nav('setup')
    app.page.locator(sel('team-division-name')).fill('Adults')
    button(app, TEAM, 'up').click(timeout=5000)
    app.wait_for(lambda: app.setup_running_order() == ['Kids', 'Adults', 'Juniors'], message='renamed and moved')


def new_division_goes_last(browser, problems):
    """A division added after an order exists goes to the bottom, below team events; adding writes no order."""
    app = open_local(browser, problems, [individual('Kids'), team_event()])
    team = team_ids(app)[0]
    app.nav('setup')
    app.move_team_event(TEAM, 'up')
    before = state(app)['divisionOrder']
    app.page.fill(sel('custom-division-name'), 'Late')
    app.click('custom-division-add')
    app.wait_for(lambda: 'Late' in app.setup_running_order(), message='Late added')
    assert app.setup_running_order() == [TEAM, 'Kids', 'Late'], app.setup_running_order()
    assert state(app)['divisionOrder'] == before, 'adding a division must not write the order'
    app.move_division('Late', 'up')
    assert app.setup_running_order() == [TEAM, 'Late', 'Kids']
    assert state(app)['divisionOrder'] == [team, 'Late', 'Kids'], state(app)['divisionOrder']


def switched_off_then_on(browser, problems):
    """A division switched off leaves the order and returns last."""
    app = open_local(browser, problems, [individual('Kids'), individual('Juniors'), team_event()])
    app.nav('setup')
    app.move_team_event(TEAM, 'up')
    app.setup_division_row('Kids').locator(sel('setup-division-enabled')).click()
    app.wait_for(lambda: app.setup_running_order() == [TEAM, 'Juniors'], message='Kids off')
    app.setup_division_row('Kids').locator(sel('setup-division-enabled')).click()
    app.wait_for(lambda: app.setup_running_order() == [TEAM, 'Juniors', 'Kids'], message='Kids back last')


def teams_disabled_hides_the_row(browser, problems):
    """Teams Disabled: an undrawn team event is hidden, keeps its place, and the move buttons step over it."""
    app = open_local(browser, problems, [individual('Kids'), individual('Juniors'), individual('Seniors'), team_event(teams=[])])
    app.nav('setup')
    name = TEAM
    app.move_team_event(name, 'up')
    app.move_team_event(name, 'up')
    assert app.setup_running_order() == ['Kids', name, 'Juniors', 'Seniors'], app.setup_running_order()
    app.page.select_option(sel('team-enabled'), label='Disabled')
    app.wait_for(lambda: app.page.locator(sel('setup-team-event-row')).count() == 0, message='the undrawn team row hidden')
    app.move_division('Juniors', 'up')
    assert app.setup_running_order() == ['Juniors', 'Kids', 'Seniors'], app.setup_running_order()
    app.page.select_option(sel('team-enabled'), label='Enabled')
    app.wait_for(lambda: app.page.locator(sel('setup-team-event-row')).count() == 1, message='the team row back')
    assert app.setup_running_order() == ['Juniors', name, 'Kids', 'Seniors'], app.setup_running_order()


def spectator_move_refused(browser, problems):
    """A spectator cannot move a row (Setup is hidden; the move itself is refused)."""
    app = open_local(browser, problems, [individual('Kids'), individual('Juniors'), team_event()])
    team = team_ids(app)[0]
    set_order(app, ['Kids', team, 'Juniors'])
    app.page.evaluate(SPECTATOR_JS)
    before = state(app)
    app.page.evaluate("id => { KSMTest.app.ksmMoveSetupDivision(id, 'up'); KSMTest.app.ksmMoveSetupDivision('Juniors', 'up'); }", team)
    after = state(app)
    for key in ('divisions', 'divisionOrder', 'teamDivisions'):
        assert after.get(key) == before.get(key), (key, before.get(key), after.get(key))
    assert court_list(app) == ['Kids', team, 'Juniors']


# ------------------------------------------------------------------ after the draw
def mid_tournament_move(browser, problems):
    """A move mid-tournament leaves the court's division, bout and score alone; Continue and Up next then follow it."""
    app = open_local(browser, problems, [individual('Kids', entrants=people('Kids', 3)), individual('Juniors'), team_event()])
    team = team_ids(app)[0]
    point_court(app, 'A', 'Kids')
    app.score_point('W', 'M')
    # What the court shows, without its division dropdown's options: those follow the new order.
    shown = lambda: {k: v for k, v in app.court_screen().items() if k != 'options'}
    screen, before = shown(), (state(app)['courtState'], state(app)['allMatches'])
    app.nav('setup')
    app.move_team_event(TEAM, 'up')
    assert app.setup_running_order() == ['Kids', TEAM, 'Juniors']
    assert (state(app)['courtState'], state(app)['allMatches']) == before, 'the move changed the court or a match'
    app.open_court('A')
    assert shown() == screen, (screen, shown())
    options = [o for o in app.division_options() if o != BUILT_IN]
    assert options == ['Kids', TEAM, 'Juniors'], options
    app.score_point('W', 'M')
    for _ in range(10):
        app.next_match(settle=True)
        if app.court_screen()['complete']:
            break
        app.score_point('W', 'M')
        app.score_point('W', 'M')
    preview = app.page.get_by_test_id('queue-up-next')
    preview.wait_for(timeout=5000)
    assert f'Up next: {TEAM}' in preview.inner_text(), preview.inner_text()
    assert app.page.evaluate("KSMTest.app.ksmUpNext('A', 'Kids').division") == TEAM
    app.page.evaluate('KSMTest.renderTv()')
    app.wait_for(lambda: TEAM in app.page.locator('#tvLive').text_content(), message='TV names the team event next')
    # The Overview's look-ahead names the team event next; Brackets gives it the second place on Court A.
    app.nav('overview')
    card = app.page.locator('.director-court-card').first
    app.wait_for(lambda: TEAM.lower() in card.locator('.director-match-row').first.inner_text().lower(), message='Overview looks ahead to the team event')
    app.nav('results')
    tag = lambda name: app.page.locator(sel('result-card'), has=app.page.locator(sel('result-card-title'), has_text=name)).locator(sel('result-card-court')).inner_text().lower()
    assert (tag(TEAM), tag('Juniors')) == ('court a · 2nd', 'court a · 3rd'), (tag(TEAM), tag('Juniors'))
    app.open_court('A')
    button_text = app.page.locator(sel('court-continue')).inner_text()
    assert button_text == f'Continue to {TEAM} →', button_text
    app.click('court-continue')
    app.wait_for(lambda: state(app)['courtState']['A']['division'] == team, message='Continue went to the team event')


def live_scores_up_next(browser, problems):
    """Live Scores: a court waiting for the other court names the team event moved up as its next division."""
    split = {'name': 'Split', 'format': 'Single Elimination', 'court': 'split', 'entrants': people('S')}
    app = open_local(browser, problems, [split, individual('Juniors'), team_event()])
    app.nav('setup')
    app.move_team_event(TEAM, 'up')
    app.open_court('A')
    while app.current_match() and app.court_screen()['division'] == 'Split':
        app.score_point('W', 'M')
        app.next_match(settle=True)
    assert not app.court_screen()['complete'], 'Split waits for Court B'
    app.show_screen('public')
    up_next = app.page.locator(f'{sel("live-court-A")} {sel("live-up-next")}:visible')
    up_next.wait_for(timeout=5000)
    assert f'up next on this court: {TEAM}'.lower() in up_next.inner_text().lower(), up_next.inner_text()


# ------------------------------------------------------------------ No Show
NO_SHOW_ENTRIES = [individual('Adults'), individual('Kids'), individual('Seniors', 'B'), individual('Youth', 'B')]


def mark_individual_no_show(app, division):
    index, person = next((i, c) for i, c in enumerate(state(app)['competitors']) if c['division'] == division)
    app.expect_dialog('Mark ', accept=True)
    app.page.evaluate('i => KSMTest.app.cycleCompetitorStatus(i)', index)
    assert state(app)['competitors'][index]['status'] == 'NoShow'
    return person['name']


def mark_team_no_show(app, index=0):
    app.expect_dialog('Mark ', accept=True)
    app.page.evaluate('i => KSMTest.app.cycleTeamStatus(i)', index)
    assert state(app)['teams'][index]['status'] == 'NoShow'
    return state(app)['teams'][index]['team']


def assert_placed(app, court, division, gone):
    """Court `court` is on `division`, on an open bout of it without the No Show."""
    s = state(app)
    pointer = s['courtState'][court]
    assert pointer['division'] == division, f'Court {court}: {pointer}, expected {division}'
    bouts = s['allMatches'][division]
    assert 0 <= pointer['index'] < len(bouts), (pointer, len(bouts))
    m = bouts[pointer['index']]
    assert not m.get('done') and gone not in (m.get('white'), m.get('red'), m.get('teamWhite'), m.get('teamRed')), m


def no_show_setup(browser, problems, saved_order, a_division, tournament='Single Elimination'):
    """Court B on its second division (Youth); Court A on `a_division` ('Kids', its second, or the team event)."""
    app = open_local(browser, problems, NO_SHOW_ENTRIES + [team_event(teams=4, tournament=tournament)])
    team = team_ids(app)[0]
    if saved_order:
        set_order(app, [team, 'Adults', 'Kids', 'Seniors', 'Youth'])
    point_court(app, 'B', 'Youth')
    if a_division == 'team':
        point_court(app, 'A', team, TEAM)
    else:
        point_court(app, 'A', a_division)
    return app, team


def individual_no_show(saved_order):
    def case(browser, problems):
        # The affected court stays in its division, the other court does not move.
        app, _ = no_show_setup(browser, problems, saved_order, 'Kids')
        other = pointers(app)['B']
        gone = mark_individual_no_show(app, 'Kids')
        assert pointers(app)['B'] == other, f'Court B was moved: {other} -> {pointers(app)["B"]}'
        assert_placed(app, 'A', 'Kids', gone)
        # A No Show in a division neither court shows: both stay.
        app, _ = no_show_setup(browser, problems, saved_order, 'Kids')
        before = pointers(app)
        mark_individual_no_show(app, 'Seniors')
        assert pointers(app) == before, (before, pointers(app))
    return case


def team_no_show(saved_order, tournament):
    def case(browser, problems):
        # The court showing the team event stays on it; Court B stays.
        app, team = no_show_setup(browser, problems, saved_order, 'team', tournament)
        other = pointers(app)['B']
        gone = mark_team_no_show(app)
        assert pointers(app)['B'] == other, f'Court B was moved: {other} -> {pointers(app)["B"]}'
        assert_placed(app, 'A', team, gone)
        # A court on an individual division stays where it is.
        app, _ = no_show_setup(browser, problems, saved_order, 'Kids', tournament)
        before = pointers(app)
        mark_team_no_show(app)
        assert pointers(app) == before, (before, pointers(app))
    return case


# ------------------------------------------------------------------ reload and a second device
def reload_and_second_device(browser, problems):
    """The moved order is saved: a reload, a second device and a TV show it."""
    with local_worker() as base:
        a = KsmApp.open_device(browser, base, 'Director', problems, tournament_name='Order Cup')
        tid = a.create_tournament()
        a.configure([individual('Kids'), individual('Juniors'), team_event()])
        team = team_ids(a)[0]
        name = a.page.evaluate('KSMTest.teamDivisions()[0].name')
        a.nav('setup')
        a.move_team_event(name, 'up')
        a.save_now()
        a.wait_idle()
        want = ['Kids', team, 'Juniors']
        b = KsmApp.open_device(browser, base, 'Second', problems, f'?tournament={tid}')
        b.staff_login()
        tv = KsmApp.open_device(browser, base, 'TV A', problems, app_path(tid, 'tv', 'A'))
        a.reload()
        for app in (a, b, tv):
            app.wait_revision(a.revision())
            app.wait_for(lambda: state(app).get('divisionOrder') == want, message=f'{app.name}: the saved order')
            assert court_list(app) == want, (app.name, court_list(app))
        b.nav('setup')
        assert b.setup_running_order() == ['Kids', name, 'Juniors'], b.setup_running_order()


CASES = [
    today_old_tournament,
    rows_shown_with_no_team,
    phone_team_row,
    move_with_mouse_and_keyboard,
    both_tables_agree,
    merged_moves_disagree,
    rename_then_move_in_one_click,
    new_division_goes_last,
    switched_off_then_on,
    teams_disabled_hides_the_row,
    spectator_move_refused,
    mid_tournament_move,
    live_scores_up_next,
    ('no_show_individual', individual_no_show(False)),
    ('no_show_individual_saved_order', individual_no_show(True)),
    ('no_show_team_bracket', team_no_show(False, 'Single Elimination')),
    ('no_show_team_bracket_saved_order', team_no_show(True, 'Single Elimination')),
    ('no_show_team_round_robin', team_no_show(False, 'Round Robin')),
    ('no_show_team_round_robin_saved_order', team_no_show(True, 'Round Robin')),
    reload_and_second_device,
]


def main():
    named = [c if isinstance(c, tuple) else (c.__name__, c) for c in CASES]
    wanted = sys.argv[1:]
    failed = []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        for name, case in named:
            if wanted and name not in wanted:
                continue
            problems = []
            try:
                case(browser, problems)
                assert not problems, problems
                print(f'PASS {name}', flush=True)
            except Exception:
                failed.append(name)
                print(f'FAIL {name}\n{traceback.format_exc(limit=4)}', flush=True)
            finally:
                for context in list(browser.contexts):
                    context.close()
        browser.close()
    if failed:
        print(f'FAIL team events in the division order (#200): {", ".join(failed)}')
        sys.exit(1)
    print('PASS team events are rows of the division order; courts follow it and a No Show leaves them in place')


if __name__ == '__main__':
    main()
