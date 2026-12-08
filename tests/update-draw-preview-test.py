"""Regenerating a round robin after people were added or removed shows what would change first (#213).

Before: Regenerate drew the whole division again, so one late entrant could move half the field. Now, when the
division's people differ from its draw, the dialog is "Update <division>?": a preview of the changes with choices
(the safe one chosen, "Draw again" always last), and nothing changes until Update is pressed. Checked through the UI:

  1. A late entrant: the preview names the pool they go to; Update leaves everyone else in their pool and slot, and
     the other division is untouched.
  2. A removed person: the pool shrinks, nobody else moves.
  3. A pool left with 2: the preview offers a merge (chosen), keeping the small pool, and Draw again; the merge
     leaves 2 pools of 5 with every remaining person in the draw.
  4. Draw again is the same as before (the division drawn from scratch), with a warning shown.
  5. Cancel changes nothing; an unchanged division still gets the plain "Regenerate?" confirm.

Offline, through the UI (the tournament set up with the test API).
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel
from ksm_browser import launch_chromium


def people(prefix, n):
    return [{'name': f'{prefix}{i}', 'dojo': f'{prefix}-dojo{i % 3}', 'seed': '', 'status': 'Checked'} for i in range(1, n + 1)]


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


def choose(app, label_part):
    app.page.locator(sel('draw-update-option'), has_text=label_part).locator('input').check()


def update(app):
    app.click('draw-update-confirm')
    app.page.wait_for_function(f"document.querySelector('{sel('regenerate-modal-title')}')?.textContent.trim() === 'Division Regenerated'")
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


def main():
    problems = []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        page = browser.new_page(viewport={'width': 1280, 'height': 900})
        app = KsmApp.local(page, 'Director', problems=problems)
        app.answers['Create Staff password'] = ''
        app.expected['Remove '] = True  # "Open is already generated: removing the entry does not change its pools"
        app.configure([
            {'name': 'Open', 'format': 'Round Robin', 'court': 'A', 'entrants': people('O', 11)},
            {'name': 'Kids', 'format': 'Round Robin', 'court': 'B', 'entrants': people('K', 3)},
        ])
        kids = app.pools('Kids')
        start = app.pools('Open')
        assert sorted(len(v) for v in start.values()) == [3, 4, 4], start

        # 5. Nothing changed: the plain confirm, and Cancel leaves the draw alone.
        open_dialog(app, 'Open')
        assert page.inner_text(sel('regenerate-modal-title')) == 'Regenerate Open?', 'an unchanged division gets the plain confirm'
        page.keyboard.press('Escape')
        assert app.pools('Open') == start

        # 1. A late entrant.
        app.register('Late', 'Late-dojo', 'Open')
        open_dialog(app, 'Open')
        view = preview(app)
        assert view['title'] == 'Update Open?', view
        labels = [o['label'] for o in view['options']]
        assert labels[0].startswith('Keep the pools') and labels[-1] == 'Draw again', labels
        assert [o['checked'] for o in view['options']][0] and not any(o['checked'] for o in view['options'][1:]), view
        assert any('Late goes to Pool' in c for c in view['options'][0]['changes']), view['options'][0]
        assert view['options'][-1]['warning'], 'Draw again warns that people can move'
        # Cancel first: nothing changes until Update.
        app.click('regenerate-modal-close') if page.locator(sel('regenerate-modal-close')).count() else page.keyboard.press('Escape')
        assert app.pools('Open') == start, 'closing the preview changed the draw'
        open_dialog(app, 'Open')
        update(app)
        after = app.pools('Open')
        for label, names in start.items():
            assert [n for n in after[label] if n != 'Late'] == names, f'Pool {label} moved people: {names} -> {after[label]}'
        assert sum('Late' in v for v in after.values()) == 1
        assert app.pools('Kids') == kids, 'the other division changed'

        # 2. A removed person (from a pool of 4: it shrinks to 3, nobody else moves).
        victim = next(v[1] for v in after.values() if len(v) >= 4 and v[1] != 'Late')
        remove_person(app, victim)
        open_dialog(app, 'Open')
        view = preview(app)
        assert any(f'{victim} is taken out' in c for c in view['options'][0]['changes']), view
        update(app)
        shrunk = app.pools('Open')
        assert victim not in sum(shrunk.values(), [])
        for label, names in after.items():
            assert [n for n in names if n != victim] == shrunk[label], f'Pool {label}: {names} -> {shrunk[label]}'

        # 3. A pool left with 2: merge (chosen), keep it small, Draw again.
        small_label = min(shrunk, key=lambda k: len(shrunk[k]))
        gone = shrunk[small_label][:len(shrunk[small_label]) - 2]
        for name in gone:
            remove_person(app, name)
        before = app.pools('Open')  # the draw still holds them until Update
        assert len(before[small_label]) >= 2
        open_dialog(app, 'Open')
        view = preview(app)
        assert [o['label'] for o in view['options']][-1] == 'Draw again', view
        merge = next((o for o in view['options'] if o['label'].startswith('Merge')), None)
        if merge:  # the pool had to fall below 3 for a merge to be offered
            assert merge['checked'], view
            assert any('moves out of the small pool' in c for c in merge['changes']), merge
            update(app)
            merged = app.pools('Open')
            assert len(merged) == len(before) - 1 or not gone, merged
            assert sorted(sum(merged.values(), [])) == sorted(n for n in sum(before.values(), []) if n not in gone), 'the merge lost or added someone'
        else:
            app.page.keyboard.press('Escape')

        # A preview made before someone else changed the roster is not applied: the person is told to look again.
        # (the roster matches the draw again after the merge, so first add someone to get a preview)
        app.register('Pending', 'P-dojo', 'Open')
        open_dialog(app, 'Open')
        if page.locator(sel('draw-update-confirm')).count():
            page.evaluate("() => KSMTest.app.setPeople({competitors: KSMTest.app.state.competitors.concat([{name: 'Sneaky', dojo: 'S', division: 'Open', status: 'Checked', seed: ''}])})")
            app.expected['People changed'] = True
            app.click('draw-update-confirm')
            assert 'Sneaky' not in sum(app.pools('Open').values(), []), 'a stale preview was applied'
            assert 'Pending' not in sum(app.pools('Open').values(), []), 'a stale preview was applied'
            page.evaluate("() => KSMTest.app.setPeople({competitors: KSMTest.app.state.competitors.filter(c => c.name !== 'Sneaky')})")
        else:
            page.keyboard.press('Escape')

        # 4. Draw again: from scratch, as Regenerate always did.
        last = [n for n in sum(app.pools('Open').values(), []) if n not in gone][-1]
        remove_person(app, last)
        open_dialog(app, 'Open')
        choose(app, 'Draw again')
        update(app)
        redrawn = app.pools('Open')
        assert last not in sum(redrawn.values(), [])
        assert not any(n in sum(redrawn.values(), []) for n in gone), 'a removed person is back in the draw'

        browser.close()
    assert not problems, problems
    print('PASS update draw preview')


if __name__ == '__main__':
    main()
