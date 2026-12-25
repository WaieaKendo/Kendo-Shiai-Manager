"""#217: the opened bracket dialog says which court.

  1. The header shows the same court tag as the division's card.
  2. A division split between the courts labels each match row and pool box; byes get no label.
  3. A division on one court has no row labels.
  4. The Pools tab's bracket preview is labelled too; the court screen is not.
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel, show_bracket_list
from ksm_browser import launch_chromium, load_app, wait_for_react

A, B = 'court a', 'court b'
ROWS = '.aligned-match-row, .bracket-match'


def entrants(n):
    return [{'name': f'P{i}', 'dojo': f'D{i}', 'seed': '', 'status': 'Checked'} for i in range(1, n + 1)]


def team(i):
    return {'team': f'R{i}', 'senpo': f'S{i}', 'chuken': f'C{i}', 'taisho': f'T{i}'}


DIVISIONS = [
    # Six entrants: a bye in the semifinals.
    {'name': 'Split', 'format': 'Single Elimination', 'court': 'split', 'entrants': entrants(6)},
    {'name': 'Solo', 'format': 'Single Elimination', 'court': 'A', 'entrants': entrants(4)},
    # Pool A on Court A, pools B and C on Court B.
    {'name': 'Pools', 'format': 'Round Robin', 'court': 'split', 'entrants': entrants(12)},
    {'team': True, 'format': '3-Person Team', 'tournament': 'Single Elimination', 'court': 'Both', 'teams': 4},
    {'team': True, 'name': 'Team League', 'format': '3-Person Team', 'tournament': 'Round Robin', 'court': 'split',
     'teams': [team(i) for i in range(4)]},
]


def labels(rows):
    """Each match row's court label as shown ('' for none), lower case (CSS may capitalise it)."""
    return [' '.join(rows.nth(i).locator('.ksm-match-court').all_inner_texts()).strip().lower() for i in range(rows.count())]


def open_bracket(page, title):
    card = page.locator(sel('result-card')).filter(has=page.get_by_role('heading', name=title, exact=True))
    tag = card.locator(sel('result-card-court')).inner_text()
    card.locator('.view-bracket-link').click()
    page.wait_for_selector('#resultsBracketModal:not(.hidden)')
    wait_for_react(page)
    show_bracket_list(page)
    return tag


def mid_pool_court_change(b, errors, check):
    """A split division moved to Court B after Pool A's first bout: the pool is named by the bouts still to come."""
    page = b.new_page(viewport={'width': 1200, 'height': 900})
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', lambda d: d.accept())
    load_app(page)
    page.evaluate('entries => KSMTest.configure(entries)', [DIVISIONS[2]])
    app = KsmApp(page)
    app.open_court('A')
    for _ in range(2):
        wait_for_react(page)
        app.score_point('W', 'M')
    wait_for_react(page)
    app.next_match()
    app.nav('setup')
    app.setup_division_row('Pools').locator(sel('setup-division-court')).select_option(value='B')
    page.evaluate("KSMTest.app.navigateTo('results')")
    wait_for_react(page)
    open_bracket(page, 'Pools')
    boxes = page.locator('#resultsBracketModal .context-box').first.locator('.bracket-round')
    check('pool boxes after a mid-pool court change', [t.lower() for t in boxes.all_inner_texts()],
          ['pool a · court b', 'pool b · court b', 'pool c · court b'])
    page.close()


def main():
    failures = []

    def check(what, got, want):
        if got != want:
            failures.append(f'{what}: expected {want}, got {got}')

    with sync_playwright() as p:
        b = launch_chromium(p)
        page = b.new_page(viewport={'width': 1200, 'height': 900})
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        load_app(page)
        page.evaluate('entries => KSMTest.configure(entries)', DIVISIONS)
        page.evaluate("KSMTest.app.navigateTo('results')")
        wait_for_react(page)
        modal = page.locator('#resultsBracketModal')
        rows = modal.locator(ROWS)

        # Split: QF1, QF2, QF3, SF1, SF2 (the bye), Final. Pools: four quarterfinals, two semifinals, Final.
        for title, want in (
            ('Split', [A, A, B, A, '', A]),
            ('Solo', ['', '', '']),
            ('Pools', [A, A, B, B, A, B, A]),
            ('Team Tournament', [A, B, A]),
            ('Team League', [B, A, B, B, A, B]),  # pairs 0-1, 0-2, 0-3, 1-2, 1-3, 2-3
        ):
            tag = open_bracket(page, title)
            header = modal.locator('#resultsBracketTitle .ksm-bracket-court')
            check(f'{title} header', [t.lower() for t in header.all_inner_texts()], [tag.lower()])
            assert rows.count() == len(want), (title, rows.count())
            check(f'{title} rows', labels(rows), want)
            if title == 'Pools':
                boxes = modal.locator('.context-box').first.locator('.bracket-round')
                check('pool boxes', [t.lower() for t in boxes.all_inner_texts()],
                      ['pool a · court a', 'pool b · court b', 'pool c · court b'])
            page.evaluate('KSMTest.app.closeResultsBracket()')

        # The Pools tab's Championship Preview.
        page.evaluate("KSMTest.app.navigateTo('registration')")
        page.click(sel('reg-tab-pools'))
        page.select_option(sel('pool-division-select'), label='Pools')
        wait_for_react(page)
        preview = page.locator('#poolOutput').locator(ROWS)
        preview.first.wait_for()
        check('Pools tab preview', labels(preview), [A, A, B, B, A, B, A])

        # The court screen's bracket stays as it was.
        page.click(sel('nav-courts'))
        page.click(sel('nav-court-a'))
        context = page.locator(sel('court-context'))
        context.locator(ROWS).first.wait_for()
        check('court screen labels', context.locator('.ksm-match-court').count(), 0)

        mid_pool_court_change(b, errors, check)

        assert not errors, errors
        assert not failures, '\n' + '\n'.join(failures)
        print('PASS: the opened bracket shows the court in its header, split match rows and pool boxes')
        b.close()


main()
