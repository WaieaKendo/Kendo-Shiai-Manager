"""One active scorer per match (#215 problem 1, owner decision 2026-12-07): two Court A devices on one live match.

Device X scores a point, which holds the match for it (`scoredBy` on the match). Device Y, on the same court and the
same match, then:
  * sees a clear banner ("Being scored on <X's name>") with a Take over button, its score buttons, Undo, Fusen-sho and
    Next Match disabled; a point pressed on Y's pad anyway changes nothing, and a direct call is refused with a notice;
  * can take the match over on purpose (a confirmation); then X sees the banner and cannot score, and Y can;
  * is not held back once the holder's claim has lapsed (no action for a few minutes);
  * after the holder finishes the match with Next Match finds the next match free: a claim ends with its match.
  * (#216) on a team match, the court Lineup action holds the bout like scoring: once X has changed the lineup, Y has no
    Lineup button, and a direct call is refused and changes nothing.
The save conflict of two devices acting at once is covered by e2e-two-scorers-same-court-test.py (the rebase keeps the
earlier claim and drops the later device's score).

    .venv/bin/python tests/e2e-match-claim-test.py
"""
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel, app_path
from ksm_browser import launch_chromium
from ksm_server import local_worker

DIVISIONS = [{'name': 'Open', 'format': 'Single Elimination', 'court': 'A',
              'entrants': [{'name': n, 'dojo': n + ' Dojo', 'seed': '', 'status': 'Checked'} for n in ('Aki', 'Ben', 'Cora', 'Dee')]}]


def main():
    problems = []
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        director = KsmApp.open_device(browser, base, 'Director', problems, tournament_name='Match claim')
        tid = director.create_tournament()
        director.configure(DIVISIONS)
        director.page.evaluate('KSMTest.app.generatePools({validated:true})')
        director.wait_idle()
        x = KsmApp.open_device(browser, base, 'Scorer X', problems, app_path(tid, 'court', 'A'))
        y = KsmApp.open_device(browser, base, 'Scorer Y', problems, app_path(tid, 'court', 'A'))
        for d in (x, y):
            d.wait_generated()
            d.staff_login()
            d.open_court('A')
        banner = lambda d: d.page.is_visible(sel('match-claim'))
        enabled = lambda d, testid: d.page.is_enabled(f'#score {sel(testid)}')
        points = lambda d: [m.get('wp') for m in d.all_matches()['Open']][0]

        assert not banner(x) and not banner(y), 'a banner is shown before anyone scored'
        x.score_point('W', 'M')
        x.wait_idle()
        y.wait_revision(x.revision())
        assert x.all_matches()['Open'][0].get('scoredBy'), 'X did not claim the match'
        assert not banner(x), "X's own match shows a claim banner"
        assert banner(y), 'Y shows no banner for a match X holds'
        text = y.page.inner_text(sel('match-claim'))
        assert 'Being scored on' in text and x.page.evaluate('KSMTest.app.cloudSession.clientName') in text, text
        for testid in ('point-white-M', 'point-red-K', 'hansoku-white', 'undo', 'fusen-gachi', 'next-match'):
            assert not enabled(y, testid), f'{testid} is enabled on Y while X holds the match'

        before = points(y)
        y.page.evaluate("KSMTest.app.point('R', 'M')")  # a stale button or shortcut must not get through
        assert points(y) == before and not y.all_matches()['Open'][0].get('rp'), 'Y scored a match X holds'
        assert 'Being scored on' in ''.join(y.page.evaluate('KSMTest.toasts()')), 'no notice that the match is held'

        y.expect_dialog('Take over', accept=True)
        y.click('match-claim-take-over')
        y.wait_idle()
        x.wait_revision(y.revision())
        assert not banner(y) and banner(x), 'after the take over only X should show the banner'
        x.page.evaluate("KSMTest.app.point('W', 'K')")
        assert x.all_matches()['Open'][0].get('wp') == ['M'], 'X scored after it lost the match'
        y.score_point('R', 'K')
        assert y.all_matches()['Open'][0].get('rp') == ['K'], 'Y could not score after taking the match over'

        # the holder went quiet: the claim lapses and X is not held back
        y.wait_idle()
        x.wait_revision(y.revision())
        x.page.evaluate("""() => { const p = KSMTest.app.tournamentPayload(); p.state.allMatches['Open'][0].scoredBy.at -= 10 * 60 * 1000;
            KSMTest.app.applyTournamentPayload(p, false, {source: 'e2e match claim'}); KSMTest.app.renderAll(); }""")
        assert not banner(x), 'a lapsed claim still shows a banner'
        x.score_point('W', 'D')
        assert x.all_matches()['Open'][0].get('wp') == ['M', 'D'] or 'D' in (x.all_matches()['Open'][0].get('wp') or []), 'X could not score after the claim lapsed'

        # a claim ends with its match
        x.next_match(settle=True)
        x.wait_idle()
        y.wait_revision(x.revision())
        done = x.all_matches()['Open'][0]
        assert done.get('done') and not done.get('scoredBy'), f'the finished match still carries a claim: {done.get("scoredBy")}'
        assert not banner(y) and enabled(y, 'point-white-M'), 'Y was held back on a match nobody holds'

        # two devices at the same moment: X's first point is held at the network, Y claims the next match and saves first;
        # X's save meets a conflict and the rebase keeps Y's claim and drops X's point
        x.wait_idle()
        y.wait_idle()
        x.wait_revision(y.revision())
        x.watch_conflicts()
        x.hold_next_save()
        x.score_point('W', 'M')
        x.wait_held_save()
        y.score_point('R', 'K')
        y.wait_idle()
        x.release_save()
        x.wait_idle(timeout=45)
        y.wait_idle(timeout=45)
        time.sleep(1)
        assert x.conflicts() >= 1, 'X met no save conflict, so the rebase was not exercised'
        second = lambda d: d.all_matches()['Open'][1]
        for who, d in (('X', x), ('Y', y)):
            m = second(d)
            assert (m.get('scoredBy') or {}).get('clientId') == y.page.evaluate('KSMTest.app.cloudSession.clientId'), f'{who}: Y does not hold the match: {m.get("scoredBy")}'
            assert m.get('rp') == ['K'] and not m.get('wp'), f'{who}: X\'s point survived the conflict or Y\'s was lost: {m.get("wp")} {m.get("rp")}'
        assert banner(x) and not banner(y), 'after the conflict X should show who holds the match'
        lineup_claim(browser, base, problems)
        assert not problems, f'page errors or failed requests: {problems}'
        browser.close()
    print('match claim: ok')


def lineup_claim(browser, base, problems):
    """#216: the Lineup action writes the claim like scoring; another device then cannot change the lineup."""
    director = KsmApp.open_device(browser, base, 'Director L', problems, tournament_name='Lineup claim')
    tid = director.create_tournament()
    director.configure([{'team': True, 'name': 'Teams', 'format': '3-Person Team', 'tournament': 'Round Robin', 'court': 'A',
                         'teams': [{'team': f'T{n}', 'senpo': f'T{n}S', 'chuken': f'T{n}C', 'taisho': f'T{n}T'} for n in (1, 2)]}])
    director.save_now()
    director.wait_idle()
    div = director.page.evaluate('KSMTest.teamDivisions()')[0]['id']
    x = KsmApp.open_device(browser, base, 'Lineup X', problems, app_path(tid, 'court', 'A'))
    y = KsmApp.open_device(browser, base, 'Lineup Y', problems, app_path(tid, 'court', 'A'))
    for d in (x, y):
        d.wait_generated()
        d.staff_login()
        d.open_court('A')
        d.page.wait_for_selector(sel('court-lineup'), state='visible', timeout=10000)
    first = lambda d: d.all_matches()[div][0]
    x.click('court-lineup')
    x.page.fill(sel('lineup-input-W-senpo'), 'Table Senpo')
    x.click('lineup-save')
    x.wait_for(lambda: first(x)['white'] == 'Table Senpo', message='X changed the lineup')
    assert first(x).get('scoredBy'), 'the Lineup action did not claim the bout'
    x.wait_idle()
    y.wait_revision(x.revision())
    y.page.wait_for_selector(sel('court-lineup'), state='hidden', timeout=10000)
    assert y.page.is_visible(sel('match-claim')), 'Y shows no banner after X changed the lineup'
    y.page.evaluate("KSMTest.app.applyLineup({W: [{position: 'senpo', to: 'Y Senpo'}]})")
    assert first(y)['white'] == 'Table Senpo', 'Y changed a lineup X holds'
    assert 'Being scored on' in ''.join(y.page.evaluate('KSMTest.toasts()')), 'no notice that the match is held'


if __name__ == '__main__':
    main()
