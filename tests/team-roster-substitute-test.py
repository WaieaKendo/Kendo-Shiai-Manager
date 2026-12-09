"""A roster edit reaches the bouts that have not started (#216, PR 4b).

Before: editing a team member in Registration after the draw changed nothing in the division's bouts (only a regenerate
picked it up). Now the edit also renames the member in that team's upcoming bouts; a bout that is done, has points, or is
held by another device keeps who fought, and a lineup set on purpose (a name that is not the old roster one) is left alone.

Checked through the UI, on a live backend (a 3-team, 3-Person round robin: each team plays two pairings of three bouts):
  1. Edit Team One's chuken: both of its Chuken bouts show the new name; every other bout is unchanged; a toast says so.
  2. Score a point in Team One's first Senpo bout, then edit Team One's senpo: that started bout keeps the old name, the
     other Senpo bout changes; the toast says one bout kept who fought.
  3. Clearing a member leaves the "<team> Chuken" placeholder in the upcoming bouts.
  4. A reload shows the same names (the edit was saved with the bouts).
"""
from playwright.sync_api import sync_playwright
from ksm_browser import launch_chromium
from ksm_server import local_worker
from ksm_app import KsmApp, sel

rr_team = lambda n: {'team': f'T{n}', 'senpo': f'T{n}S', 'chuken': f'T{n}C', 'taisho': f'T{n}T'}


def state(app, expr):
    return app.page.evaluate(f'() => JSON.parse(JSON.stringify({expr}))')


def bouts(app, div):
    return state(app, f'KSMTest.app.state.allMatches["{div}"]')


def names(app, div, team, position):
    """The name `team` fields in each of its bouts at `position`, in bout order."""
    out = []
    for m in bouts(app, div):
        if m.get('position') != position:
            continue
        if m['teamWhite'] == team:
            out.append(m['white'])
        elif m['teamRed'] == team:
            out.append(m['red'])
    return out


def edit_member(app, card, slot, value):
    app.nav('registration'); app.click('reg-tab-team')
    field = app.page.locator(sel('team-card')).nth(card).locator(sel(f'team-member-{slot}'))
    field.fill(value); field.press('Tab')


def main():
    problems = []
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        a = KsmApp.open_device(browser, base, 'Director', problems, tournament_name='Roster Follow')
        a.create_tournament()
        a.configure([{'team': True, 'name': 'Team RR', 'format': '3-Person Team', 'tournament': 'Round Robin', 'court': 'A',
                      'teams': [rr_team(n) for n in (1, 2, 3)]}])
        a.save_now(); a.wait_idle()
        div = a.page.evaluate('KSMTest.teamDivisions()')[0]['id']
        before = bouts(a, div)
        assert names(a, div, 'T1', 'Chuken') == ['T1C', 'T1C'], names(a, div, 'T1', 'Chuken')

        # 1. a new chuken for Team One: both of its Chuken bouts, nothing else
        edit_member(a, 0, 'chuken', 'New Chuken')
        a.wait_for(lambda: names(a, div, 'T1', 'Chuken') == ['New Chuken', 'New Chuken'], message='both chuken bouts follow')
        after = bouts(a, div)
        changed = [i for i, (x, y) in enumerate(zip(before, after)) if x != y]
        assert len(changed) == 2 and all(after[i]['position'] == 'Chuken' for i in changed), changed
        assert names(a, div, 'T1', 'Senpo') == ['T1S', 'T1S'], 'other positions of the team changed'
        assert names(a, div, 'T2', 'Chuken') == ['T2C', 'T2C'], 'another team changed'
        toast = a.page.locator('.ksm-toast, [data-testid="toast"]').last.inner_text() if a.page.locator('.ksm-toast, [data-testid="toast"]').count() else ''
        assert 'Chuken' in toast and '2 bouts' in toast, toast

        # 2. a bout with points keeps who fought; the other Senpo bout follows
        a.open_court('A')
        a.score_point('W', 'M')
        edit_member(a, 0, 'senpo', 'New Senpo')
        a.wait_for(lambda: 'New Senpo' in names(a, div, 'T1', 'Senpo'), message='the unstarted senpo bout follows')
        assert names(a, div, 'T1', 'Senpo') == ['T1S', 'New Senpo'], names(a, div, 'T1', 'Senpo')

        # 3. clearing a member leaves the placeholder
        edit_member(a, 1, 'taisho', '')
        a.wait_for(lambda: all(n == 'T2 Taisho' for n in names(a, div, 'T2', 'Taisho')), message='placeholder')

        # 4. saved: a reload shows the same names
        a.save_now(); a.wait_idle(); a.reload()
        assert names(a, div, 'T1', 'Chuken') == ['New Chuken', 'New Chuken']
        assert names(a, div, 'T1', 'Senpo') == ['T1S', 'New Senpo']

        assert not problems, problems
        browser.close()
    print('PASS a roster edit renames the member in the unstarted bouts and keeps who fought')


if __name__ == '__main__':
    main()
