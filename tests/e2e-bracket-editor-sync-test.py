"""Edit Bracket on one device while another scores the same bracket's first match (#118), on the real backend.

  1. The scorekeeper's result is saved first, the director's swap meets it: the director is asked; keeping the other device's
     version keeps the result and the old bracket on every device.
  2. The director's swap is saved first, the scorekeeper's result of the old pairing meets it: no result may end up on a
     match of other players (it is dropped and the scorekeeper is told), and every device and the server agree; the new
     pairing can then be scored.
  3. The same with a swap in the other half of the bracket: the result is kept.
  4. A swap saved with nobody scoring reaches the other device and survives a reload.
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, fetch_record, app_path, sel
from ksm_browser import launch_chromium
from ksm_server import local_worker

DIVS = ['First Open', 'Second Open', 'Third Open', 'Upper Open']
PLACES = 'd => KSMTest.app.state.singleElimComps[d].map(c => c && c.name)'


def slim(matches):
    return [[m['elimNodeId'], m['red'], m['white'], m['wp'], m['rp'], m['done']] for m in matches]


def main():
    problems = []
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        director = KsmApp.open_device(browser, base, 'Director', problems, tournament_name='E2E Paper Draw')
        tid = director.create_tournament()
        director.configure([{'name': d, 'format': 'Single Elimination', 'court': 'A',
                             'entrants': [{'name': f'{d[0]}{i}', 'dojo': f'Dojo {i}', 'seed': '', 'status': 'Checked'} for i in range(1, 5)]} for d in DIVS])
        director.save_now('E2E generate')
        director.wait_idle()
        court = KsmApp.open_device(browser, base, 'Court A', problems, app_path(tid, 'court', 'A'))
        court.wait_generated()
        court.staff_login()
        court.open_court('A')
        director.expect_dialog('Re-apply your change to', accept=False)

        server = lambda: fetch_record(base, tid)['payload']['state']
        places = lambda app, div: app.page.evaluate(PLACES, div)

        def swap(div, a, b):
            director.pools(div)
            director.click('bracket-edit')
            for n in (a, b):
                director.page.locator(f'{sel("bracket-edit-slot")}[data-place="{n}"]').click()
            director.click('bracket-edit-save')

        def score(div):
            court.switch_division(div)
            court.wait_for(lambda: (court.current_match() or {}).get('division') == div, message=f'{div} on Court A')
            court.score_point('W', 'M')
            court.next_match()

        def agree(div):
            for app in (director, court):
                app.wait_idle(timeout=45)
            want = slim(server()['allMatches'][div])
            for app in (director, court):
                app.wait_for(lambda: slim(app.all_matches()[div]) == want, timeout=30, message=f'{app.name} has the server copy of {div}')
            return want

        # 1. The result first.
        div = DIVS[0]
        before = places(director, div)
        director.hold_next_save()
        swap(div, 1, 3)
        director.wait_held_save()
        score(div)
        court.wait_idle()
        assert sum(m['done'] for m in server()['allMatches'][div]) == 1, 'the result was not saved'
        director.release_save()
        director.wait_for_dialogs(1)
        got = agree(div)
        assert sum(x[5] for x in got) == 1, f'the result is lost: {got}'
        assert [c['name'] for c in server()['singleElimComps'][div]] == before == places(director, div), 'the bracket was swapped under a result'

        def score_then_swap(div, a, b):
            before = places(director, div)
            court.switch_division(div)
            court.wait_for(lambda: (court.current_match() or {}).get('division') == div, message=f'{div} on Court A')
            court.wait_idle()
            director.wait_idle()
            court.hold_next_save()
            court.score_point('W', 'M')
            court.next_match()
            court.wait_held_save()
            swap(div, a, b)
            director.wait_idle()
            court.release_save()
            return before, agree(div), [c['name'] for c in server()['singleElimComps'][div]]

        # 2. The swap first, in the match being scored.
        div = DIVS[1]
        before, got, now = score_then_swap(div, 1, 3)
        court.wait_toast(f'Your score in {div} was not saved: the bracket was changed on another device first. '
                         'Check who is in the match now and score it again.')
        assert now == [before[2], before[1], before[0], before[3]], (before, now)
        assert [[x[0], x[1], x[2], x[5]] for x in got] == [['SF1', now[0], now[1], False], ['SF2', now[2], now[3], False], ['F', '', '', False]], got
        assert not any(x[3] or x[4] for x in got), f'a point of the old pairing is on the new one: {got}'
        score(div)
        got = agree(div)
        assert got[0][1:3] == now[:2] and got[0][5] and got[2][1] == now[1], f'the new pairing cannot be scored: {got}'

        # 3. The swap first, in the other half.
        div = DIVS[3]
        before, got, now = score_then_swap(div, 3, 4)
        assert now == [before[0], before[1], before[3], before[2]], (before, now)
        assert got[0][1:3] == before[:2] and got[0][5] and got[2][1] == before[1], f'the result of an unchanged match is lost: {got}'

        # 4. Nobody scoring.
        div = DIVS[2]
        before = places(director, div)
        swap(div, 2, 4)
        agree(div)
        want = [before[0], before[3], before[2], before[1]]
        assert places(court, div) == want == places(director, div)
        director.reload()
        director.wait_generated()
        assert places(director, div) == want, 'the swap did not survive a reload'
        assert not problems, '\n'.join(problems)
        browser.close()
    print('PASS bracket editor sync: a result saved first is kept, no result lands on other players, a swap reaches every device (#118)')


if __name__ == '__main__':
    main()
