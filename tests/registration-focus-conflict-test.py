"""A Registration field being edited while a save conflict or another desk's update is applied
(test audit, issue #59, rank 3).

Two staff devices (the director and a desk) against a throwaway `wrangler dev`, Registration ->
Individual Players on both. registration-live-edit-test.py checks the field logic offline with
injected updates (F17); this follows the real triggers end to end, with the typed text still in the
focused field (not yet committed by a blur):

  1. The desk's own save is held, the director removes a player and saves first, the desk then
     types into another player's Dojo field and its held save is released: it meets the conflict
     (409) and is rebased while the field is being edited.
  2. The director types into a Dojo field and does not leave it; the desk removes a player and
     saves: the update reaches the director while the field is being edited (staff devices hold
     it until the field is left), then the director leaves the field. The typed text and the
     removal are both saved, without a notice (#287).
  3. A new blank row is on both screens; each types a different name into it and the director
     saves first: both players are kept (#287).
  4. The director's save of a half-typed name reaches the server but its answer is lost; the name is
     typed on: one player, with the full name (#287).

The typed text must end up with the player it was typed for, on both screens and on the server,
and never with another player.
"""
import time

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel, app_path
from ksm_browser import launch_chromium
from ksm_races import Races, people, state_of
from ksm_server import local_worker

DIV = 'Open'


def main():
    problems = []
    started = time.time()
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        director = KsmApp.open_device(browser, base, 'Director', problems, tournament_name='Focus Cup')
        tid = director.create_tournament()
        director.configure([{'name': DIV, 'format': 'Round Robin', 'court': 'A', 'entrants': people('P', 5)}])
        director.save_now()
        director.wait_idle()
        desk = KsmApp.open_device(browser, base, 'Desk', problems, app_path(tid))
        desk.wait_generated()
        desk.staff_login()
        for app in (director, desk):
            app.nav('registration')
            app.click('reg-tab-individual')
        races = Races(base, tid, [director, desk])

        dojos = lambda record: {c['name']: c['dojo'] for c in state_of(record)['competitors']}
        shown = lambda app: {c['name']: c['dojo'] for c in app.payload()['state']['competitors']}

        def row_of(app, name):
            page = app.page
            return page.locator(sel('reg-row')).filter(has=page.locator(f'{sel("reg-name")}[value="{name}"]'))

        def type_without_leaving(app, name, text):
            field = row_of(app, name).locator(sel('reg-dojo'))
            field.focus()
            app.page.keyboard.press('ControlOrMeta+a')
            app.page.keyboard.type(text)

        def remove(app, name):
            app.expect_dialog(f'Remove {name}?', accept=True)  # × on a player of a generated division asks first
            row_of(app, name).locator(sel('reg-remove')).click()
            app.wait_for_dialogs(1)

        # Every row's Name and Dojo read in one go: the table is redrawn while a rebase or a held update
        # lands, and reading row by row (count, then each row) could meet a row that was just replaced
        # and wait 30 s for it (the flaky failure in CI).
        def field_values(app):
            return app.page.evaluate("""([row, name, dojo]) => Object.fromEntries([...document.querySelectorAll(row)]
              .map(r => [r.querySelector(name)?.value ?? '', r.querySelector(dojo)?.value ?? '']))""",
              [sel('reg-row'), sel('reg-name'), sel('reg-dojo')])

        # 1. The desk's own held save conflicts while it types into a Dojo field.
        def rename_on_desk():
            desk.nav('setup')
            desk.page.fill(sel('setup-tournament-name'), 'Desk Cup')
            desk.page.press(sel('setup-tournament-name'), 'Tab')
            desk.nav('registration')
            desk.click('reg-tab-individual')

        before = {f'P {i}': 'P Dojo' for i in range(1, 6)}
        seen = desk.conflicts()
        races.race(desk, rename_on_desk, director, lambda: remove(director, 'P 2'),
                   between=lambda: type_without_leaving(desk, 'P 4', 'Typed on Desk'), settle_after=False)
        assert desk.conflicts() > seen, '1: the desk\'s save did not meet a conflict'
        # Rebased onto the director's save while the field is still being edited: the removal is in
        # and the typed text is in P 4's field, not in the player now at P 4's old row (P 5).
        expected = {'P 1': 'P Dojo', 'P 3': 'P Dojo', 'P 4': 'Typed on Desk', 'P 5': 'P Dojo'}
        desk.wait_for(lambda: field_values(desk) == expected, message='1: the rebased table to show the removal and the typed text on P 4')
        races.settle()
        record = races.server()
        assert dojos(record) == expected, f'1: server: {dojos(record)}'
        assert record['payload']['setup']['tName'] == 'Desk Cup', '1: the desk\'s own save (the rename) was lost'
        for app in (director, desk):
            assert shown(app) == expected and field_values(app) == expected, f'1: {app.name}: {shown(app)} / {field_values(app)}'

        # 2. The director types and does not leave the field; the desk removes a player and saves.
        type_without_leaving(director, 'P 5', 'Typed on Director')
        remove(desk, 'P 1')
        desk.blur()
        races.flush_edit(desk)
        desk.wait_idle()
        # The director holds the update while its field is being edited: P 1 is still listed, the
        # typed text is still in P 5's field.
        director.wait_for(lambda: director.page.evaluate('!!(KSMTest.app.ksmDeferredSyncRecord || KSMTest.app.ksmDeferredRemoteRecord)'),
                          message='2: the update to be held while the field is edited')
        held = field_values(director)
        assert held['P 5'] == 'Typed on Director' and 'P 1' in held, f'2: the update was applied while the field was edited: {held}'
        director.blur()
        races.settle()
        record = races.server()
        assert 'P 1' not in dojos(record) and 'P 1' not in shown(director) and 'P 1' not in shown(desk), '2: the desk\'s removal was lost'
        expected = {'P 3': 'P Dojo', 'P 4': 'Typed on Desk', 'P 5': 'Typed on Director'}
        # The typed text is saved, on the player it was typed for, next to the desk's removal (#287).
        assert dojos(record) == expected and len(state_of(record)['competitors']) == 3, f'2: server: {state_of(record)["competitors"]}'
        notice = director.page.locator(sel('toast')).text_content()
        assert 'Registration' not in notice, f'2: a notice although nothing conflicted: {notice!r}'
        for app in (director, desk):
            assert shown(app) == expected and field_values(app) == expected, f'2: {app.name}: {shown(app)} / {field_values(app)}'

        # 3. Both desks type a name into the same new blank row; the director's save lands first.
        names = lambda record: [c['name'] for c in state_of(record)['competitors']]

        def name_the_new_row(app, name):
            field = app.page.locator(sel('reg-row')).last.locator(sel('reg-name'))
            field.fill(name)
            field.press('Tab')

        director.click('reg-add-row')
        races.settle()
        for app in (director, desk):
            app.wait_for(lambda: app.page.locator(sel('reg-row')).count() == 4, message=f'3: the blank row on {app.name}')
            assert app.page.locator(sel('reg-row')).last.locator(sel('reg-name')).input_value() == '', f'3: {app.name}: no blank row'
        record = races.race(desk, lambda: name_the_new_row(desk, 'Added on Desk'),
                            director, lambda: name_the_new_row(director, 'Added on Director'))
        everyone = ['P 3', 'P 4', 'P 5', 'Added on Director', 'Added on Desk']
        assert names(record) == everyone, f'3: server: {names(record)}'
        notice = desk.page.locator(sel('toast')).text_content()
        assert 'Registration' not in notice, f'3: a notice although nothing conflicted: {notice!r}'
        for app in (director, desk):
            app.wait_for(lambda: [c['name'] for c in app.payload()['state']['competitors']] == everyone, message=f'3: both players on {app.name}')
            assert app.page.locator(sel('reg-row')).count() == 5, f'3: {app.name}: {field_values(app)}'

        # 4. A half-typed name is saved, the answer is lost, and the director types on.
        director.click('reg-add-row')
        races.settle()
        landed = []

        # Playwright handles routes only during its own calls: each wait below makes one (title()).
        def lose_answer(route):
            if route.request.method != 'PUT' or landed:
                return route.continue_()
            assert route.fetch().ok, '4: the save did not reach the server'
            landed.append(route)

        director.page.route(KsmApp._SAVE_URL, lose_answer)
        name_the_new_row(director, 'Le')
        races.flush_edit(director)
        director.wait_for(lambda: director.page.title() and landed, message='4: the save of the half-typed name to land')
        name_the_new_row(director, 'Lee')
        races.flush_edit(director)  # queued behind the save in flight: sent as soon as that one fails
        landed[0].abort()
        everyone = everyone + ['Lee']
        director.wait_for(lambda: director.page.title() and 'Lee' in names(races.server()), message='4: the full name on the server')
        director.page.unroute(KsmApp._SAVE_URL, lose_answer)
        races.settle()
        record = races.server()
        assert names(record) == everyone, f'4: server: {names(record)}'
        for app in (director, desk):
            app.wait_for(lambda: [c['name'] for c in app.payload()['state']['competitors']] == everyone, message=f'4: one new player on {app.name}')
        fresh = KsmApp.open_device(browser, base, 'Fresh', problems, app_path(tid))
        fresh.wait_revision(record['revision'])
        assert [c['name'] for c in fresh.payload()['state']['competitors']] == everyone and shown(fresh) == dojos(record), f'a fresh device: {shown(fresh)}'
        assert not problems, '\n'.join(problems)
        print(f'PASS registration field being edited: a rebase on the editing device and a held update from another desk keep the typed text '
              f'with its player, and two desks naming one blank row keep both players, and a name typed on after a lost answer is one player (#287) ({time.time() - started:.0f}s)')
        browser.close()


if __name__ == '__main__':
    main()
