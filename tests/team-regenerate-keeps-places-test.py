"""Regenerating a team division keeps every team's place (#216, PR 3 of 5), and a roster edit reaches later rounds.

Before: a team bracket's places and a team round robin's pair ids were rebuilt from registration order, so deleting a
team in the middle moved every later place; and a bracket kept its own copy of the teams from the draw, so a roster edit
made after the draw (a reload gives copies) was missed by the bouts created for later rounds.

Checked through the UI, on a live backend (a reload loads the saved copies):
  1. Team bracket (6 teams): delete Team B in Registration, Regenerate: the preview says Update (chosen) / Draw again;
     Update leaves place 2 empty (a bye) and every other place where it was; Team C still plays Team D.
  2. Add Team G, Regenerate: Team G takes the empty place 2; nobody else moves.
  3. Draw again (after deleting Team C) starts from registration order.
  4. Team round robin (4 teams): delete one, Regenerate: the other pairings keep their ids and bouts; add one: new ids at the end.
  5. Other divisions (the individual one, the other team division) and both courts' positions are unchanged throughout.
  6. A roster edit after the draw and a reload: the final's bout, created after the semifinals, names the new member.
"""
from playwright.sync_api import sync_playwright
from ksm_browser import launch_chromium
from ksm_server import local_worker
from ksm_app import KsmApp, sel

people = lambda p, n: [{'name': f'{p} {i}', 'dojo': f'{p} Dojo', 'seed': '', 'status': 'Checked'} for i in range(1, n + 1)]
rr_team = lambda n: {'team': f'RR {n}', 'senpo': f'R{n}1', 'chuken': f'R{n}2', 'taisho': f'R{n}3'}
TEAMS = ['One', 'Two', 'Three', 'Four']


def state(app, expr):
    return app.page.evaluate(f'() => JSON.parse(JSON.stringify({expr}))')


def places(app, div):
    return [t and t['team'] for t in state(app, f'KSMTest.app.state.teamElimTeams["{div}"]')]


def pairs(app, div):
    return sorted({m['teamPair'] for m in state(app, f'KSMTest.app.state.allMatches["{div}"]')})


def others(app, *divs):
    return state(app, f'Object.fromEntries({list(divs)!r}.map(d => [d, KSMTest.app.state.allMatches[d]]))')


def pointers(app):
    return state(app, 'KSMTest.app.state.courtState')


def remove_team(app, name):
    names = [t['team'] for t in state(app, 'KSMTest.app.state.teams')]
    app.nav('registration')
    app.click('reg-tab-team')
    app.expect_dialog(f'Remove {name}?', accept=True)
    app.page.locator(sel('team-card')).nth(names.index(name)).locator(sel('team-remove')).click()
    app.wait_for(lambda: name not in [t['team'] for t in state(app, 'KSMTest.app.state.teams')], message=f'{name} removed')


def open_update(app, label):
    app.page.evaluate('KSMTest.openRegenerate()')
    app.page.locator(sel('regenerate-option')).filter(has_text=label).locator(sel('regenerate-option-radio')).check()
    app.click('regenerate-continue')
    app.page.wait_for_selector(sel('draw-update'), timeout=5000)
    return app.page.evaluate("""() => [...document.querySelectorAll('[data-testid="draw-update-option"]')].map(o => ({
      label: o.querySelector('b').textContent.trim(), checked: o.querySelector('input').checked,
      changes: [...o.querySelectorAll('[data-testid="draw-update-change"]')].map(c => c.textContent.trim())}))""")


def apply(app, choice=None):
    if choice:
        app.page.locator(sel('draw-update-option'), has_text=choice).locator('input').check()
    app.click('draw-update-confirm')
    app.page.wait_for_function(f"document.querySelector('{sel('regenerate-modal-title')}')?.textContent.trim() === 'Division Regenerated'")
    app.click('regenerate-modal-close')


def main():
    problems = []
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        a = KsmApp.open_device(browser, base, 'Director', problems, tournament_name='Team Places')
        a.create_tournament()
        a.configure([
            {'name': 'Open', 'format': 'Round Robin', 'court': 'A', 'entrants': people('O', 4)},
            {'team': True, 'format': '3-Person Team', 'tournament': 'Single Elimination', 'teams': 6, 'court': 'A'},
            {'team': True, 'name': 'Team RR', 'format': '3-Person Team', 'tournament': 'Round Robin', 'court': 'B', 'teams': [rr_team(n) for n in TEAMS]},
        ])
        a.save_now(); a.wait_idle()
        se, rr = [d['id'] for d in a.page.evaluate('KSMTest.teamDivisions()')]
        assert places(a, se) == [f'Team {c}' for c in 'ABCDEF'], places(a, se)
        open_before, courts = others(a, 'Open'), pointers(a)

        # 1. delete Team B, Regenerate: place 2 stays empty; nobody else moves
        remove_team(a, 'Team B')
        options = open_update(a, 'Team Tournament')
        assert [o['label'] for o in options] == ['Update (recommended)', 'Draw again'] and options[0]['checked'], options
        assert any('Team B' in c and 'bye' in c for c in options[0]['changes']), options[0]
        apply(a)
        assert places(a, se) == ['Team A', None, 'Team C', 'Team D', 'Team E', 'Team F'], places(a, se)
        qf2 = [m for m in state(a, f'KSMTest.app.state.allMatches["{se}"]') if m.get('teamNodeId') == 'QF2']
        assert qf2 and all({m['teamWhite'], m['teamRed']} == {'Team C', 'Team D'} for m in qf2), qf2
        assert not any(m.get('teamNodeId') == 'QF1' for m in state(a, f'KSMTest.app.state.allMatches["{se}"]'))  # Team A has the bye

        # 2. add Team G: it takes the empty place 2
        a.register_team('Team G', {'senpo': 'TG1', 'chuken': 'TG2', 'taisho': 'TG3'})
        assert state(a, 'KSMTest.app.state.teams.slice(-1)[0].teamDivisionId') == se
        options = open_update(a, 'Team Tournament')
        assert any('Team G' in c and 'place 2' in c or 'empty place 2' in c for c in options[0]['changes']), options[0]
        apply(a)
        assert places(a, se) == ['Team A', 'Team G', 'Team C', 'Team D', 'Team E', 'Team F'], places(a, se)

        # 3. Draw again starts from registration order (Team B is gone, Team G is last)
        remove_team(a, 'Team C')
        open_update(a, 'Team Tournament')
        apply(a, 'Draw again')
        assert places(a, se) == ['Team A', 'Team D', 'Team E', 'Team F', 'Team G'], places(a, se)

        # 4. a team round robin keeps its pair ids
        assert pairs(a, rr) == ['0-1', '0-2', '0-3', '1-2', '1-3', '2-3'], pairs(a, rr)
        kept = {m['teamPair']: m for m in state(a, f'KSMTest.app.state.allMatches["{rr}"]')}
        remove_team(a, 'RR Two')
        open_update(a, 'Team RR')
        apply(a)
        assert pairs(a, rr) == ['0-2', '0-3', '2-3'], pairs(a, rr)
        a.register_team('RR Five', {'senpo': 'R51', 'chuken': 'R52', 'taisho': 'R53'})
        a.expect_dialog('Team RR is already drawn', accept=True)
        idx = [t['team'] for t in state(a, 'KSMTest.app.state.teams')].index('RR Five')
        assert a.page.evaluate(f"KSMTest.assignTeamDivision({idx}, '{rr}')") is True
        open_update(a, 'Team RR')
        apply(a)
        assert pairs(a, rr) == ['0-2', '0-3', '0-4', '2-3', '2-4', '3-4'], pairs(a, rr)
        again = {m['teamPair']: m for m in state(a, f'KSMTest.app.state.allMatches["{rr}"]')}
        assert all(again[k] == kept[k] for k in ('0-2', '0-3', '2-3')), 'a kept pairing changed'

        # 5. everything else stayed
        assert others(a, 'Open') == open_before, 'the individual division changed'
        assert pointers(a) == courts, f'a court moved: {courts} -> {pointers(a)}'

        # 6. a roster edit after the draw, then a reload (the loaded draw holds copies): the final names the new member
        b = KsmApp.open_device(browser, base, 'Director 2', problems, tournament_name='Team Roster')
        b.create_tournament()
        b.configure([{'team': True, 'format': '3-Person Team', 'tournament': 'Single Elimination', 'teams': 4, 'court': 'A'}])
        b.save_now(); b.wait_idle(); b.reload()
        div = b.page.evaluate('KSMTest.teamDivisions()')[0]['id']
        b.nav('registration'); b.click('reg-tab-team')
        field = b.page.locator(sel('team-card')).nth(0).locator(sel('team-member-chuken'))
        field.fill('Replacement Chuken'); field.press('Tab')
        b.wait_for(lambda: state(b, 'KSMTest.app.state.teams[0].chuken') == 'Replacement Chuken', message='roster edited')
        # Team A (red, the semifinal's left side) wins its semifinal: score the red side in each bout
        b.open_court('A')
        for _ in range(8):
            matches = state(b, f'KSMTest.app.state.allMatches["{div}"]')
            if any(m.get('teamNodeId') == 'F' for m in matches) and all(m['done'] for m in matches if m.get('teamNodeId') != 'F'):
                break
            b.score_point('R', 'M'); b.score_point('R', 'M'); b.next_match(settle=True)
        final = [m for m in state(b, f'KSMTest.app.state.allMatches["{div}"]') if m.get('teamNodeId') == 'F']
        assert final, 'the final was not created'
        names = {n for m in final for n in (m['white'], m['red'])}
        assert 'Replacement Chuken' in names and 'TA2' not in names, names

        assert not problems, problems
        browser.close()
    print('PASS a team regenerate keeps every place and pair id; a roster edit reaches the later rounds')


if __name__ == '__main__':
    main()
