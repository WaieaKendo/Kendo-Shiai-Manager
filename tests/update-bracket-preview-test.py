"""Regenerating an individual single-elimination bracket after people were added or removed shows the changes first (#213, PR 2).

Before: Regenerate drew the bracket again, so one late entrant could move places, seeds and quarters. Now, when the
division's people differ from its draw, the dialog is "Update <division>?" (as for pools, #268): plain sentences from
planBracketUpdate(), the safe choice selected, "Draw again" last with a warning, and nothing changes until Update.
Checked through the UI:

  1. 6 -> 7: the late entrant takes the open bye; nobody else moves; the other division and the other court's position
     are untouched.
  2. 5 -> 6: the bracket grows, everyone keeps their place, the preview names who now plays instead of a bye and a match
     that stays on another court than the new bracket has it.
  3. A removed seed: their place becomes empty (a bye), the others keep their places; then an added person takes it.
  4. Draw again is the old Regenerate (with a warning shown); Cancel changes nothing.
  5. People changed between the preview and Update: nothing is applied, the director is told to look again.
  6. Results / Brackets show the new draw.

Offline, through the UI (the tournament set up with the test API).
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel
from ksm_browser import launch_chromium


def people(prefix, n, seeds=0):
    return [{'name': f'{prefix}{i}', 'dojo': f'{prefix}-dojo{i % 3}', 'seed': str(i) if i <= seeds else '', 'status': 'Checked'}
            for i in range(1, n + 1)]


def open_dialog(app, division):
    page = app.page
    app.nav('registration')
    app.click('regenerate-division-button')
    page.wait_for_selector(f'{sel("regenerate-modal")}:not(.hidden)')
    page.locator(sel('regenerate-option'), has=page.locator(sel('regenerate-option-name'), has_text=division)) \
        .locator(sel('regenerate-option-radio')).check()
    app.click('regenerate-continue')


def preview(app):
    return app.page.evaluate("""() => ({
      title: document.querySelector('[data-testid="regenerate-modal-title"]').textContent.trim(),
      options: [...document.querySelectorAll('[data-testid="draw-update-option"]')].map(o => ({
        label: o.querySelector('b').textContent.trim(),
        checked: o.querySelector('input').checked,
        changes: [...o.querySelectorAll('[data-testid="draw-update-change"]')].map(c => c.textContent.trim()),
        warning: o.querySelector('[data-testid="draw-update-warning"]')?.textContent.trim() || '',
      }))})""")


def update(app):
    app.click('draw-update-confirm')
    app.page.wait_for_function(f"document.querySelector('{sel('regenerate-modal-title')}')?.textContent.trim() === 'Division Regenerated'")
    app.click('regenerate-modal-close')


def cancel(app):
    app.page.keyboard.press('Escape')


def places(app, div):
    return app.page.evaluate("d => (KSMTest.app.state.singleElimComps[d] || []).map(c => c && c.name)", div)


def bouts(app, div):
    return app.page.evaluate("""d => KSMTest.app.state.allMatches[d].map(m => [m.elimNodeId, m.court, m.white, m.red])""", div)


def court_state(app):
    return app.page.evaluate("() => JSON.stringify(KSMTest.app.state.courtState)")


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


def main():
    problems = []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        page = browser.new_page(viewport={'width': 1280, 'height': 900})
        app = KsmApp.local(page, 'Director', problems=problems)
        app.answers['Create Staff password'] = ''
        app.expected['Remove '] = True
        app.expected['People changed'] = True
        app.configure([
            {'name': 'Open', 'format': 'Single Elimination', 'court': 'split', 'entrants': people('O', 6, 2)},
            {'name': 'Five', 'format': 'Single Elimination', 'court': 'split', 'entrants': people('F', 5)},
            {'name': 'Kids', 'format': 'Round Robin', 'court': 'B', 'entrants': people('K', 3)},
        ])
        kids = app.pools('Kids')
        start = places(app, 'Open')
        assert len(start) == 6 and None not in start, start

        # Nothing changed: the plain confirm.
        open_dialog(app, 'Open')
        assert page.inner_text(sel('regenerate-modal-title')) == 'Regenerate Open?'
        cancel(app)

        # 1. 6 -> 7: the new person takes the open bye.
        app.register('Late', 'Late-dojo', 'Open')
        before_courts = court_state(app)
        open_dialog(app, 'Open')
        view = preview(app)
        assert view['title'] == 'Update Open?', view
        assert view['options'][0]['label'].startswith('Keep the bracket') and view['options'][-1]['label'] == 'Draw again', view
        assert view['options'][0]['checked'] and not any(o['checked'] for o in view['options'][1:]), view
        assert any('Late is placed in place 7' in c for c in view['options'][0]['changes']), view['options'][0]
        assert view['options'][-1]['warning'], 'Draw again warns that places can change'
        cancel(app)
        assert places(app, 'Open') == start, 'closing the preview changed the draw'
        open_dialog(app, 'Open')
        update(app)
        assert places(app, 'Open') == start + ['Late'], places(app, 'Open')
        assert app.pools('Kids') == kids, 'the other division changed'
        assert court_state(app) == before_courts, 'the other court moved'

        # 2. 7 -> 8 fills the last bye, 8 -> 9 grows. Remove two to get to 5 first via a fresh bracket below.
        app.register('Late2', 'Late-dojo', 'Open')
        open_dialog(app, 'Open'); update(app)
        assert places(app, 'Open') == start + ['Late', 'Late2']
        app.register('Late3', 'Late-dojo', 'Open')
        open_dialog(app, 'Open')
        view = preview(app)
        assert any('The bracket grows from 8 to 9 places' in c for c in view['options'][0]['changes']), view['options'][0]
        update(app)
        assert places(app, 'Open') == start + ['Late', 'Late2', 'Late3']
        assert len(bouts(app, 'Open')) == 8, 'a 9-place bracket has 8 matches'

        # 3. A removed person: their place is empty and nobody else moves; then someone new takes it.
        victim = places(app, 'Open')[1]
        remove_person(app, victim)
        open_dialog(app, 'Open')
        view = preview(app)
        assert any(f'{victim} is taken out' in c and 'place 2 is left empty' in c for c in view['options'][0]['changes']), view
        update(app)
        now = places(app, 'Open')
        assert now[1] is None and [x for i, x in enumerate(now) if i != 1] == [x for i, x in enumerate(start + ['Late', 'Late2', 'Late3']) if i != 1], now
        app.register('Fill', 'Fill-dojo', 'Open')
        open_dialog(app, 'Open')
        view = preview(app)
        assert any('Fill is placed in place 2' in c for c in view['options'][0]['changes']), view
        update(app)
        assert places(app, 'Open')[1] == 'Fill'

        # 5. A preview made before someone else changed the roster is not applied.
        app.register('Pending', 'P-dojo', 'Open')
        open_dialog(app, 'Open')
        page.evaluate("() => KSMTest.app.setPeople({competitors: KSMTest.app.state.competitors.concat([{name: 'Sneaky', dojo: 'S', division: 'Open', status: 'Checked', seed: ''}])})")
        mid = places(app, 'Open')
        app.click('draw-update-confirm')
        assert places(app, 'Open') == mid, 'a stale preview was applied'
        page.evaluate("() => KSMTest.app.setPeople({competitors: KSMTest.app.state.competitors.filter(c => c.name !== 'Sneaky')})")

        # 4. Draw again: drawn from scratch, with every person in it.
        open_dialog(app, 'Open')
        page.locator(sel('draw-update-option'), has_text='Draw again').locator('input').check()
        update(app)
        redrawn = places(app, 'Open')
        assert sorted(x for x in redrawn if x) == sorted(['Fill', 'Pending'] + [x for x in mid if x and x != 'Fill']), redrawn
        assert app.pools('Kids') == kids

        # 2b. 5 -> 6 grows: the bye holder now plays the new person, and a match that would change court stays where it is.
        open_bouts = bouts(app, 'Open')
        five = places(app, 'Five')
        five_before = {m[0]: m[1] for m in bouts(app, 'Five')}
        app.register('Newf', 'N-dojo', 'Five')
        open_dialog(app, 'Five')
        view = preview(app)
        text = ' '.join(view['options'][0]['changes'])
        assert 'The bracket grows from 5 to 6 places' in text, text
        assert 'F4 had a bye into the Semifinal and now plays Newf in the Quarterfinal' in text, text
        assert 'stays on Court' in text, text
        update(app)
        assert places(app, 'Five') == five + ['Newf']
        after = {m[0]: m[1] for m in bouts(app, 'Five')}
        assert all(after[k] == v for k, v in five_before.items()), (five_before, after)  # a kept match keeps its court
        assert any({m[2], m[3]} == {'F4', 'Newf'} for m in bouts(app, 'Five')), 'the new draw is not in the matches'
        assert bouts(app, 'Open') == open_bouts, 'another bracket changed'

        # 6. Brackets show the new draw.
        app.nav('registration')
        app.click('reg-tab-pools')
        page.select_option(sel('pool-division-select'), label='Five')
        assert 'Newf' in page.inner_text('body'), 'the Pools/Brackets view does not show the new person'
        browser.close()
    assert not problems, problems
    print('PASS update bracket preview')


if __name__ == '__main__':
    main()
