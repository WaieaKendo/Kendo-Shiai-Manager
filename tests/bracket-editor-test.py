"""Edit Bracket (#118): staff swap players of a single-elimination bracket by hand, to match a draw made on paper.

Offline, through the UI (Registration -> Pools), a 9-player bracket with a play-in on split courts, next to a second bracket:
  * seeds 1 to 4 from the Seed column are drawn into four different quarters;
  * tap one player, then another (a quarterfinal place and a play-in place): both move, nobody else does; tapping the picked
    player again cancels the pick; the keyboard works too;
  * Cancel and the division select drop the swaps and save nothing;
  * a redraw that leaves the bracket as it was (another court's score) keeps the editor, the swaps and the pick;
  * two clubmates in a first match: a warning, and Save still works;
  * drag and drop swaps; Save writes the places and matches, keeps every match's court and the other division, and saves;
  * the saved copy applied again (a reload, another device) has the same bracket;
  * after the first point the button is disabled and says why, and an editor left open closes without saving.
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel
from ksm_browser import launch_chromium

DIV, OTHER = 'Paper Open', 'Paper Kids'
DRAG_JS = """([from, to]) => {
  const at = n => document.querySelector(`[data-testid="bracket-edit-slot"][data-place="${n}"]`), dt = new DataTransfer();
  const fire = (el, type) => el.dispatchEvent(new DragEvent(type, {bubbles: true, cancelable: true, dataTransfer: dt}));
  fire(at(from), 'dragstart'); fire(at(to), 'dragover'); fire(at(to), 'drop'); fire(at(from), 'dragend');
}"""


def people(prefix, n, seeds=0):
    return [{'name': f'{prefix}{i}', 'dojo': f'{prefix} Dojo {i}', 'seed': str(i) if i <= seeds else '', 'status': 'Checked'} for i in range(1, n + 1)]


def main():
    problems = []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        page = browser.new_page(viewport={'width': 1280, 'height': 1000})
        app = KsmApp.local(page, 'Director', problems=problems)
        app.answers['Create Staff password'] = ''  # offline harness: autosaves stay local
        entrants = people('E', 9, seeds=4)
        entrants[7]['dojo'] = entrants[4]['dojo']  # E5 and E8 are clubmates
        app.configure([{'name': DIV, 'format': 'Single Elimination', 'court': 'split', 'entrants': entrants},
                       {'name': OTHER, 'format': 'Single Elimination', 'court': 'B', 'entrants': people('K', 4)}])
        app.watch_saves()
        places = lambda div=DIV: page.evaluate('d => KSMTest.app.state.singleElimComps[d].map(c => c && c.name)', div)
        bouts = lambda div=DIV: page.evaluate('d => KSMTest.app.state.allMatches[d].map(m => [m.elimNodeId, m.court, m.red, m.white])', div)
        shown = lambda: page.evaluate("""() => Object.fromEntries([...document.querySelectorAll('[data-testid="bracket-edit-slot"]')]
          .map(s => [s.dataset.place, s.querySelector('[data-testid="bracket-edit-name"]').textContent]))""")
        slot = lambda n: page.locator(f'{sel("bracket-edit-slot")}[data-place="{n}"]')
        editing = lambda: page.locator(sel('bracket-editor')).count() > 0
        said = lambda: page.inner_text(sel('bracket-edit-said')).strip()

        def swapped(before, a, b):
            after = list(before)
            after[a - 1], after[b - 1] = after[b - 1], after[a - 1]
            return after

        def as_shown(names):
            return {str(i + 1): n for i, n in enumerate(names)}

        original, first_bouts, other = places(), bouts(), (places(OTHER), bouts(OTHER))
        seed_nodes = [next(b[0] for b in first_bouts if s in b[2:] and b[0].startswith('QF')) for s in ('E1', 'E2', 'E3', 'E4')]
        assert len(set(seed_nodes)) == 4, f'seeds 1 to 4 are not in four quarters: {seed_nodes}'

        # Tap, tap: a quarterfinal place with a play-in place. Nothing is stored before Save.
        app.pools(DIV)
        app.click('bracket-edit')
        assert shown() == as_shown(original), shown()
        app.saves_asked()
        slot(3).click()
        assert slot(3).get_attribute('aria-pressed') == 'true' and original[2] in said(), said()
        slot(3).click()
        assert slot(3).get_attribute('aria-pressed') == 'false' and shown() == as_shown(original), 'a second tap cancels the pick'
        slot(3).click()
        slot(9).click()
        assert shown() == as_shown(swapped(original, 3, 9)), shown()
        assert said() == f'Swapped {original[2]} and {original[8]}.', said()
        assert places() == original, 'a swap was stored before Save'

        # Cancel, and the division select: the swaps are gone and nothing is saved.
        app.click('bracket-edit-cancel')
        assert not editing() and places() == original and app.saves_asked() == 0, 'Cancel kept a swap or saved'
        app.click('bracket-edit')
        assert shown() == as_shown(original), 'the cancelled swap came back'
        slot(1).focus()
        page.keyboard.press('Enter')
        slot(2).focus()
        page.keyboard.press('Space')
        assert shown() == as_shown(swapped(original, 1, 2)), 'the keyboard did not swap'
        page.select_option(sel('pool-division-select'), label=OTHER)
        page.select_option(sel('pool-division-select'), label=DIV)
        assert not editing() and places() == original, 'the division select kept the edit'

        # Another court's score redraws the view: the editor, the swap and the pick stay.
        app.click('bracket-edit')
        slot(1).click()
        slot(2).click()
        slot(4).click()
        update = app.payload()
        update['state']['allMatches'][OTHER][0]['wp'] = ['M']
        app.apply_live_update(update)
        assert editing() and shown() == as_shown(swapped(original, 1, 2)), 'a live update of another division dropped the edit'
        assert slot(4).get_attribute('aria-pressed') == 'true', 'a live update dropped the pick'
        app.click('bracket-edit-cancel')

        # Clubmates in a first match: a warning only. Drag and drop, then Save.
        app.click('bracket-edit')
        now = list(original)
        a, b = now.index('E5') + 1, now.index('E8') + 1
        partner = {1: 2, 2: 1, 3: 4, 4: 3, 5: 6, 6: 5, 8: 9, 9: 8}
        if a not in partner:
            a, b = b, a
        assert partner[a] != b and page.locator(sel('bracket-edit-warning')).count() == 0, 'the draw put clubmates together'
        page.evaluate(DRAG_JS, [b, partner[a]])
        now = swapped(now, b, partner[a])
        assert shown() == as_shown(now), f'the drag did not swap: {shown()}'
        assert 'E5' in page.inner_text(sel('bracket-edit-warning')) and 'E8' in page.inner_text(sel('bracket-edit-warning'))
        app.saves_asked()
        app.click('bracket-edit-save')
        assert not editing() and places() == now, places()
        assert app.saves_asked() >= 1, 'Save Bracket Changes did not save'
        saved = bouts()
        assert [x[:2] for x in saved] == [x[:2] for x in first_bouts], f'a match changed court or order: {first_bouts} -> {saved}'
        assert any({'E5', 'E8'} == set(x[2:]) for x in saved), f'the matches do not follow the places: {saved}'
        assert places(OTHER) == other[0] and [x[2:] for x in bouts(OTHER)] == [x[2:] for x in other[1]], 'the other division changed'

        # Save without a swap: nothing is drawn again.
        revision = page.evaluate('() => KSMTest.app.state.managementRevision')
        app.click('bracket-edit')
        app.click('bracket-edit-save')
        assert not editing() and page.evaluate('() => KSMTest.app.state.managementRevision') == revision

        # A stored copy applied again (what a reload and another device do) has the same bracket.
        app.apply_live_update(app.payload())
        assert places() == now and bouts() == saved

        # A started match while the editor is open: it closes, says why, and stores nothing.
        app.click('bracket-edit')
        slot(1).click()
        slot(2).click()
        update = app.payload()
        ready = next(m for m in update['state']['allMatches'][DIV] if m['red'] and m['white'])
        ready['wp'] = ['M']
        app.apply_live_update(update)
        assert not editing(), 'the editor stayed open after a match started'
        app.wait_toast(f'A {DIV} match has started, so the bracket is locked and your swaps were not saved.')
        assert places() == now
        assert page.locator(sel('bracket-edit')).is_disabled() and 'locked' in page.inner_text(sel('bracket-edit-locked'))
        assert not problems, problems
        browser.close()
    print('PASS bracket editor: tap, drag and keyboard swaps, Cancel, clubmate warning, Save keeps courts, locked after the first point (#118)')


if __name__ == '__main__':
    main()
