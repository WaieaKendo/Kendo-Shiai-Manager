"""#218: the opened bracket as a tree.

  1. A computer shows the whole tree; every match is there, joined to the match its winner goes to.
  2. Pressing a name follows it: its matches, where it goes next, and "Out in ..." after a loss.
  3. An open bracket keeps up with the matches: winners, the live match, the champion.
  4. A phone shows one round, moved with the arrows and by swiping; other rounds cannot be reached with the keyboard.
  5. The list is one press away and the choice is kept for the next bracket.
  6. Pools keep their tables; a division without a bracket has no choice to make.
"""
import os
from playwright.sync_api import sync_playwright, expect
from golden_screen import PREPARE_JS
from ksm_app import KsmApp, sel
from ksm_browser import launch_chromium, load_app, wait_for_react

SHOTS = os.environ.get('KSM_SHOTS')
DESKTOP, PHONE = {'width': 1280, 'height': 900}, {'width': 390, 'height': 844}


def entrants(n, name='P'):
    return [{'name': f'{name}{i}', 'dojo': f'D{i}', 'seed': '', 'status': 'Checked'} for i in range(1, n + 1)]


DIVISIONS = [
    {'name': 'Open', 'format': 'Single Elimination', 'court': 'A', 'entrants': entrants(10)},
    {'name': 'Big', 'format': 'Single Elimination', 'court': 'split', 'entrants': entrants(27, 'Bartholomew Longname ')},
    {'name': 'Six', 'format': 'Single Elimination', 'court': 'B', 'entrants': entrants(6, 'S')},
    {'name': 'Pools', 'format': 'Round Robin', 'court': 'split', 'entrants': entrants(12, 'Q')},
    {'name': 'Small', 'format': 'Round Robin', 'court': 'B', 'entrants': entrants(4, 'R')},
    {'team': True, 'format': '3-Person Team', 'tournament': 'Single Elimination', 'court': 'Both', 'teams': 5},
]
# Every line's two ends against the two matches it joins, and overlapping matches, in canvas pixels.
GEOMETRY = """() => {
  const canvas = document.querySelector('.tree-canvas'), box = e => { const r = e.getBoundingClientRect(), c = canvas.getBoundingClientRect(); return { l: r.left - c.left, t: r.top - c.top, r: r.right - c.left, b: r.bottom - c.top }; };
  const matches = [...canvas.querySelectorAll('.tree-match:not(.folded)')].map(e => ({ id: e.dataset.match, ...box(e) }));
  const overlaps = [];
  matches.forEach((a, i) => matches.slice(i + 1).forEach(b => { if (a.l < b.r && b.l < a.r && a.t < b.b - 1 && b.t < a.b - 1) overlaps.push(a.id + '/' + b.id); }));
  return { overlaps, count: matches.length, height: canvas.clientHeight, bottom: Math.max(...matches.map(m => m.b)) };
}"""


def main():
    with sync_playwright() as p:
        b = launch_chromium(p)
        page = b.new_page(viewport=DESKTOP)
        page.set_default_timeout(8000)
        page.emulate_media(reduced_motion='reduce')
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('dialog', lambda d: d.accept())
        load_app(page)
        page.evaluate('entries => KSMTest.configure(entries)', DIVISIONS)
        app = KsmApp(page)
        modal = page.locator('#resultsBracketModal')
        tree, matches = modal.locator(sel('bracket-tree')), modal.locator(sel('tree-match'))
        follow, arrows = modal.locator(sel('tree-follow')), modal.locator(sel('tree-arrows'))

        def shot(name):
            if SHOTS:
                page.screenshot(path=f'{SHOTS}/{name}.png')

        def match(label):
            return modal.locator(f'{sel("tree-match")}[data-match="{label}"]')

        def open_bracket(div):
            page.evaluate("div => { KSMTest.show('results'); KSMTest.app.openResultsBracket(div); }", div)
            wait_for_react(page)

        def geometry(count):
            g = page.evaluate(GEOMETRY)
            assert not g['overlaps'], g
            assert g['count'] == count and g['bottom'] <= g['height'], g

        def win(side='R'):
            """The match on Court A, won 2-0 by `side`."""
            app.open_court('A')
            for _ in range(2):
                app.score_point(side, 'M')
            app.next_match()

        # 1. The whole tree.
        open_bracket('Open')
        expect(matches).to_have_count(9)
        geometry(9)
        expect(arrows).to_have_count(0)
        expect(tree.locator('.tree-round')).to_have_text(['Play-in', 'Quarterfinal', 'Semifinal', 'Final'])
        expect(match('Final')).to_contain_text('Winner SF1')
        expect(match('QF2')).to_contain_text('Winner P1')
        expect(tree.locator('.tree-match.live')).to_have_count(1)
        expect(tree.locator('.tree-match.live')).to_contain_text('Now on Court A')
        shot('desktop-start')

        # 2-3. Following a name, while the matches are played with the bracket opened again.
        first = tree.locator('.tree-match.live')
        label = first.get_attribute('data-match')
        red, white = first.locator('button.tree-name').nth(0).inner_text(), first.locator('button.tree-name').nth(1).inner_text()
        first.locator('button.tree-name').nth(0).click()
        expect(follow).to_contain_text(red)
        expect(follow).to_contain_text('Now in Play-in 1 on Court A')
        assert label == 'P1', label
        expect(tree.locator('.tree-match.followed')).to_have_count(1)
        expect(tree.locator('.tree-match.ahead')).to_have_count(3)
        page.evaluate('KSMTest.app.closeResultsBracket()')
        win('R')
        open_bracket('Open')
        expect(match('P1').locator('.tree-side.won')).to_contain_text(red)
        expect(match('QF2')).to_contain_text(red)
        expect(follow).to_contain_text('Quarterfinal 2')
        expect(tree.locator('.tree-match.followed')).to_have_count(2)
        shot('desktop-follow')
        match('P1').get_by_role('button', name=white, exact=True).click()
        expect(follow).to_contain_text(f'{white} Out in Play-in 1')
        follow.get_by_role('button', name='Show everyone').click()
        expect(tree.locator('.tree-match.followed')).to_have_count(0)
        page.evaluate('KSMTest.app.closeResultsBracket()')
        for _ in range(7):
            win('R')
        open_bracket('Open')
        expect(tree.locator(sel('tree-champion'))).to_have_count(0)
        # The bracket stays open (not opened again) while the Final is played.
        assert page.evaluate(PREPARE_JS, 'A'), 'the Final is not ready on Court A'
        page.evaluate("() => { const a = KSMTest.app; a.point('W', 'M'); a.point('W', 'K'); a.nextMatch(); KSMTest.show('results'); }")
        wait_for_react(page)
        winner = match('Final').locator('.tree-side.won button').inner_text()
        expect(tree.locator(sel('tree-champion'))).to_contain_text(winner)
        match('Final').get_by_role('button', name=winner, exact=True).click()
        expect(follow).to_contain_text(f'{winner} Champion')
        geometry(9)
        shot('desktop-done')

        # Byes, a large bracket and teams.
        open_bracket('Six')
        geometry(6)
        expect(match('SF2')).to_contain_text('Bye')
        shot('six')
        open_bracket('Big')
        geometry(26)
        shot('big')
        team = page.evaluate("Object.keys(KSMTest.app.state.teamBracketNodes)[0]")
        open_bracket(team)
        geometry(5)
        shot('team')

        # A No Show leaves an empty place: the opponent goes on without a match, and the tree says so.
        page.evaluate("() => KSMTest.app.applyIndividualNoShow('Six', 'S3')")
        wait_for_react(page)
        open_bracket('Six')
        expect(match('QF3')).to_contain_text('Bye')
        expect(match('QF3')).not_to_contain_text('S3')
        expect(match('QF3')).not_to_contain_text('Court')
        match('QF3').get_by_role('button', name='S6', exact=True).click()
        expect(follow).to_contain_text('S6 Next: Final, Court B')
        shot('no-show')

        # 6. Pools.
        open_bracket('Pools')
        geometry(7)
        expect(modal.locator('.context-box .bracket-round')).to_have_count(3)
        shot('pools')
        open_bracket('Small')
        expect(modal.locator(sel('bracket-view-list'))).to_have_count(0)
        page.evaluate('KSMTest.app.closeResultsBracket()')

        # 4. A phone.
        page.set_viewport_size(PHONE)
        open_bracket('Big')
        here = arrows.locator('b')
        expect(here).to_have_text('Play-in')
        expect(arrows.get_by_role('button', name='Previous round')).to_be_disabled()
        shot('phone-0')
        seen = []
        for i in range(4):
            seen.append(here.inner_text())
            geometry_ = page.evaluate(GEOMETRY)
            assert not geometry_['overlaps'], (seen, geometry_)
            open_rounds = page.evaluate("[...new Set([...document.querySelectorAll('.tree-match:not([inert])')].map(e => e.dataset.match.replace(/-?\\d+$/, '')))]")
            assert len(open_rounds) == 1, open_rounds
            shot(f'phone-{i}')
            arrows.get_by_role('button', name='Next round').click()
        assert seen == ['Play-in', 'Round of 16', 'Quarterfinal', 'Semifinal'], seen
        expect(here).to_have_text('Final')
        expect(arrows.get_by_role('button', name='Next round')).to_be_disabled()
        expect(match('Final')).to_be_in_viewport()
        shot('phone-4')
        box = tree.locator('.tree-view').bounding_box()
        page.mouse.move(box['x'] + 60, box['y'] + 60)
        page.mouse.down()
        page.mouse.move(box['x'] + 260, box['y'] + 64)
        page.mouse.up()
        expect(here).to_have_text('Semifinal')
        # The first press from the keyboard after a swipe counts; an arrow at its end keeps the focus.
        arrows.get_by_role('button', name='Next round').press('Enter')
        expect(here).to_have_text('Final')
        expect(arrows.get_by_role('button', name='Next round')).to_be_focused()
        # A result that comes in leaves the viewer on the round they are reading.
        before = page.evaluate("document.querySelector('#resultsBracketBody').scrollTop")
        page.evaluate("() => { const a = KSMTest.app; a.point('W', 'M'); a.point('W', 'K'); a.nextMatch(); }")
        wait_for_react(page)
        expect(here).to_have_text('Final')
        assert page.evaluate("document.querySelector('#resultsBracketBody').scrollTop") == before
        # Closed and opened again, it starts at the round being played.
        page.evaluate('KSMTest.app.closeResultsBracket()')
        page.evaluate('() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0))))')
        open_bracket('Big')
        expect(here).to_have_text('Play-in')
        over = page.evaluate("[document.documentElement.scrollWidth, document.querySelector('#resultsBracketBody').scrollWidth - document.querySelector('#resultsBracketBody').clientWidth]")
        assert over == [PHONE['width'], 0], over
        open_bracket('Open')
        shot('phone-open')

        # 5. The list, kept for the next bracket; back to the tree.
        modal.locator(sel('bracket-view-list')).click()
        expect(modal.locator('.aligned-match-row')).to_have_count(9)
        expect(tree).to_have_count(0)
        shot('phone-list')
        open_bracket('Six')
        expect(modal.locator('.aligned-match-row')).to_have_count(6)
        modal.locator(sel('bracket-view-tree')).click()
        expect(matches).to_have_count(6)

        assert not errors, errors
        print('PASS: the opened bracket is a tree on computers and one sliding round at a time on phones')
        b.close()


if __name__ == '__main__':
    main()
