"""Regenerate with the pools kept gives every pool its place in the championship (#317).

Before: the championship was chosen by the number of people. 13 people make four pools; with one removed and "Keep the
pools", the bracket was the one for 12 people, made for three pools, and the winner of pool D never got into it. One
added to 12 was the other way round: a place waited for a pool D that is not there, so the bracket could not finish.

  1. 13 people, one removed, pools kept: played on the court to the Final; pool D's winner is in the first round.
  2. 12 people, one added, pools kept: no place asks for a pool D.

Offline, through the UI (the tournament set up with the test API).
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel
from ksm_browser import launch_chromium


def people(prefix, n):
    return [{'name': f'{prefix}{i:02}', 'dojo': f'{prefix}-dojo{i}', 'seed': '', 'status': 'Checked'} for i in range(1, n + 1)]


def keep_pools(app, division):
    page = app.page
    app.nav('registration')
    app.click('regenerate-division-button')
    page.wait_for_selector(f'{sel("regenerate-modal")}:not(.hidden)')
    page.locator(sel('regenerate-option'), has=page.locator(sel('regenerate-option-name'), has_text=division)) \
        .locator(sel('regenerate-option-radio')).check()
    app.click('regenerate-continue')
    first = page.locator(sel('draw-update-option')).first
    assert first.locator('b').inner_text().startswith('Keep the pools') and first.locator('input').is_checked()
    app.click('draw-update-confirm')
    page.wait_for_function(f"document.querySelector('{sel('regenerate-modal-title')}')?.textContent.trim() === 'Division Regenerated'")
    app.click('regenerate-modal-close')


def remove_person(app, name):
    page = app.page
    app.nav('registration')
    app.click('reg-tab-individual')
    rows = page.locator(sel('reg-row'))
    for i in range(rows.count()):
        if rows.nth(i).locator(sel('reg-name')).input_value() == name:
            rows.nth(i).locator(sel('reg-remove')).click()
            return
    raise AssertionError(f'no row for {name}')


def championship(app, division):
    return [m for m in app.all_matches()[division] if m.get('championship')]


def seed_pools(app, division):
    return {s[0] for m in championship(app, division) for s in (m.get('seedRed'), m.get('seedWhite')) if s}


def main():
    problems = []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        app = KsmApp.local(browser.new_page(viewport={'width': 1280, 'height': 900}), 'Director', problems=problems)
        app.answers['Create Staff password'] = ''
        app.expected['Remove '] = True
        app.configure([
            {'name': 'Open', 'format': 'Round Robin', 'court': 'A', 'entrants': people('O', 13)},
            {'name': 'Kids', 'format': 'Round Robin', 'court': 'B', 'entrants': people('K', 12)},
        ])

        # 1. One removed from the pool of four.
        pools = app.pools('Open')
        assert sorted(map(len, pools.values())) == [3, 3, 3, 4], pools
        remove_person(app, next(v[0] for v in pools.values() if len(v) == 4))
        keep_pools(app, 'Open')
        pools = app.pools('Open')
        assert [len(v) for v in pools.values()] == [3, 3, 3, 3], pools
        assert seed_pools(app, 'Open') == set('ABCD'), championship(app, 'Open')

        # The lower name wins every bout, so no pool is tied.
        app.open_court('A')
        for _ in range(40):
            now = app.current_match()
            if not now or now['division'] != 'Open':
                break
            side = 'W' if now['white'] < now['red'] else 'R'
            app.score_point(side, 'M')
            app.score_point(side, 'K')
            app.next_match(settle=True)
        bouts = championship(app, 'Open')
        assert len(bouts) == 7 and all(m['done'] and m['white'] and m['red'] for m in bouts), bouts
        first = {n for m in bouts if m['position'] == 'Quarterfinal' for n in (m['white'], m['red'])}
        assert {min(v) for v in pools.values()} <= first, (pools, first)

        # 2. One added to three full pools.
        app.register('Late', 'Late-dojo', 'Kids')
        keep_pools(app, 'Kids')
        assert sorted(map(len, app.pools('Kids').values())) == [4, 4, 5]
        assert seed_pools(app, 'Kids') == set('ABC'), championship(app, 'Kids')

        browser.close()
    assert not problems, problems
    print('PASS kept pools championship')


if __name__ == '__main__':
    main()
