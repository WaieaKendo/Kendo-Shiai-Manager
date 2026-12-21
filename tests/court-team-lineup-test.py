"""The court Lineup action (#216 PR A): before a team match starts, its scorekeeper changes that pairing's lineup.

On a live backend, a 3-Person team round robin (three teams, each plays two pairings of three bouts) on Court A:
  1. The scorekeeper sees a Lineup button on the first pairing; a spectator on the Court A link and the Court A TV do not.
  2. A swap (Senpo <-> Taisho of the white team) changes only that pairing's bouts; the team's other pairing keeps the
     roster. Undo restores the lineup, Redo brings it back.
  3. A name on another team's roster in the division warns but does not block.
  4. A later roster edit in Registration leaves the pairing's lineup alone (the other pairing follows the roster).
  5. An empty position shows "no one named", and the court offers "Award fusen to <opponent>" in one tap (the bout is
     won F F by the opponent). Once a bout of the pairing has started, the Lineup button is gone.
  6. Results read who fought: the finished bouts keep the lineup's names.

    .venv/bin/python tests/court-team-lineup-test.py
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel, app_path
from ksm_browser import launch_chromium
from ksm_server import local_worker

rr_team = lambda n: {'team': f'T{n}', 'senpo': f'T{n}S', 'chuken': f'T{n}C', 'taisho': f'T{n}T'}


def bouts(app, div):
    return app.page.evaluate('d => JSON.parse(JSON.stringify(KSMTest.app.state.allMatches[d]))', div)


def pair_of(app, div, white, red):
    return next(m['teamPair'] for m in bouts(app, div) if m.get('teamWhite') == white and m.get('teamRed') == red)


def names(app, div, pair, side='white'):
    """position -> name of `side` in the pairing's bouts."""
    return {m['position']: m[side] for m in bouts(app, div) if m.get('teamPair') == pair and m.get('type') == 'teamPosition'}


def visible(app, testid):
    loc = app.page.locator(sel(testid))
    return any(loc.nth(i).is_visible() for i in range(loc.count()))


def edit_member(app, card, slot, value):
    app.nav('registration'); app.click('reg-tab-team')
    field = app.page.locator(sel('team-card')).nth(card).locator(sel(f'team-member-{slot}'))
    field.fill(value); field.press('Tab')


def open_lineup(app):
    app.click('court-lineup')
    app.page.wait_for_selector(sel('lineup-dialog'), state='visible')


def main():
    problems = []
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        a = KsmApp.open_device(browser, base, 'Director', problems, tournament_name='Court Lineup')
        tid = a.create_tournament()
        a.configure([{'team': True, 'name': 'Team RR', 'format': '3-Person Team', 'tournament': 'Round Robin', 'court': 'A',
                      'teams': [rr_team(n) for n in (1, 2, 3)]}])
        a.save_now(); a.wait_idle()
        div = a.page.evaluate('KSMTest.teamDivisions()')[0]['id']
        first = bouts(a, div)[0]
        white, red = first['teamWhite'], first['teamRed']
        pair = first['teamPair']
        other_pair = next(m['teamPair'] for m in bouts(a, div) if m['teamPair'] != pair and white in (m['teamWhite'], m['teamRed']))
        other_side = 'white' if next(m for m in bouts(a, div) if m['teamPair'] == other_pair)['teamWhite'] == white else 'red'
        roster = names(a, div, pair)
        assert roster == {'Senpo': f'{white}S', 'Chuken': f'{white}C', 'Taisho': f'{white}T'}, roster

        # 1. the scorekeeper sees Lineup; a spectator and the TV do not
        a.open_court('A')
        a.page.wait_for_selector(sel('court-lineup'), state='visible', timeout=10000)
        spectator = KsmApp.open_device(browser, base, 'Spectator', problems, app_path(tid, 'court', 'A'))
        spectator.wait_generated()
        tv = KsmApp.open_device(browser, base, 'TV A', problems, app_path(tid, 'tv', 'A'))
        tv.wait_generated()
        spectator.page.wait_for_timeout(500)
        assert not visible(spectator, 'court-lineup'), 'a spectator sees the Lineup button'
        assert not visible(tv, 'court-lineup'), 'the TV shows the Lineup button'

        # 2. a swap changes only this pairing; Undo restores it, Redo brings it back
        open_lineup(a)
        a.page.fill(sel('lineup-input-W-senpo'), f'{white}T')
        a.page.fill(sel('lineup-input-W-taisho'), f'{white}S')
        a.click('lineup-save')
        a.page.wait_for_selector(sel('lineup-dialog'), state='hidden')
        swapped = {'Senpo': f'{white}T', 'Chuken': f'{white}C', 'Taisho': f'{white}S'}
        a.wait_for(lambda: names(a, div, pair) == swapped, message='the swap reaches the pairing')
        assert names(a, div, pair, 'red') == {'Senpo': f'{red}S', 'Chuken': f'{red}C', 'Taisho': f'{red}T'}, 'the other team changed'
        assert names(a, div, other_pair, other_side) == roster, 'the team\'s other pairing changed'
        assert a.court_screen()['white'] == f'{white}T', a.court_screen()
        a.click('undo')
        a.wait_for(lambda: names(a, div, pair) == roster, message='Undo restores the lineup')
        a.click('redo')
        a.wait_for(lambda: names(a, div, pair) == swapped, message='Redo brings the lineup back')

        # 3. a name on another team's roster warns but does not block
        open_lineup(a)
        a.page.fill(sel('lineup-input-W-chuken'), f'{red}C')
        warning = a.page.wait_for_selector(sel('lineup-warning-W-chuken'), state='visible', timeout=5000)
        assert red in warning.inner_text(), warning.inner_text()
        assert a.page.is_enabled(sel('lineup-save')), 'the warning blocks saving'
        a.click('lineup-cancel')
        a.page.wait_for_selector(sel('lineup-dialog'), state='hidden')
        assert names(a, div, pair) == swapped, 'Cancel changed the lineup'

        # 3b. a save refused because the match started while the dialog was open keeps the dialog and the edits
        open_lineup(a)
        a.page.fill(sel('lineup-input-W-chuken'), 'Late Change')
        a.page.evaluate(f"document.querySelector('[data-testid=\"point-white-M\"]').click()")
        a.wait_for(lambda: next(m for m in bouts(a, div) if m['teamPair'] == pair and m['position'] == 'Senpo').get('wp') == ['M'],
                   message='the point is scored behind the dialog')
        a.click('lineup-save')
        a.page.wait_for_timeout(300)
        assert visible(a, 'lineup-dialog'), 'a refused save closed the dialog'
        assert a.page.input_value(sel('lineup-input-W-chuken')) == 'Late Change', 'a refused save lost the edits'
        assert names(a, div, pair) == swapped, 'a lineup was applied after the match started'
        a.click('lineup-cancel')
        a.page.wait_for_selector(sel('lineup-dialog'), state='hidden')
        a.click('undo')
        a.wait_for(lambda: not next(m for m in bouts(a, div) if m['teamPair'] == pair and m['position'] == 'Senpo').get('wp'),
                   message='Undo takes the point back')

        # 4. a later roster edit leaves the pairing's lineup alone
        a.save_now(); a.wait_idle()
        card = [t['team'] for t in a.page.evaluate('KSMTest.app.state.teams')].index(white)
        edit_member(a, card, 'taisho', 'Roster Taisho')
        a.wait_for(lambda: names(a, div, other_pair, other_side)['Taisho'] == 'Roster Taisho', message='the other pairing follows the roster')
        assert names(a, div, pair) == swapped, f'the roster edit overwrote the lineup: {names(a, div, pair)}'

        # 5. an empty position: no one named, and fusen to the opponent in one tap
        a.open_court('A')
        open_lineup(a)
        a.page.fill(sel('lineup-input-W-senpo'), '')
        assert 'no one named' in a.page.inner_text(sel('lineup-dialog')).lower()
        a.click('lineup-save')
        a.page.wait_for_selector(sel('lineup-dialog'), state='hidden')
        a.wait_for(lambda: names(a, div, pair)['Senpo'] == f'{white} Senpo', message='the placeholder in the Senpo bout')
        award = a.page.wait_for_selector(sel('lineup-fusen'), state='visible', timeout=5000)
        assert f'Award fusen to {red}' in award.inner_text(), award.inner_text()
        a.click('lineup-fusen')
        a.wait_for(lambda: next(m for m in bouts(a, div) if m['teamPair'] == pair and m['position'] == 'Senpo').get('rp') == ['F', 'F'],
                   message='the opponent wins the bout by fusen')
        a.page.wait_for_selector(sel('court-lineup'), state='hidden', timeout=5000)

        # 6. results read who fought
        a.next_match(settle=True)
        a.score_point('W', 'M'); a.score_point('W', 'K'); a.next_match(settle=True)
        a.score_point('R', 'M'); a.score_point('R', 'K'); a.next_match(settle=True)
        done = {m['position']: m for m in bouts(a, div) if m['teamPair'] == pair}
        assert all(m.get('done') for m in done.values()), 'the pairing did not finish'
        assert (done['Senpo']['white'], done['Chuken']['white'], done['Taisho']['white']) == (f'{white} Senpo', f'{white}C', f'{white}S'), done
        a.save_now(); a.wait_idle(); a.reload()
        assert names(a, div, pair) == {'Senpo': f'{white} Senpo', 'Chuken': f'{white}C', 'Taisho': f'{white}S'}, 'the lineup was not saved'

        assert not problems, problems
        browser.close()
    print('PASS the court Lineup action changes one pairing, survives roster edits, offers fusen and undoes')


if __name__ == '__main__':
    main()
