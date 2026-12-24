"""A move that was refused because the match had begun (#13 PR 2): the director learns it once, whichever way it arrives.

A live update that brings it: move-match-notice-test.py, whose helpers these use.
"""
import importlib.util
import os
from playwright.sync_api import sync_playwright
from ksm_browser import launch_chromium
from ksm_server import local_worker
import ksm_move as mv

_spec = importlib.util.spec_from_file_location('notice', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'move-match-notice-test.py'))
_notice = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_notice)
ELIM, tournament, court_device, bout, sync, move = _notice.ELIM, _notice.tournament, _notice.court_device, _notice.bout, _notice.sync, _notice.move


def refused_with_own_save_case(browser, base, problems):
    """The director learns of a refused move through its own next save (a 409), not a live update."""
    director, tid = tournament(browser, base, problems, 'Refused, own save')
    a = court_device(browser, base, problems, director, tid, 'A', 'Court A')
    qf2 = bout(director, 'QF2')
    a.score_point('W', 'M')
    a.wait_idle()
    sync(a, director)
    director.nav('overview')
    a.hold_next_save()
    a.next_match(settle=True)
    a.wait_held_save()
    a.score_point('W', 'M')
    assert mv.run(director, 'moveMatches', ELIM, ['elim:QF2'], 'B') == {'ok': True}
    director.wait_idle()
    director.hold_next_save()
    assert mv.run(director, 'moveMatches', ELIM, ['elim:QF4'], 'B') == {'ok': True}
    director.wait_held_save()
    a.release_save()
    a.wait_idle()
    director.release_save()
    director.wait_toast(f'Not moved: {qf2["white"]} vs {qf2["red"]} was already being played on Court A.', timeout=20)
    director.wait_idle()
    assert (bout(director, 'QF2')['court'], bout(director, 'QF2')['wp']) == ('A', ['M']) and bout(director, 'QF4')['court'] == 'B'

    # Refused in the save of the move itself: the conflict's own notice says it, and stays.
    sync(director, a)
    director.hold_next_save()
    assert mv.run(director, 'moveMatches', ELIM, ['elim:QF3'], 'B') == {'ok': True}
    director.wait_held_save()
    a.next_match(settle=True)
    a.score_point('W', 'M')
    a.wait_idle()
    director.release_save()
    director.wait_toast('Changed on another device at the same time, their version was kept: Match court', timeout=20)
    director.wait_idle()
    assert bout(director, 'QF3')['court'] == 'A' and 'Not moved' not in director.toast(), director.toast()
    director.close()
    a.close()


def moved_back_and_started_case(browser, base, problems):
    """Moved back by another device and started, in one update: nothing says that the move did not happen."""
    director, tid = tournament(browser, base, problems, 'Moved back and started')
    a = court_device(browser, base, problems, director, tid, 'A', 'Court A')
    for court in 'BAB':
        move(director, ['elim:QF1'], court, a)
    director.page.context.set_offline(True)
    assert mv.run(a, 'moveMatches', ELIM, ['elim:QF1'], 'A') == {'ok': True}
    a.open_court('A')
    a.page.evaluate("""d => { const a = KSMTest.app, i = a.state.allMatches[d].findIndex(m => m.elimNodeId === 'QF1');
      a.updateMatch(d, i, {wp: ['M']}); a.criticalAutoSave('started'); }""", ELIM)
    a.wait_idle()
    director.page.context.set_offline(False)
    director.wait_for(lambda: bout(director, 'QF1')['wp'] == ['M'], timeout=30, message='the update with both')
    q = bout(director, 'QF1')
    assert q['court'] == 'A', q
    director.wait_toast(f'Not on Court B: {q["white"]} vs {q["red"]} is being played on Court A.')
    director.close()
    a.close()


def main():
    problems = []
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        refused_with_own_save_case(browser, base, problems)
        moved_back_and_started_case(browser, base, problems)
        assert not problems, '\n'.join(problems)
        browser.close()
    print('PASS a refused move is told once, also through this device\'s own save; a match moved back is not called refused')


if __name__ == '__main__':
    main()
