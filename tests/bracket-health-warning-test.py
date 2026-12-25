"""#215 problem 4: a finished bracket match that cannot be right is shown to staff only.

The 11/21 Final was finished with an empty red side while a semifinal was open, and nothing warned the director. Now:
  1. A staff session sees a banner on the Overview and a marker under the match on the Brackets screen.
  2. A spectator session (the same data) sees neither; a read-only session is also what the TV and overlay are.
  3. A healthy bracket, including one with a bye (a node that has a match nobody plays), shows nothing.
"""
from playwright.sync_api import sync_playwright
from ksm_app import show_bracket_list
from ksm_browser import launch_chromium, load_app
from ksm_source import app_html

HTML = app_html()
NODES = [
    {'id': 'SF1', 'round': 'Semifinal', 'slot': 0, 'court': 'A', 'left': {'seed': 1}, 'right': {'seed': 2}},
    {'id': 'SF2', 'round': 'Semifinal', 'slot': 1, 'court': 'A', 'left': {'seed': 3}, 'right': {'seed': 4}},
    {'id': 'F', 'round': 'Final', 'slot': 0, 'court': 'A', 'left': {'ref': 'SF1'}, 'right': {'ref': 'SF2'}},
]


def match(node, round_, white, red, done, **extra):
    return {'division': 'Sword', 'singleElim': True, 'elimNodeId': node, 'position': round_, 'white': white, 'red': red,
            'done': done, 'wp': [], 'rp': [], **extra}


BROKEN = [match('SF1', 'Semifinal 1', 'A', 'B', False), match('SF2', 'Semifinal 2', 'C', 'D', True, winner='C'),
          match('F', 'Final', 'C', '', True)]
HEALTHY = [match('SF1', 'Semifinal 1', 'A', 'B', True, winner='A'), match('SF2', 'Semifinal 2', 'C', 'D', True, winner='C'),
           match('F', 'Final', 'A', 'C', False)]
# A bye: single elimination makes a match for every node; the bye's is never played (no names) and the Final waits.
BYE = [match('SF1', 'Semifinal 1', '', '', False), match('SF2', 'Semifinal 2', 'C', 'D', True, winner='C'),
       match('F', 'Final', 'A', 'C', False)]


def show(page, matches):
    page.evaluate("""([matches, nodes]) => {
      KSMTest.app.setAllMatches({Sword: matches});
      KSMTest.app.setDraw({singleElimNodes: {Sword: nodes}});
      KSMTest.app.setDivisionLists({divisions: ['Sword'], divisionCourts: {Sword: 'A'}});
      KSMTest.app.setCourtPointers({courtState: {A: {division: 'Sword', index: 0}, B: {division: null, index: 0}}});
      KSMTest.app.renderDirector();
      document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'));
      document.querySelector('#director').classList.remove('hidden');
    }""", [matches, NODES])


def banner(page):
    return page.locator('[data-testid="bracket-health-problem"]').all_inner_texts()


def markers(page):
    page.evaluate("KSMTest.app.navigateTo('results'); KSMTest.app.openResultsBracket('Sword')")
    # #218: the bracket opens as a tree, which marks the match and leads to the list, where the problem is explained.
    marks = page.locator('[data-testid="tree-warning"]').count()
    show_bracket_list(page)
    assert marks == page.locator('[data-testid="bracket-health-marker"]').count(), marks
    page.evaluate("document.querySelector('[data-testid=\"bracket-view-tree\"]').click()")
    if marks:
        page.locator('[data-testid="tree-warning"]').first.click()
    else:
        show_bracket_list(page)
    page.wait_for_selector('.bracket-card')
    out = page.locator('[data-testid="bracket-health-marker"]').all_inner_texts()
    page.evaluate("document.querySelector('[data-testid=\"bracket-view-tree\"]').click(); KSMTest.app.closeResultsBracket()")
    return out


def main():
    with sync_playwright() as p:
        b = launch_chromium(p)
        page = b.new_page(viewport={'width': 1100, 'height': 900})
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        load_app(page, HTML)

        show(page, BROKEN)
        lines = banner(page)
        assert len(lines) == 1 and 'Final is finished but its red side is empty' in lines[0], lines
        assert page.locator('[data-testid="bracket-health-banner"]').get_attribute('role') == 'alert'
        found = markers(page)
        assert len(found) == 1 and 'red side is empty' in found[0], found

        # The spectator view, the TV and the overlay are read-only sessions: same data, no warning.
        page.evaluate("KSMTest.app.setSessionRole('spectator')")
        show(page, BROKEN)
        assert banner(page) == [] and page.locator('[data-testid="bracket-health-banner"]').count() == 0
        assert markers(page) == []
        page.evaluate("KSMTest.app.setSessionRole('staff')")

        for name, matches in (('healthy', HEALTHY), ('bye', BYE)):
            show(page, matches)
            assert banner(page) == [], (name, banner(page))
            assert markers(page) == [], name

        # It goes away when the staff fixes the match.
        show(page, BROKEN)
        assert banner(page)
        show(page, HEALTHY)
        assert banner(page) == []
        assert not errors, errors
        print('PASS: bracket health warning is staff-only and shows only for a broken bracket')
        b.close()


main()
