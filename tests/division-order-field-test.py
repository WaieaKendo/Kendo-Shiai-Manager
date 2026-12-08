"""state.divisionOrder (#200, PR A): the optional combined running order behind a court's division list.

No visible change: a tournament without the field keeps its order (individual divisions, then
the generated team event) and its saved copy never gains the key. With the field, a court's
division list (what Continue / "Up next", the Court Queue and the TV read) follows it, a team
event first, in the middle or last; stale ids are skipped; a division the field does not name
comes after the named ones. A rename rewrites the field and a removal takes the division out.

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
        browser.close()
    print('PASS the optional division order drives a court\'s division list')


if __name__ == '__main__':
    main()
