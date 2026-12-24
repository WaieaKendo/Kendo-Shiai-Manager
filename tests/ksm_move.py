"""Moving matches to the other court (#13 PR 2): the names the tests expect the code to use, and the helpers that use them.

Commands (app/modules/commands/move-match.ts, on KSMCommands), both returning a CommandResult:
  moveMatches(division, keys, court)   keys from KSMEngine.matchCourtKey() (and the tiebreaks:<pool> marker).
      Refusals: 'not-allowed' (no write access), else ksmSetMatchCourts()'s sentence.
  goToMovedMatch(division, key)        for this device's court.
      Refusals: 'not-allowed' (not this court's scorekeeper), 'busy' (the current match has points, hansoku, pad
      points or this device's claim), 'stale' (moved or finished meanwhile; toasts "That match has moved or finished.").

Engine (app/engine/match-courts.ts, exported by app/engine/index.ts):
  tiebreakMarkerKey(pool)                              'tiebreaks:<pool>'
  movedCourtFor(matchCourts, division, match)          the match's own entry, else (a tiebreak) its pool's marker
  restOfDivisionKeys(state, division, court, current)  what "Rest of <division>" writes; current = the index in
      allMatches[division] of the match the court's pointer is on, or -1

Overview, inside the court's card (found by its heading "Court A"), shown in the card, not in a dialog:
  button "Move to Court B" (at least 44px high, as wide as the card's content)
  button whose name starts "Next match", its text naming both sides and the division
  button whose name starts "Rest of <division> (N matches)" ("1 match")
  one button per moved match, name "Move back ... X vs Y" (aria-label; visible text "Move back")
  button "Close"
  The "only match left" question is window.confirm().
  Toast: "Moved to Court B: X vs Y" (white vs red; team names for a pairing).

Court screen: the notice is a region named "Moved matches" (<section aria-label="Moved matches">) with the buttons
"Go to match" and "Dismiss".
"""
import re

NOTICE = 'Moved matches'
STARTED = 'A match that has started cannot be moved to the other court.'
STALE = 'That match has moved or finished.'


def other(court):
    return 'B' if court == 'A' else 'A'


def card(app, court):
    page = app.page
    return page.locator('#director section', has=page.get_by_role('heading', name=re.compile(rf'^Court {court}\b')))


def move_button(app, court):
    return card(app, court).get_by_role('button', name=f'Move to Court {other(court)}', exact=True)


def open_panel(app, court):
    """Overview, Court `court`'s panel open; returns the card."""
    app.nav('overview')
    box = card(app, court)
    if not box.get_by_role('button', name='Close', exact=True).is_visible():
        move_button(app, court).click(timeout=5000)
    return box


def next_button(box):
    return box.get_by_role('button', name=re.compile(r'^Next match'))


def rest_button(box, division):
    return box.get_by_role('button', name=re.compile(rf'^Rest of {re.escape(division)} \(\d+ match(es)?\)'))


def back_button(box, white, red):
    return box.get_by_role('button', name=re.compile(rf'^Move back.*{re.escape(white)} vs {re.escape(red)}'))


def notice(app):
    return app.page.locator('#score').get_by_role('region', name=NOTICE)


def go_button(app):
    return notice(app).get_by_role('button', name='Go to match', exact=True)


def dismiss_button(app):
    return notice(app).get_by_role('button', name='Dismiss', exact=True)


def run(app, command, *args):
    """KSMCommands.<command>(...args); its result."""
    return app.page.evaluate('([c, a]) => KSMTest.app.KSMCommands[c](...a)', [command, list(args)])


def key_of(app, match):
    return app.page.evaluate('m => KSMTest.app.matchCourtKey(m)', match)
