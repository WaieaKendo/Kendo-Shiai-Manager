"""Court scoring commands (#15 step 3, docs/COMMANDS.md): KSMTest.app.KSMCommands.scorePoint / giveHansoku / finishMatch /
undoAction / redoAction do what the old inline handlers did and return a CommandResult.

  1. The registry exists and is frozen; every command returns {ok:true} or {ok:false, reason}.
  2. A point and a hansoku change the pad and add one Undo entry each; undoAction / redoAction move it back and forth.
  3. undoAction / redoAction with nothing to undo or redo return {ok:false, reason:'nothing-to-do'}.
  4. finishMatch on a tie in a match that needs a winner returns 'tie-not-allowed' (the alert still shows) and does not
     finish the bout; with a point scored it finishes the bout, one more Undo entry.
  6. (#13) moveMatches / goToMovedMatch refuse a started or unknown match, a stale press and a spectator.
  5. chooseScoringCourt / followLiveCourt set this device's court and the court Live Scores follows.
"""
import time

from playwright.sync_api import sync_playwright
from ksm_browser import launch_chromium, load_app

checks = 0


def check(cond, msg):
    global checks
    assert cond, msg
    checks += 1


def main():
    started = time.time()
    with sync_playwright() as p:
        browser = launch_chromium(p)
        page = browser.new_page(viewport={'width': 1280, 'height': 900})
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        dialogs = []
        page.on('dialog', lambda d: (dialogs.append(d.message), d.accept()))
        load_app(page)
        page.evaluate("""() => KSMTest.configure([{name: 'Open SE', format: 'Single Elimination', court: 'A',
          entrants: Array.from({length: 4}, (_, i) => ({name: `S ${i + 1}`, dojo: `D ${i}`, seed: '', status: 'Checked'}))}])""")
        page.evaluate("() => KSMTest.prepareCourt('A')")
        check(page.evaluate("() => Object.isFrozen(KSMTest.app.KSMCommands)"), 'registry')
        hist = "() => KSMTest.app.state.courtActionHistory.A.length"
        score = "() => JSON.stringify(KSMTest.app.state.score)"
        done = "() => KSMTest.app.state.allMatches[KSMTest.app.state.currentDivision].filter(m => m.done).length"
        empty = page.evaluate(score)
        check(page.evaluate("() => KSMTest.app.KSMCommands.undoAction()") == {'ok': False, 'reason': 'nothing-to-do'}, 'undo with nothing')
        check(page.evaluate("() => KSMTest.app.KSMCommands.redoAction()") == {'ok': False, 'reason': 'nothing-to-do'}, 'redo with nothing')
        check(page.evaluate("() => KSMTest.app.KSMCommands.finishMatch()") == {'ok': False, 'reason': 'tie-not-allowed'}, 'tie refused')
        check(page.evaluate(hist) == 0, 'refusals add no entry')
        check(len(dialogs) == 1 and 'Ties are not allowed' in dialogs[0], 'the alert showed once')
        check(page.evaluate(score) == empty, 'the refused finish left the pad alone')
        check(page.evaluate(done) == 0, 'the refused finish did not finish the bout')
        check(page.evaluate("() => KSMTest.app.KSMCommands.scorePoint('W', 'M')") == {'ok': True}, 'point result')
        check(page.evaluate(hist) == 1 and page.evaluate("() => KSMTest.app.state.score.W.join()") == 'M', 'point recorded')
        check(page.evaluate("() => KSMTest.app.KSMCommands.giveHansoku('R')") == {'ok': True}, 'hansoku result')
        check(page.evaluate(hist) == 2 and page.evaluate("() => KSMTest.app.state.score.RT") == 1, 'hansoku recorded')
        check(page.evaluate("() => KSMTest.app.KSMCommands.undoAction()") == {'ok': True}, 'undo result')
        check(page.evaluate("() => KSMTest.app.state.score.RT") == 0, 'hansoku undone')
        check(page.evaluate("() => KSMTest.app.KSMCommands.redoAction()") == {'ok': True}, 'redo result')
        check(page.evaluate("() => KSMTest.app.state.score.RT") == 1, 'hansoku redone')
        before = page.evaluate("() => KSMTest.app.state.allMatches[KSMTest.app.state.currentDivision].filter(m => m.done).length")
        check(page.evaluate("() => KSMTest.app.KSMCommands.finishMatch()") == {'ok': True}, 'finish result')
        after = page.evaluate("() => KSMTest.app.state.allMatches[KSMTest.app.state.currentDivision].filter(m => m.done).length")
        check(after == before + 1, 'bout finished')
        check(page.evaluate(hist) == 3, 'finish recorded')
        # Court view commands: the device pins to Court B and opens it; Live Scores follows Court A.
        check(page.evaluate("() => KSMTest.app.KSMCommands.chooseScoringCourt('B')") == {'ok': True}, 'choose result')
        check(page.evaluate("() => KSMTest.app.state.currentCourt") == 'B', 'court chosen')
        check(page.evaluate("() => KSMTest.app.KSMCommands.followLiveCourt('A')") == {'ok': True}, 'follow result')
        check(page.evaluate("() => KSMTest.app.state.publicCourt") == 'A', 'live court followed')
        # Moving matches (#13): the two commands and their refusals (tests/ksm_move.py names them).
        check(page.evaluate("() => Object.keys(KSMTest.app.KSMCommands).sort().join()") ==
              'chooseScoringCourt,editableResults,finishMatch,followLiveCourt,giveHansoku,goToMovedMatch,moveCourtDivision,moveMatches,'
              'previewResultEdit,redoAction,reopenBracketMatch,resetCourtOrder,saveResultEdit,scorePoint,undoAction', 'registry names')
        move = "([keys, court]) => KSMTest.app.KSMCommands.moveMatches('Open SE', keys, court)"
        state = "() => JSON.stringify([KSMTest.app.state.matchCourts, KSMTest.app.state.allMatches])"
        unchanged = page.evaluate(state)
        check(page.evaluate(move, [['elim:SF1'], 'B']) == {'ok': False, 'reason': 'A match that has started cannot be moved to the other court.'}, 'finished match')
        check(page.evaluate(move, [['elim:SF2', 'elim:SF1'], 'B'])['ok'] is False, 'one started match refuses all')
        check(page.evaluate(move, [['elim:nothing'], 'B']) == {'ok': False, 'reason': 'This match is not in the draw any more.'}, 'unknown match')
        check(page.evaluate(move, [['elim:SF2'], 'C']) == {'ok': False, 'reason': 'Choose a court that is in use.'}, 'the third court is off (#119)')
        check(page.evaluate(state) == unchanged, 'refusals change nothing')
        page.evaluate("() => KSMTest.app.KSMCommands.chooseScoringCourt('B')")
        check(page.evaluate("() => KSMTest.app.KSMCommands.goToMovedMatch('Open SE', 'elim:nothing')") == {'ok': False, 'reason': 'stale'}, 'stale press')
        check(page.evaluate(move, [['elim:SF2'], 'B']) == {'ok': True}, 'move')
        check(page.evaluate("() => KSMTest.app.state.matchCourts['Open SE']['elim:SF2']") == 'B', 'moved')
        check(page.evaluate(hist) == 3, 'a move is not a court action')
        page.evaluate("() => KSMTest.app.setSessionRole('spectator')")
        unchanged = page.evaluate(state)
        check(page.evaluate(move, [['elim:SF2'], 'A']) == {'ok': False, 'reason': 'not-allowed'}, 'spectator move')
        check(page.evaluate("() => KSMTest.app.KSMCommands.goToMovedMatch('Open SE', 'elim:SF2')") == {'ok': False, 'reason': 'not-allowed'}, 'spectator go')
        check(page.evaluate(state) == unchanged, 'a spectator changes nothing')
        check(not errors, errors)
        browser.close()
    print(f'PASS commands court: {checks} checks ({time.time() - started:.0f}s)')


if __name__ == '__main__':
    main()
