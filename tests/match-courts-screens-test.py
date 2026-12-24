"""A court per match (#13): Live Scores, the TV and the stream overlay show a moved match on its new court only, and
Undo/Redo of a court action recorded before the move leaves it there.

Offline, one device. A single elimination (Elim, 8) and a 3-person team bracket (4 teams), both on Court A; the moves go
through ksmSetMatchCourts() (no UI yet). The TV's view and the overlay's (tests/lib/overlay-parity.mjs) must agree on every
state looked at.
"""
import importlib.util
from pathlib import Path

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp
from ksm_browser import launch_chromium

_spec = importlib.util.spec_from_file_location('overlay_parity', Path(__file__).resolve().parent / 'overlay-match-parity-test.py')
parity = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(parity)

ELIM = 'Elim'


def entrants(n):
    return [{'name': f'Elim {i:02d}', 'dojo': f'Dojo {i:02d}', 'seed': '', 'status': 'Checked'} for i in range(1, n + 1)]


def move(app, division, key, court):
    reason = app.page.evaluate('([d, k, c]) => KSMTest.app.ksmSetMatchCourts(d, [k], c)', [division, key, court])
    assert not reason, f'{key}: {reason}'


def state_of(app):
    return app.payload()['state']


def bouts(app, division, node):
    return [m for m in state_of(app)['allMatches'][division] if node in (m.get('elimNodeId'), m.get('teamNodeId'))]


def show(app, court, division):
    app.show_screen('score')
    app.open_court(court)
    app.switch_division(division)
    app.wait_for(lambda: app.court_screen()['selected'] == division, message=f'Court {court} to show {division}')


def tv(app, court, samples, label):
    sample = app.page.evaluate(parity.TV_JS, court)
    sample['label'] = label
    samples.append(sample)
    return sample['tv']


def names_on(view):
    """Everybody the TV names: the match and what is up next."""
    return ' | '.join([str(view[k]) for k in ('white', 'red')] + view['upcoming']) if view else ''


def play_until(app, done):
    for _ in range(12):
        if done():
            return
        app.score_point('W', 'M')
        app.next_match(settle=True)
    raise AssertionError('the matches did not finish')


def main():
    problems, samples = [], []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        page = browser.new_page(viewport={'width': 1280, 'height': 900})
        page.on('dialog', lambda d: d.dismiss() if d.message.startswith('Create Staff password') else d.accept())
        page.on('pageerror', lambda e: problems.append(str(e)))
        app = KsmApp.local(page)
        app.configure([
            {'name': ELIM, 'format': 'Single Elimination', 'court': 'A', 'entrants': entrants(8)},
            {'team': True, 'format': '3-Person Team', 'tournament': 'Single Elimination', 'teams': 4, 'court': 'A'},
        ])
        team = next(d for d, ms in state_of(app)['allMatches'].items() if ms and ms[0].get('teamNodeId'))

        # An individual bout: off Court A's TV, on Court B's, and in Court B's card of Live Scores.
        show(app, 'A', ELIM)
        moved = bouts(app, ELIM, 'QF2')[0]
        assert moved['white'] in names_on(tv(app, 'A', samples, 'elim before')), samples[-1]['tv']
        move(app, ELIM, 'elim:QF2', 'B')
        assert moved['white'] not in names_on(tv(app, 'A', samples, 'elim moved, Court A')), samples[-1]['tv']
        show(app, 'B', ELIM)
        assert moved['white'] in tv(app, 'B', samples, 'elim moved, Court B')['white'], samples[-1]['tv']
        app.nav('live-scores')
        app.wait_for(lambda: moved['white'] in (app.live_court('B') or {}).get('white', ''), message=f'the moved bout in Court B\'s card: {app.live_court("B")}')
        assert moved['white'] not in app.live_court('A')['white'], app.live_court('A')

        # A point undone, the match moved, the point redone: the match stays on its new court, and Court A is not on it.
        show(app, 'A', ELIM)
        first = bouts(app, ELIM, 'QF1')[0]
        app.score_point('W', 'M')
        app.wait_for(lambda: bouts(app, ELIM, 'QF1')[0]['wp'] == ['M'], message='the point')
        app.undo()
        app.wait_for(lambda: bouts(app, ELIM, 'QF1')[0]['wp'] == [], message='the point undone')
        move(app, ELIM, 'elim:QF1', 'B')
        show(app, 'A', ELIM)
        assert first['white'] not in app.court_screen()['white'], app.court_screen()
        app.redo()
        app.wait_for(lambda: bouts(app, ELIM, 'QF1')[0]['wp'] == ['M'], message='the point redone')
        assert bouts(app, ELIM, 'QF1')[0]['court'] == 'B', bouts(app, ELIM, 'QF1')
        assert first['white'] not in app.court_screen()['white'], app.court_screen()

        # Next Match taken back, the match it went on to moved, Next Match done again: Court A goes on to one of its own.
        third, fourth = bouts(app, ELIM, 'QF3')[0], bouts(app, ELIM, 'QF4')[0]
        assert third['white'] in app.court_screen()['white'], app.court_screen()
        app.score_point('W', 'M')
        app.next_match(settle=True)
        assert fourth['white'] in app.court_screen()['white'], app.court_screen()
        app.undo()
        app.wait_for(lambda: third['white'] in app.court_screen()['white'], message='Next Match taken back')
        move(app, ELIM, 'elim:QF4', 'B')
        app.redo()
        app.wait_for(lambda: bouts(app, ELIM, 'QF3')[0]['done'], message='Next Match done again')
        after = state_of(app)
        at = after['courtState']['A']
        on = after['allMatches'][at['division']][at['index']:][:1]
        assert not on or on[0]['court'] == 'A', f'Court A was put on a match of Court B: {on}'
        assert bouts(app, ELIM, 'QF4')[0]['court'] == 'B' and fourth['white'] not in app.court_screen()['white'], app.court_screen()

        # A team pairing with its bouts, and one whose teams are not known yet (a place in the bracket only).
        show(app, 'A', team)
        teams = bouts(app, team, 'SF2')[0]
        before = tv(app, 'A', samples, 'team before')
        assert teams['teamWhite'] in names_on(before) and len(before['upcoming']) == 2, before
        final = before['upcoming'][-1]
        final_id = state_of(app)['teamBracketNodes'][team][-1]['id']
        move(app, team, f'team:{final_id}', 'B')
        after = tv(app, 'A', samples, 'team final moved, Court A')
        assert final not in after['upcoming'] and teams['teamWhite'] in names_on(after), after
        move(app, team, 'team:SF2', 'B')
        assert teams['teamWhite'] not in names_on(tv(app, 'A', samples, 'team pairing moved, Court A')), samples[-1]['tv']
        show(app, 'B', team)
        b = tv(app, 'B', samples, 'team pairing moved, Court B')
        assert b['white'] == teams['white'] and final in b['upcoming'], b

        # Undo/Redo: Next Match makes the final's bouts on Court A; the final is then moved. Taking that Next Match back and
        # doing it again makes the bouts again, on the moved court.
        move(app, team, f'team:{final_id}', 'A')
        move(app, team, 'team:SF2', 'A')
        show(app, 'A', team)
        play_until(app, lambda: bouts(app, team, final_id))
        assert {m['court'] for m in bouts(app, team, final_id)} == {'A'}
        move(app, team, f'team:{final_id}', 'B')
        assert {m['court'] for m in bouts(app, team, final_id)} == {'B'}
        app.undo()
        app.wait_for(lambda: not bouts(app, team, final_id), message='the final\'s bouts taken back')
        app.redo()
        app.wait_for(lambda: bouts(app, team, final_id), message='the final\'s bouts again')
        assert {m['court'] for m in bouts(app, team, final_id)} == {'B'}, bouts(app, team, final_id)
        assert state_of(app)['matchCourts'][team][f'team:{final_id}'] == 'B'

        result = parity.compare(samples)
        assert result.returncode == 0, result.stdout + result.stderr
        assert not problems, '\n'.join(problems)
        browser.close()
    print(f'PASS a moved match is on its new court in Live Scores, on the TV and in the overlay ({len(samples)} views), also after Undo and Redo')


if __name__ == '__main__':
    main()
