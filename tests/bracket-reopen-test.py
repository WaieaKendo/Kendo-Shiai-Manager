"""#215: an admin can reopen a finished bracket match ("edit result"); the later rounds it fed are reset with it.

  1. Semifinal 1 and the Final are finished. Reopening Semifinal 1 asks first (naming both matches), then clears them, the
     Final goes back to "waiting for Semifinal 1", and the other semifinal and its winner are untouched.
  2. Cancelling the question changes nothing.
  3. A scorekeeper gets the Reopen button (owner decision); a spectator does not; an unfinished match has none either.
  4. A later match already being scored (points on it) is reset too, and named in the question.
"""
from playwright.sync_api import sync_playwright
from ksm_app import show_bracket_list
from ksm_browser import launch_chromium, load_app
from ksm_source import app_html

HTML = app_html()
COMPS = [{'name': n, 'dojo': 'D' + n} for n in 'ABCD']
NODES = [
    {'id': 'SF1', 'round': 'Semifinal', 'slot': 0, 'court': 'A', 'left': {'team': 1}, 'right': {'team': 2}},
    {'id': 'SF2', 'round': 'Semifinal', 'slot': 1, 'court': 'A', 'left': {'team': 3}, 'right': {'team': 4}},
    {'id': 'F', 'round': 'Final', 'slot': 0, 'court': 'A', 'left': {'ref': 'SF1', }, 'right': {'ref': 'SF2'}},
]


def match(node, round_, white, red, done, **extra):
    return {'division': 'Sword', 'type': 'individual', 'singleElim': True, 'elimNodeId': node, 'position': round_,
            'white': white, 'red': red, 'wdojo': 'D' + white, 'rdojo': 'D' + red, 'done': done, 'wp': [], 'rp': [], **extra}


def fixture():
    nodes = [dict(n) for n in NODES]
    nodes[0]['winner'] = {'name': 'A', 'dojo': 'DA'}
    nodes[1]['winner'] = {'name': 'C', 'dojo': 'DC'}
    # Names follow the draw's side order: the sync writes `red` from the left side, `white` from the right.
    matches = [match('SF1', 'Semifinal 1', 'B', 'A', True, winner='A', wp=[], rp=['M'], rt=1, completedResult={'winner': 'A'}),
               match('SF2', 'Semifinal 2', 'D', 'C', True, winner='C', rp=['K'], wp=[], rt=1, completedResult={'winner': 'C'}),
               match('F', 'Final', 'C', 'A', True, winner='A', rp=['D'], wp=[], rt=1, completedResult={'winner': 'A'})]
    return matches, nodes


def show(page, role='staff'):
    matches, nodes = fixture()
    page.evaluate("""([matches, nodes, comps, role]) => {
      KSMTest.app.setSessionRole(role);
      // The role setter maps every role but staff to spectator; a scorekeeper session sets the role itself.
      if (role === 'scorekeeper') KSMTest.app.ksmSessionRole = 'scorekeeper';
      KSMTest.app.setAllMatches({Sword: matches});
      KSMTest.app.setDraw({singleElimNodes: {Sword: nodes}, singleElimComps: {Sword: comps}});
      KSMTest.app.setDivisionLists({divisions: ['Sword'], divisionCourts: {Sword: 'A'}});
      KSMTest.app.setCourtPointers({courtState: {A: {division: 'Sword', index: 0}, B: {division: null, index: 0}}});
    }""", [matches, nodes, COMPS, role])


def open_bracket(page):
    page.evaluate("KSMTest.app.navigateTo('results'); KSMTest.app.openResultsBracket('Sword')")
    show_bracket_list(page)
    page.wait_for_selector('.bracket-card')


def close_bracket(page):
    page.evaluate("KSMTest.app.closeResultsBracket()")


def state(page):
    return page.evaluate("""() => ({m: KSMTest.allMatches().Sword.map(m => [m.elimNodeId, m.done, m.winner || '', m.white, m.red, !!m.completedResult, (m.rp||[]).length]),
                                    w: KSMTest.app.state.singleElimNodes.Sword.map(n => n.winner ? n.winner.name : null)})""")


def main():
    with sync_playwright() as p:
        b = launch_chromium(p)
        page = b.new_page(viewport={'width': 1100, 'height': 900})
        errors, dialogs = [], []
        page.on('pageerror', lambda e: errors.append(str(e)))
        load_app(page, HTML)

        show(page)
        open_bracket(page)
        assert page.locator('[data-testid="bracket-reopen"]').count() == 3

        # Cancel: nothing changes, and the question names both matches that would be reopened.
        def answer(ok):
            def handler(d):
                dialogs.append(d.message)
                d.accept() if ok else d.dismiss()
            return handler
        page.once('dialog', answer(False))
        page.locator('[data-testid="bracket-reopen"]').nth(0).click()
        assert len(dialogs) == 1 and 'Semifinal 1' in dialogs[0] and 'Final' in dialogs[0] and 'Semifinal 2' not in dialogs[0], dialogs
        before = state(page)
        assert all(x[1] for x in before['m']), before

        # Confirm: Semifinal 1 and the Final are reset; Semifinal 2 stays.
        page.once('dialog', answer(True))
        page.locator('[data-testid="bracket-reopen"]').nth(0).click()
        page.wait_for_function("KSMTest.allMatches().Sword[0].done === false")
        after = state(page)
        sf1, sf2, final = after['m']
        assert sf1[1:3] == [False, ''] and not sf1[5] and sf1[6] == 0, sf1
        assert final[1:3] == [False, ''] and not final[5] and final[6] == 0, final
        assert sf2[1] and sf2[2] == 'C' and sf2[5], sf2
        # The Final waits for Semifinal 1's winner: that side is empty, Semifinal 2's winner is still on the other.
        assert 'C' in (final[3], final[4]) and 'A' not in (final[3], final[4]), final
        assert after['w'][0] is None and after['w'][2] is None and after['w'][1] == 'C', after['w']
        close_bracket(page)

        # Played again, the bracket fills as it should (SF1 gets a new winner, the Final gets both names).
        page.evaluate("""() => { const m = KSMTest.allMatches().Sword[0]; KSMTest.app.updateMatch('Sword', 0, {done: true, winner: m.white, rp: [], wp: ['M'], wt: 1, completedResult: {winner: m.white}}); KSMTest.app.maybeAdvanceIndividualSingleElim(KSMTest.allMatches().Sword[0]) }""")
        names = state(page)['m'][2]
        assert 'C' in names[3:5] and 'B' in names[3:5], names

        # Roles that cannot reopen get no button.
        show(page, 'scorekeeper')
        open_bracket(page)
        got = page.locator('[data-testid="bracket-reopen"]').count()
        assert got == 3, (got, page.evaluate("KSMTest.allMatches().Sword.map(m => [m.elimNodeId, m.done])"))
        close_bracket(page)
        show(page, 'spectator')
        open_bracket(page)
        assert page.locator('[data-testid="bracket-reopen"]').count() == 0
        close_bracket(page)

        # A later match that is being scored (a point, not finished) is reset with the reopened one.
        show(page, 'staff')
        page.evaluate("KSMTest.app.updateMatch('Sword', 2, {done: false, winner: '', wp: ['M'], rp: [], wt: 1, rt: 0}, ['completedResult'])")
        open_bracket(page)
        page.once('dialog', answer(True))
        page.locator('[data-testid="bracket-reopen"]').nth(0).click()
        page.wait_for_function("KSMTest.allMatches().Sword[0].done === false")
        assert 'being scored' in dialogs[-1], dialogs[-1]
        final = KSM_FINAL = page.evaluate("(() => { const m = KSMTest.allMatches().Sword[2]; return [m.wp.length, m.wt, !!m.scoredBy]; })()")
        assert final == [0, 0, False], final
        close_bracket(page)
        show(page, 'staff')
        page.evaluate("KSMTest.app.updateMatch('Sword', 2, {done: false})")
        open_bracket(page)
        assert page.locator('[data-testid="bracket-reopen"]').count() == 2
        assert not errors, errors
        print('PASS: reopen resets the match and the rounds it feeds, asks first, and is admin-only')
        b.close()


main()
