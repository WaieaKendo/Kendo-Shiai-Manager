"""state.divisionOrder (#200, PR A): the optional combined running order behind a court's division list.

No visible change: a tournament without the field keeps its order (individual divisions, then
the generated team event) and its saved copy never gains the key. With the field, a court's
division list (what Continue / "Up next", the Court Queue and the TV read) follows it, a team
event first, in the middle or last; stale ids are skipped; a division the field does not name
comes after the named ones. A rename rewrites the field and a removal takes the division out.

#200 part 2: the lists that built their own order follow it too (the court and Pools dropdowns,
Results, Regenerate, print), Generate starts a court on the division placed first, loading the
sample tournament clears the order, and the test API's whole-list setter keeps it.

Offline, through the test API: a hand-made copy with two individual divisions on Court A and
one team event (id team-1) on both courts, with a generated (empty) match list.
"""
import copy
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp
from ksm_browser import launch_chromium

TEAM = 'team-1'


def listing(app, court='A'):
    return app.page.evaluate('c => KSMTest.app.ksmCourtDivisionList(c)', court)


# Each list's division names, as the screen shows them, top to bottom.
# The division the app lists by itself (main()'s `extra`) is left out of every list.
BUILT_IN = 'Women’s Open'


def options(app, selector):
    names = app.page.evaluate("s => [...document.querySelectorAll(s)].map(o => o.textContent.trim())", selector)
    return [n for n in names if n != BUILT_IN]


def court_dropdown(app):
    app.open_court('A')
    return options(app, '#score [data-testid="court-division-select"] option')


def pools_dropdown(app):
    app.nav('registration')
    return options(app, '#poolDiv option')


def results_cards(app):
    app.nav('results')
    app.page.wait_for_function("document.querySelectorAll('[data-testid=result-card-title]').length >= 3")
    return options(app, '[data-testid=result-card-title]')


def regenerate_list(app):
    app.nav('registration')
    app.click('regenerate-division-button')
    app.page.wait_for_selector('[data-testid=regenerate-option-name]')
    names = options(app, '[data-testid=regenerate-option-name]')
    app.click('regenerate-modal-close')
    return names


def printed(app, testid, names):
    app.nav('setup')
    app.click(testid)
    text = app.page.locator('#printBody').inner_text().lower()
    assert all(n.lower() in text for n in names), (testid, text[:400])
    return sorted(names, key=lambda n: text.index(n.lower()))


NAMES = ['Kids', 'Juniors', 'Team Event']
LISTS = [
    ('court dropdown', court_dropdown),
    ('Pools dropdown', pools_dropdown),
    ('Results cards', results_cards),
    ('Regenerate list', regenerate_list),
    ('print brackets', lambda app: printed(app, 'setup-export-brackets', NAMES)),
    ('print results', lambda app: printed(app, 'setup-export-results', NAMES)),
]


def generated(browser, problems):
    """A real draw: Kids, Juniors and a team event, all on Court A."""
    page = browser.new_page(viewport={'width': 1280, 'height': 900})
    app = KsmApp.local(page, 'Director', problems=problems)
    app.answers['Create Staff password'] = ''
    people = lambda d: [{'name': f'{d[0]}{i}', 'dojo': f'Dojo {i}', 'seed': '', 'status': 'Checked'} for i in range(1, 4)]
    app.configure([{'name': d, 'format': 'Round Robin', 'court': 'A', 'entrants': people(d)} for d in ('Kids', 'Juniors')]
                  + [{'team': True, 'format': '3-Person Team', 'tournament': 'Single Elimination', 'teams': 2, 'court': 'A'}])
    page.evaluate("KSMTest.updateTeamDivision(KSMTest.teamDivisions()[0].id, {name: 'Team Event'})")
    return app, page.evaluate('KSMTest.teamDivisions()[0].id')


def regenerate_all(app):
    app.page.evaluate('KSMTest.app.generatePools({validated: true})')
    return app.payload()['state']['courtState']['A']['division']


def check_lists(app, want):
    wrong = []
    for label, read in LISTS:
        got = read(app)
        if got != want:
            wrong.append(f'{label}: {got}, expected {want}')
    return wrong


def today_lists(browser, problems):
    """Regression: without a saved order every list is individuals then the team event, and none writes the field."""
    app, _ = generated(browser, problems)
    wrong = check_lists(app, NAMES)
    assert not wrong, wrong
    assert regenerate_all(app) == 'Kids', 'Court A starts on the first individual division'
    assert 'divisionOrder' not in app.payload()['state'], app.payload()['state'].get('divisionOrder')
    app.page.close()


def ordered_lists(browser, problems):
    app, team = generated(browser, problems)

    def order(value):
        payload = app.payload()
        payload['state']['divisionOrder'] = value
        app.apply_live_update(payload)

    order([team, 'Juniors', 'Kids'])
    wrong = check_lists(app, ['Team Event', 'Juniors', 'Kids'])
    # A draw generated with this order: Court A starts on the team event, placed first.
    start = regenerate_all(app)
    if start != team:
        wrong.append(f'Court A starts on {start}, expected the team event placed first')
    order(['Juniors', team, 'Kids'])
    start = regenerate_all(app)
    if start != 'Juniors':
        wrong.append(f'Court A starts on {start}, expected Juniors placed first')
    app.page.evaluate("KSMTest.app.setDivisionLists({divisions: ['Kids', 'Juniors']})")
    if app.payload()['state'].get('divisionOrder') != ['Juniors', team, 'Kids']:
        wrong.append(f"the test API's setter lost the order: {app.payload()['state'].get('divisionOrder')}")
    app.expect_dialog('Replace the divisions', accept=True)
    app.expect_dialog('Loaded 50 individual competitors', accept=True)
    app.page.evaluate('KSMTest.app.loadFullTournament()')
    if app.payload()['state'].get('divisionOrder'):
        wrong.append(f"the sample tournament kept the old order: {app.payload()['state']['divisionOrder']}")
    assert not wrong, '\n' + '\n'.join(wrong)
    app.page.close()


def main():
    problems = []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        page = browser.new_page(viewport={'width': 1280, 'height': 900})
        app = KsmApp.local(page, 'Director', problems=problems)
        base = copy.deepcopy(app.payload())
        st = base['state']
        st['divisions'] = ['Kids', 'Juniors']
        st['divisionTypes'] = {'Kids': 'Round Robin', 'Juniors': 'Round Robin'}
        st['divisionCourts'] = {'Kids': 'A', 'Juniors': 'A', TEAM: 'Both'}
        st.pop('divisionOrder', None)
        st['teamDivisions'] = [{'id': TEAM, 'name': 'Team Event', 'teamFormat': '3-Person Team', 'teamTournamentFormat': 'Single Elimination',
                                'court': 'Both', 'awardMode': 'top2', 'order': 0}]
        st['allMatches'] = {'Kids': [], 'Juniors': [], TEAM: []}

        def apply(order=None):
            payload = copy.deepcopy(base)
            if order is not None:
                payload['state']['divisionOrder'] = order
            app.apply_live_update(payload)

        apply()
        default = listing(app)
        # Whatever else the app lists on Court A (it adds a standard division of its own) keeps its place after these.
        extra = [d for d in default if d not in ('Kids', 'Juniors', TEAM)]
        assert default == ['Kids', 'Juniors', TEAM] + extra, default
        assert 'divisionOrder' not in app.payload()['state'], 'an old tournament gains no divisionOrder'
        for order, want in [
            ([TEAM, 'Kids', 'Juniors'], [TEAM, 'Kids', 'Juniors']),
            (['Kids', TEAM, 'Juniors'], ['Kids', TEAM, 'Juniors']),
            (['Juniors', 'Kids', TEAM], ['Juniors', 'Kids', TEAM]),
            (['gone', TEAM, TEAM], [TEAM, 'Kids', 'Juniors']),
            ([TEAM], [TEAM, 'Kids', 'Juniors']),
        ]:
            apply(order)
            assert listing(app) == want + extra, (order, listing(app))
            assert app.payload()['state']['divisionOrder'] == order, 'the field is saved as it was set'
        # Through the app: a rename rewrites the name in the saved order, a removal takes the division out.
        apply([TEAM, 'Kids', 'Juniors'])
        assert page.evaluate("KSMTest.app.ksmRenameSetupDivision('Kids', 'Under 12')") is None
        assert app.payload()['state']['divisionOrder'] == [TEAM, 'Under 12', 'Juniors'], app.payload()['state'].get('divisionOrder')
        page.evaluate("KSMTest.app.ksmRemoveSetupDivision('Juniors')")
        assert app.payload()['state']['divisionOrder'] == [TEAM, 'Under 12'], app.payload()['state'].get('divisionOrder')
        assert listing(app)[:2] == [TEAM, 'Under 12'], listing(app)
        # Court B lists only the team event here (the individuals are on A).
        apply([TEAM, 'Kids', 'Juniors'])
        assert listing(app, 'B') == [TEAM], listing(app, 'B')
        assert not problems, problems
        page.close()
        today_lists(browser, problems)
        print("ok: today's behaviour (no saved order) in every list and at Generate")
        ordered_lists(browser, problems)
        assert not problems, problems
        browser.close()
    print('PASS the optional division order drives a court\'s division list and every other list')


if __name__ == '__main__':
    main()
