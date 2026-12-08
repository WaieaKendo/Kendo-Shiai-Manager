"""Undo is per match (#215 problem 3, owner decision 2026-12-07), on the offline app (staff session).

Undo reverses scoring in the match on the court. Once Next Match has finished a match, Undo may take that
Next Match back (the scorekeeper's mis-tap), and then the match's own points, but never goes on to the match
before it: that needs a deliberate edit of the result (#13). So with a four-player single elimination played to
the end (two semifinals, the Final):
  * Undo, Undo: the Final's Next Match and its point are taken back (the Final is open and unscored again);
  * a third Undo is not offered (the button is disabled) and nothing changes: both semifinals stay done;
  * a point undone in the next match does not stop taking back a mis-tapped Next Match (only an undone Next Match does);
  * Redo twice puts the Final back; then Undo works again from there (the rule follows what was undone, not time);
  * a point scored in the current match is undone freely, and a new action after an Undo moves on as before.
"""
import time

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel
from ksm_browser import launch_chromium


def main():
    started = time.time()
    with sync_playwright() as p:
        browser = launch_chromium(p)
        page = browser.new_page(viewport={'width': 1280, 'height': 900})
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('dialog', lambda d: d.dismiss())
        app = KsmApp.local(page)
        app.configure([{'name': 'Open', 'format': 'Single Elimination', 'court': 'A',
                        'entrants': [{'name': n, 'dojo': n + ' Dojo', 'seed': '', 'status': 'Checked'} for n in ('Aki', 'Ben', 'Cora', 'Dee')]}])
        app.open_court('A')
        enabled = lambda testid: page.is_enabled(f'#score {sel(testid)}')
        done = lambda: [bool(m.get('done')) for m in app.all_matches()['Open']]

        # A mis-tapped Next Match found only after a point was scored in the next match: undo the point, then the Next Match.
        app.score_point('W', 'M'); app.next_match()  # semifinal 1
        app.score_point('W', 'M'); app.undo()  # a point in semifinal 2, taken back (it is in the Redo list)
        assert enabled('undo'), 'Undo should still be offered: only a point is in the Redo list'
        app.undo()  # semifinal 1's Next Match
        assert done() == [False, False, False], f'the mis-tap was not taken back: {done()}'
        app.redo(); app.redo()  # the Next Match and the point are back
        assert done() == [True, False, False], done()
        app.next_match()  # semifinal 2 (its point is there); then the Final: the first-named side wins by Men
        app.score_point('W', 'M')
        app.next_match()
        assert done() == [True, True, True], done()

        app.undo(); app.undo()  # the Final's Next Match, then its point
        assert done() == [True, True, False], f'after two Undos: {done()}'
        assert not enabled('undo'), 'a third Undo is offered: it would reopen a semifinal'
        page.evaluate("KSMTest.app.undo()")  # a keyboard shortcut or a stale button must not get through either
        assert done() == [True, True, False], f'a third Undo went through: {done()}'
        assert enabled('redo'), 'Redo should be offered'

        app.redo(); app.redo()
        assert done() == [True, True, True], f'after two Redos: {done()}'
        assert enabled('undo'), 'Undo should work again after Redo put the Final back'

        app.undo()  # take the Final's Next Match back, then score the other side: the scorekeeper's correction
        app.undo()
        app.score_point('R', 'M')
        app.next_match()
        assert done() == [True, True, True], done()
        assert enabled('undo') and not enabled('redo'), 'a new action after an Undo should clear Redo and leave Undo working'
        assert not errors, errors
    print(f'undo per match: ok ({time.time() - started:.1f}s)')


if __name__ == '__main__':
    main()
