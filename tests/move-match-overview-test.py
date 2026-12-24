"""Moving matches from Overview (#13 PR 2): one match, a whole team pairing, the rest of a division, and back.

Offline, one device (moving needs no cloud tournament). Names and selectors: tests/ksm_move.py.
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel
from ksm_browser import launch_chromium
import ksm_move as mv

ELIM, KIDS, SOLO = 'Elim', 'Kids', 'Solo'
ONLY_ONE = 'Court A has this match open. Move it only if it has not begun.'


def entrants(prefix, n):
    return [{'name': f'{prefix} {i:02d}', 'dojo': f'{prefix} Dojo {i:02d}', 'seed': '', 'status': 'Checked'} for i in range(1, n + 1)]


def state_of(app):
    return app.payload()['state']


def moves(app, division):
    return state_of(app).get('matchCourts', {}).get(division, {})


def bout(app, division, node_id):
    return next(m for m in state_of(app)['allMatches'][division] if node_id in (m.get('elimNodeId'), m.get('teamNodeId')))


def device(browser, problems, entries, viewport=None):
    page = browser.new_page(viewport=viewport or {'width': 1280, 'height': 900})
    app = KsmApp.local(page, problems=problems)
    app.expect_dialog('Create Staff password')
    app.configure(entries)
    return app


def toast_starts(app, text):
    app.page.wait_for_function('t => KSMTest.toasts().some(x => x.startsWith(t))', arg=text, timeout=5000)


def one_match_and_back(app):
    assert 'matchCourts' not in state_of(app)
    app.nav('overview')
    for court in 'AB':
        button = mv.move_button(app, court)
        button.wait_for(timeout=5000)
        size, around = button.bounding_box(), mv.card(app, court).bounding_box()
        assert size['height'] >= 44 and size['width'] >= around['width'] * 0.8, (size, around)

    box = mv.open_panel(app, 'A')
    assert not app.page.locator('[role="dialog"]:visible').count(), 'the panel is in the card, not a modal'
    qf2 = bout(app, ELIM, 'QF2')
    text = mv.next_button(box).inner_text()
    assert all(s in text for s in (qf2['white'], qf2['red'], ELIM)), f'the next match is the one after the open one: {text}'
    assert '(6 matches)' in mv.rest_button(box, ELIM).inner_text()
    box.get_by_role('button', name='Close', exact=True).click()
    assert not mv.next_button(box).is_visible()
    assert 'matchCourts' not in state_of(app), 'looking changes nothing'

    box = mv.open_panel(app, 'A')
    mv.next_button(box).click()
    app.wait_toast(f'Moved to Court B: {qf2["white"]} vs {qf2["red"]}')
    assert moves(app, ELIM) == {'elim:QF2': 'B'} and bout(app, ELIM, 'QF2')['court'] == 'B', moves(app, ELIM)

    box = mv.open_panel(app, 'B')
    mv.back_button(box, qf2['white'], qf2['red']).click()
    app.wait_toast(f'Moved to Court A: {qf2["white"]} vs {qf2["red"]}')
    assert moves(app, ELIM) == {'elim:QF2': 'A'} and bout(app, ELIM, 'QF2')['court'] == 'A'


def rest_of_division(app):
    """The rest of a bracket (bouts not ready yet too) and of a pool; the open match stays."""
    box = mv.open_panel(app, 'A')
    mv.rest_button(box, ELIM).click()
    toast_starts(app, 'Moved to Court B')
    matches = state_of(app)['allMatches'][ELIM]
    rest = {mv.key_of(app, m) for m in matches if m.get('elimNodeId') != 'QF1'}
    assert len(rest) == 6 and moves(app, ELIM) == {k: 'B' for k in rest}, moves(app, ELIM)
    assert [m['court'] for m in matches if m.get('elimNodeId') == 'QF1'] == ['A']
    assert {m['court'] for m in matches if m.get('elimNodeId') != 'QF1'} == {'B'}

    pool = state_of(app)['allMatches'][KIDS]
    open_at = state_of(app)['courtState']['B']
    assert open_at['division'] == KIDS, open_at
    box = mv.open_panel(app, 'B')
    mv.rest_button(box, KIDS).click()
    app.wait_for(lambda: len(moves(app, KIDS)) == 3, message=f'the rest of the pool: {moves(app, KIDS)}')
    want = {mv.key_of(app, m): 'A' for i, m in enumerate(pool) if i != open_at['index']}
    want[f'tiebreaks:{pool[0]["pool"]}'] = 'A'
    assert moves(app, KIDS) == want, moves(app, KIDS)
    assert state_of(app)['allMatches'][KIDS][open_at['index']]['court'] == 'B', 'the open match stays'


def team_pairing(browser, problems):
    app = device(browser, problems, [{'team': True, 'format': '3-Person Team', 'tournament': 'Single Elimination', 'teams': 4, 'court': 'A'}])
    team = next(iter(state_of(app)['allMatches']))
    second = bout(app, team, 'SF2')
    box = mv.open_panel(app, 'A')
    text = mv.next_button(box).inner_text()
    assert second['teamWhite'] in text and second['teamRed'] in text, f'the next pairing, not the open one: {text}'
    mv.next_button(box).click()
    app.wait_toast(f'Moved to Court B: {second["teamWhite"]} vs {second["teamRed"]}')
    courts = lambda node: {m['court'] for m in state_of(app)['allMatches'][team] if m.get('teamNodeId') == node}
    assert moves(app, team) == {'team:SF2': 'B'} and courts('SF2') == {'B'} and courts('SF1') == {'A'}, moves(app, team)

    box = mv.open_panel(app, 'B')
    mv.back_button(box, second['teamWhite'], second['teamRed']).click()
    app.wait_for(lambda: courts('SF2') == {'A'}, message='the pairing back')
    box = mv.open_panel(app, 'A')
    mv.rest_button(box, team).click()
    app.wait_for(lambda: moves(app, team).get('team:SF2') == 'B', message='the rest moved')
    assert 'team:SF1' not in moves(app, team) and courts('SF1') == {'A'}, 'the open pairing stays'
    final = [k for k in moves(app, team) if k not in ('team:SF1', 'team:SF2')]
    assert final and all(moves(app, team)[k] == 'B' for k in final), f'the final, which has no teams yet, too: {moves(app, team)}'
    app.page.context.close()


def only_the_open_match(browser, problems):
    """A court whose only unfinished match is the open one asks first; a started one is not offered."""
    app = device(browser, problems, [{'name': SOLO, 'format': 'Single Elimination', 'court': 'A', 'entrants': entrants('Solo', 2)}])
    box = mv.open_panel(app, 'A')
    assert not mv.rest_button(box, SOLO).count(), 'the open match is never part of the rest'
    app.expect_dialog(ONLY_ONE, accept=False)
    mv.next_button(box).click()
    app.wait_for(lambda: ONLY_ONE in app.seen_dialogs, message=f'the question: {app.seen_dialogs}')
    assert 'matchCourts' not in state_of(app), app.seen_dialogs
    app.expect_dialog(ONLY_ONE, accept=True)
    mv.next_button(mv.open_panel(app, 'A')).click()
    app.wait_for(lambda: moves(app, SOLO), message='moved after the confirmation')
    assert [m['court'] for m in state_of(app)['allMatches'][SOLO]] == ['B']

    app.show_screen('score')
    app.open_court('B')
    app.score_point('W', 'M')
    box = mv.open_panel(app, 'B')
    assert not mv.next_button(box).count(), 'a started match is not offered'
    before = state_of(app)
    m = before['allMatches'][SOLO][0]
    assert not mv.back_button(box, m['white'], m['red']).count(), 'nor moved back'
    assert mv.run(app, 'moveMatches', SOLO, [mv.key_of(app, m)], 'A') == {'ok': False, 'reason': mv.STARTED}
    assert state_of(app)['matchCourts'] == before['matchCourts'] and state_of(app)['allMatches'] == before['allMatches']
    app.page.context.close()


def small_screens(browser, problems):
    for width, height in ((768, 1024), (375, 812)):
        app = device(browser, problems, [{'name': ELIM, 'format': 'Single Elimination', 'court': 'A', 'entrants': entrants('Elim', 4)}],
                     viewport={'width': width, 'height': height})
        box = mv.open_panel(app, 'A')
        for button in (mv.next_button(box), mv.rest_button(box, ELIM), box.get_by_role('button', name='Close', exact=True)):
            size = button.bounding_box()
            assert size['height'] >= 44 and size['x'] >= 0 and size['x'] + size['width'] <= width, (width, size)
        mv.next_button(box).click()
        app.wait_for(lambda: moves(app, ELIM) == {'elim:SF2': 'B'}, message=f'moved at {width}px: {moves(app, ELIM)}')
        app.page.context.close()


def undrawn_grand_champion(browser, problems):
    """An undrawn grand champion waits on the court its matches were moved to only when all of them were. #210: a bracket
    stays drawn when Z is reopened: its moved matches stay moved, and the court with only the Final waits for Z."""
    names = ['X', 'Y', 'Z']
    # Two bracket matches moved: the semifinal can start on Court B, so no court waits.
    for fmt, count, cases in (('Round Robin', 3, ((1, ['A']), (3, ['B']))), ('Single Elimination', 2, ((1, ['B']), (2, [])))):
        for moved, waits in cases:
            app = device(browser, problems, [{'name': d, 'format': 'Single Elimination', 'court': 'A', 'entrants': entrants(d, 2)} for d in names])
            app.page.evaluate('KSMTest.app.setDraw({generated:false})')
            gc = app.page.evaluate("([names, format]) => KSMTest.addGrandChampion(names, {court: 'A', name: 'GC', format})", [names, fmt])
            app.page.evaluate('KSMTest.app.generatePools({validated:true})')
            for d in names:
                app.open_court('A')
                app.switch_division(d)
                app.page.evaluate("KSMTest.play([['W', 'M']])")
            st = state_of(app)
            nodes = [f"elim:{x['id']}" for x in st['singleElimNodes'].get(gc, []) if x['left'] and x['right']]
            keys = nodes or [mv.key_of(app, m) for m in st['allMatches'][gc]]
            assert len(keys) == count, keys
            assert mv.run(app, 'moveMatches', gc, keys[-moved:], 'B') == {'ok': True}
            app.open_court('A')
            app.undo()
            if fmt == 'Round Robin':
                app.wait_for(lambda: not state_of(app)['allMatches'].get(gc), message='the grand champion undrawn')
            else:
                app.wait_for(lambda: [c['name'] for c in state_of(app)['singleElimComps'][gc]][2] == '', message='Z\'s place empty again')
                courts = {f"elim:{m['elimNodeId']}": m['court'] for m in state_of(app)['allMatches'][gc]}
                assert courts == {k: 'B' if k in keys[-moved:] else 'A' for k in keys}, courts
            shown = [c for c in 'AB' if 'Waiting for' in app.page.evaluate('c => JSON.stringify(KSMTest.app.courtSummaryFor(c))', c)]
            assert shown == waits, f'{fmt}, {moved} of {count} moved: waits on {shown}, not {waits}'
            app.page.context.close()


def main():
    problems = []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        app = device(browser, problems, [
            {'name': ELIM, 'format': 'Single Elimination', 'court': 'A', 'entrants': entrants('Elim', 8)},
            {'name': KIDS, 'format': 'Round Robin', 'court': 'B', 'entrants': entrants('Kid', 3)},
        ])
        one_match_and_back(app)
        rest_of_division(app)
        app.page.context.close()
        team_pairing(browser, problems)
        only_the_open_match(browser, problems)
        small_screens(browser, problems)
        undrawn_grand_champion(browser, problems)
        assert not problems, '\n'.join(problems)
        browser.close()
    print('PASS Overview moves a match, a pairing or the rest of a division to the other court and back')


if __name__ == '__main__':
    main()
