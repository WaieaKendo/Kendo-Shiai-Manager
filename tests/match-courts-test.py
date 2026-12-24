"""A court per match (#13): a match moved to the other court is played there and nowhere else.

No UI yet: the move goes through the app's ksmSetMatchCourts(division, keys, court) (test API), which
returns nothing when it moved the matches and the reason when it refuses.

Three divisions on Court A, against a throwaway `wrangler dev`: Elim (single elimination, 8),
Pools (round robin, 4) and a 3-person team bracket (4 teams). A started match cannot be moved.
A semifinal moved to Court B before its quarterfinals are played is played on B, also after a
reload; a pool match and a whole team pairing move too; Overview's counts per court follow.
Drawing a division again, or changing its court in Setup, clears its moves. A tournament where
nothing was moved has no matchCourts key.
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, fetch_record, sel
from ksm_browser import launch_chromium
from ksm_server import local_worker

ELIM, POOLS = 'Elim', 'Pools'


def entrants(prefix, n):
    return [{'name': f'{prefix} {i:02d}', 'dojo': f'Dojo {i:02d}', 'seed': '', 'status': 'Checked'} for i in range(1, n + 1)]


def state_of(app):
    return app.payload()['state']


def node(state, division, node_id):
    return next(m for m in state['allMatches'][division] if m.get('elimNodeId') == node_id)


def move(app, division, keys, court):
    return app.page.evaluate('([d, k, c]) => KSMTest.app.ksmSetMatchCourts(d, k, c)', [division, keys, court])


def key_of(app, match):
    return app.page.evaluate('m => KSMTest.app.matchCourtKey(m)', match)


def totals(app, division):
    """Overview's bout count of the division on each court."""
    return app.page.evaluate("d => ['A', 'B'].map(c => KSMTest.app.directorDivisionProgress(d, c).total)", division)


def division_list(app, court):
    return app.page.evaluate('c => KSMTest.app.ksmCourtDivisionList(c)', court)


def show(app, court, division):
    """Court screen of `court` on `division`."""
    app.show_screen('score')
    app.open_court(court)
    app.switch_division(division)
    app.wait_for(lambda: app.court_screen()['selected'] == division, message=f'Court {court} to show {division}')


def queue_rows(app):
    return app.page.locator(f'{sel("court-queue")} .queue-row').all_inner_texts()


def queued(app, *names):
    """Whether the queue has a row naming all of `names`."""
    return any(all(n in row for n in names) for row in queue_rows(app))


def check_queues(app, division, names, court, other):
    show(app, court, division)
    app.wait_for(lambda: queued(app, *names), message=f'{names} in Court {court}\'s queue: {queue_rows(app)}')
    show(app, other, division)
    assert not queued(app, *names), f'{names} still in Court {other}\'s queue: {queue_rows(app)}'


def main():
    problems = []
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        app = KsmApp.open_device(browser, base, 'Director', problems, tournament_name='Match Court Cup')
        tid = app.create_tournament()
        app.configure([
            {'name': ELIM, 'format': 'Single Elimination', 'court': 'A', 'entrants': entrants('Elim', 8)},
            {'name': POOLS, 'format': 'Round Robin', 'court': 'A', 'entrants': entrants('Pool', 4)},
            {'team': True, 'format': '3-Person Team', 'tournament': 'Single Elimination', 'teams': 4, 'court': 'A'},
        ])
        state = state_of(app)
        assert 'matchCourts' not in state, state['matchCourts']
        team = next(d for d, ms in state['allMatches'].items() if ms and ms[0].get('teamNodeId'))

        # A match with points is refused, and with it everything asked in the same call.
        show(app, 'A', ELIM)
        app.score_point('W', 'M')
        app.wait_for(lambda: node(state_of(app), ELIM, 'QF1')['wp'] == ['M'], message='the point')
        before = state_of(app)
        for keys in (['elim:QF1'], ['elim:SF2', 'elim:QF1']):
            assert move(app, ELIM, keys, 'B'), f'a started match was moved: {keys}'
            after = state_of(app)
            assert after['allMatches'] == before['allMatches'] and 'matchCourts' not in after, keys
        app.save_now('untouched')
        app.wait_idle()
        assert 'matchCourts' not in fetch_record(base, tid)['payload']['state']

        # A semifinal of a one-court division to Court B.
        assert totals(app, ELIM) == [7, 0], totals(app, ELIM)
        assert ELIM not in division_list(app, 'B'), division_list(app, 'B')
        reason = move(app, ELIM, ['elim:SF2'], 'B')
        assert not reason, reason
        state = state_of(app)
        assert state['matchCourts'] == {ELIM: {'elim:SF2': 'B'}}, state['matchCourts']
        assert node(state, ELIM, 'SF2')['court'] == 'B'
        assert totals(app, ELIM) == [6, 1], totals(app, ELIM)
        assert ELIM in division_list(app, 'B'), division_list(app, 'B')

        # Court A plays the quarterfinals: its next bout is Semifinal 1, never the moved one.
        show(app, 'A', ELIM)
        for i in range(4):
            qf = f'QF{i + 1}'
            app.wait_for(lambda: node(state_of(app), ELIM, qf)['white'] in app.court_screen()['white'], message=f'{qf} on Court A')
            if not node(state_of(app), ELIM, qf)['wp']:
                app.score_point('W', 'M')
            app.next_match(settle=True)
            app.wait_for(lambda: node(state_of(app), ELIM, qf)['done'], message=f'{qf} done')
        state = state_of(app)
        sf1, sf2 = node(state, ELIM, 'SF1'), node(state, ELIM, 'SF2')
        assert sf2['ready'] and sf2['court'] == 'B' and sf1['court'] == 'A', (sf1, sf2)
        app.wait_for(lambda: sf1['white'] in app.court_screen()['white'], message='Semifinal 1 on Court A')

        def semifinal_on_b():
            show(app, 'B', ELIM)
            app.wait_for(lambda: sf2['white'] in app.court_screen()['white'] and sf2['red'] in app.court_screen()['red'],
                         message=f'Semifinal 2 on Court B: {app.court_screen()}')
            assert ELIM in app.division_options(), app.division_options()
            show(app, 'A', ELIM)
            assert sf2['white'] not in app.court_screen()['white'], app.court_screen()

        semifinal_on_b()
        app.save_now('semifinal moved')
        app.wait_idle()
        saved = fetch_record(base, tid)['payload']['state']
        assert saved['matchCourts'] == {ELIM: {'elim:SF2': 'B'}} and node(saved, ELIM, 'SF2')['court'] == 'B', saved.get('matchCourts')
        app.reload()
        app.wait_generated()
        if app.page.locator(sel('staff-auth')).inner_text().strip() != 'Logout':
            app.staff_login()
        assert state_of(app)['matchCourts'] == {ELIM: {'elim:SF2': 'B'}}
        semifinal_on_b()

        # A pool match: the last one of the pool.
        pool = [m for m in state_of(app)['allMatches'][POOLS] if not m.get('championship')][-1]
        pool_key, names = key_of(app, pool), (pool['white'], pool['red'])
        a_total, b_total = totals(app, POOLS)
        reason = move(app, POOLS, [pool_key], 'B')
        assert not reason, reason
        assert totals(app, POOLS) == [a_total - 1, b_total + 1], totals(app, POOLS)
        assert POOLS in division_list(app, 'B'), division_list(app, 'B')
        check_queues(app, POOLS, names, 'B', 'A')

        # A whole team pairing.
        pairing = [m for m in state_of(app)['allMatches'][team] if m['teamNodeId'] == 'SF2']
        teams = (pairing[0]['teamWhite'], pairing[0]['teamRed'])
        assert totals(app, team) == [9, 0], totals(app, team)
        reason = move(app, team, ['team:SF2'], 'B')
        assert not reason, reason
        state = state_of(app)
        assert {m['court'] for m in state['allMatches'][team] if m['teamNodeId'] == 'SF2'} == {'B'}
        assert {m['court'] for m in state['allMatches'][team] if m['teamNodeId'] == 'SF1'} == {'A'}
        assert totals(app, team) == [6, 3], totals(app, team)
        assert team in division_list(app, 'B'), division_list(app, 'B')
        check_queues(app, team, teams, 'B', 'A')

        # Drawn again: the division's moves are cleared, the others stay.
        app.regenerate_division(POOLS)
        state = state_of(app)
        assert POOLS not in state['matchCourts'] or not state['matchCourts'][POOLS], state['matchCourts']
        assert state['matchCourts'][ELIM] == {'elim:SF2': 'B'} and state['matchCourts'][team] == {'team:SF2': 'B'}
        assert {m['court'] for m in state['allMatches'][POOLS]} == {'A'}

        # Moving back writes the other court.
        reason = move(app, team, ['team:SF2'], 'A')
        assert not reason, reason
        state = state_of(app)
        assert state['matchCourts'][team] == {'team:SF2': 'A'}
        assert {m['court'] for m in state['allMatches'][team]} == {'A'}

        # A court change in Setup is the whole division's: its moves go.
        app.nav('setup')
        app.setup_division_row(ELIM).locator(sel('setup-division-court')).select_option(value='B')
        state = state_of(app)
        assert not state.get('matchCourts', {}).get(ELIM), state.get('matchCourts')
        assert {m['court'] for m in state['allMatches'][ELIM] if not m['done']} == {'B'}

        assert not problems, '\n'.join(problems)
        browser.close()
    print('PASS a match moved to the other court is played there, survives a reload, and is cleared by a redraw or a court change')


if __name__ == '__main__':
    main()
