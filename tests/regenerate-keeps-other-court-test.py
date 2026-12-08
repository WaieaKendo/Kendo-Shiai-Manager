"""Regenerating one division leaves the other court, and every other court position, alone (#213).

Regenerate Single Division redraws only that division, but it used to call initCourtStates(), which put BOTH courts
back on the first division with a match to play: a court that had been moved on to a later division (a scorekeeper
picks the next division when one ends) jumped back in the middle of the day, on the other court's account.

Offline, through the UI. Court A has Open (untouched) and Open 2 (started: the scorekeeper moved to it and scored a bout); court B has Kids
(not started) and Seniors (started, the same way). Regenerating Kids, a division of court B that is ready, must leave
court B on Seniors at the match it is on, and court A on Open; regenerating Open must leave court B where it is; a court that is on the regenerated division starts its new draw.
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel
from ksm_browser import launch_chromium


def people(prefix, n):
    return [{'name': f'{prefix} Player {i}', 'dojo': f'Dojo {i % 3}', 'seed': '', 'status': 'Checked'} for i in range(1, n + 1)]


def pointers(app):
    return app.page.evaluate("() => { const c = KSMTest.app.state.courtState; return {A: [c.A.division, c.A.index], B: [c.B.division, c.B.index]}; }")


def regenerate(app, division):
    page = app.page
    app.nav('registration')
    app.click('reg-tab-pools')
    page.select_option(sel('pool-division-select'), label=division)
    app.click('pools-regenerate')
    page.wait_for_selector(f'{sel("regenerate-modal")}:not(.hidden)', timeout=5000)
    app.click('regenerate-continue')
    app.click('regenerate-confirm')
    page.wait_for_function(f"document.querySelector('{sel('regenerate-modal-title')}')?.textContent.trim() === 'Division Regenerated'")
    app.click('regenerate-modal-close')


def main():
    problems = []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        page = browser.new_page(viewport={'width': 1280, 'height': 900})
        app = KsmApp.local(page, 'Director', problems=problems)
        app.answers['Create Staff password'] = ''
        app.configure([
            {'name': 'Open', 'format': 'Round Robin', 'court': 'A', 'entrants': people('O', 4)},
            {'name': 'Kids', 'format': 'Round Robin', 'court': 'B', 'entrants': people('K', 3)},
            {'name': 'Seniors', 'format': 'Round Robin', 'court': 'B', 'entrants': people('S', 3)},
            {'name': 'Open 2', 'format': 'Round Robin', 'court': 'A', 'entrants': people('P', 3)},
        ])
        # a court that is on the regenerated division starts the new draw (and the other court stays on its own)
        assert pointers(app) == {'A': ['Open', 0], 'B': ['Kids', 0]}, pointers(app)
        regenerate(app, 'Kids')
        assert pointers(app) == {'A': ['Open', 0], 'B': ['Kids', 0]}, f'regenerating the division court B was on: {pointers(app)}'

        # Court B moves on to Seniors and scores a bout there; court A is on Open
        app.open_court('B')
        app.switch_division('Seniors')
        app.score_point('W', 'M')
        app.score_point('W', 'M')
        app.next_match(settle=True)
        # court A also moves on, to its later division, leaving Open (ready) behind
        app.open_court('A')
        app.switch_division('Open 2')
        app.score_point('W', 'M')
        app.score_point('W', 'M')
        app.next_match(settle=True)
        before = pointers(app)
        assert before['A'][0] == 'Open 2', f'court A is not on Open 2: {before}'
        assert before['B'][0] == 'Seniors' and before['B'][1] >= 1, f'court B is not mid-Seniors: {before}'

        regenerate(app, 'Kids')  # a ready division of court B
        after = pointers(app)
        assert after == before, f'regenerating Kids moved a court: before {before}, after {after}'

        regenerate(app, 'Open')  # the other court's division
        after = pointers(app)
        assert after['B'] == before['B'], f"regenerating Open moved court B: {before['B']} -> {after['B']}"
        assert after['A'] == before['A'], f"regenerating Open moved court A: {before['A']} -> {after['A']}"

        assert not problems, problems
        browser.close()
    print('PASS regenerating one division leaves the other court and its position alone')


if __name__ == '__main__':
    main()
