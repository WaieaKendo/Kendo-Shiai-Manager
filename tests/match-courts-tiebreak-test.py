"""A court per match (#13): moved pool tiebreaks that are made again (Undo, Next Match) are on their moved court from the
start, and an Undo of a point never moves a match that is being scored. When the tie is then between other players, the old
move is forgotten. An Undo or Redo of the Next Match that forgot it changes only those entries: a move made since stays.
Offline, one device: pools on Court A, whose last match decides who is tied.
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp
from ksm_browser import launch_chromium
import ksm_move as mv

DIV = 'P'


def state_of(app):
    return app.payload()['state']


def tiebreaks(app):
    return [m for m in state_of(app)['allMatches'][DIV] if m.get('tiebreak')]


def pairs(app):
    return {frozenset((m['white'], m['red'])) for m in tiebreaks(app)}


def courts(app):
    return [m['court'] for m in tiebreaks(app)]


def show(app, court):
    app.show_screen('score')
    app.open_court(court)
    app.switch_division(DIV)


def play_pool(app, beats):
    """Plays every open pool match; `beats` maps a pair to its winner (else the lower number wins)."""
    for _ in range(20):
        s = state_of(app)
        cs = s['courtState']['A']
        m = s['allMatches'][DIV][cs['index']]
        if m.get('tiebreak') or m.get('championship'):
            return
        winner = beats.get(frozenset((m['white'], m['red'])), min(m['white'], m['red']))
        if not (m['wp'] or m['rp']):
            app.score_point('W' if m['white'] == winner else 'R', 'M')
        app.next_match(settle=True)
        if tiebreaks(app):
            return
    raise AssertionError('no tiebreak was made')


def move_all(app):
    reason = app.page.evaluate("""d => { const a = KSMTest.app; return a.ksmSetMatchCourts(d,
      KSMTest.payload().state.allMatches[d].filter(m => m.tiebreak).map(a.matchCourtKey), 'B'); }""", DIV)
    assert not reason, reason
    assert set(courts(app)) == {'B'}, courts(app)


def moves(app):
    return state_of(app).get('matchCourts', {}).get(DIV, {})


def move(app, key, court):
    reason = app.page.evaluate('([d, k, c]) => KSMTest.app.ksmSetMatchCourts(d, [k], c)', [DIV, key, court])
    assert not reason, reason


def key_of(app, bout):
    return app.page.evaluate('m => KSMTest.app.matchCourtKey(m)', bout)


def another_tie(app, size, beats):
    """A tie whose matches are moved to Court B, then taken back; the last match won by the other player makes another tie."""
    app.configure([{'name': DIV, 'format': 'Round Robin', 'court': 'A', 'entrants': [
        {'name': f'P{i}', 'dojo': f'D{i}', 'seed': '', 'status': 'Checked'} for i in range(1, size + 1)]}])
    show(app, 'A')
    play_pool(app, beats(state_of(app)))
    first = pairs(app)
    move_all(app)
    old = moves(app)
    show(app, 'A')
    app.undo()
    app.wait_for(lambda: not tiebreaks(app), message='the tiebreaks taken back')
    last = state_of(app)['allMatches'][DIV][state_of(app)['courtState']['A']['index']]
    app.undo()
    app.score_point('W' if last['white'] == max(last['white'], last['red']) else 'R', 'M')
    app.next_match(settle=True)
    app.wait_for(lambda: tiebreaks(app), message='another tie')
    assert pairs(app) != first and not moves(app), (pairs(app), moves(app))
    return old


def undo_redo(app):
    app.undo()
    app.wait_for(lambda: not tiebreaks(app), message='the other tie taken back')
    undone = moves(app)
    app.redo()
    app.wait_for(lambda: tiebreaks(app), message='the other tie again')
    return undone


def later_moves(app):
    # A match of the division moved after that Next Match stays there through its Undo, Next Match again, Undo and Redo.
    def beats(s):
        q = sorted(x['name'] for x in s['pools'][DIV][0]['players'])
        return {frozenset((q[0], q[2])): q[2]}
    old = another_tie(app, 8, beats)
    final = lambda: [m for m in state_of(app)['allMatches'][DIV] if m.get('championship')][-1]
    key = key_of(app, final())
    move(app, key, 'B')
    app.undo()
    app.wait_for(lambda: not tiebreaks(app), message='the other tie taken back')
    assert moves(app) == {**old, key: 'B'}, f'the Undo: {moves(app)}'
    app.next_match(settle=True)
    app.wait_for(lambda: tiebreaks(app), message='the other tie again')
    assert moves(app) == {key: 'B'} and final()['court'] == 'B', (moves(app), final()['court'])
    assert undo_redo(app) == {**old, key: 'B'}, 'the second Undo'
    assert moves(app) == {key: 'B'} and final()['court'] == 'B', (moves(app), final()['court'])

    # The new tiebreak itself moved, on a key the old tie had too: Undo and Redo, twice, keep it.
    old = another_tie(app, 4, lambda s: {frozenset(('P1', 'P3')): 'P3'})
    key = key_of(app, tiebreaks(app)[0])
    assert key in old, (key, old)
    move(app, key, 'B')
    for _ in range(2):
        assert undo_redo(app) == old, 'the Undo gives the old moves back'
        assert moves(app) == {key: 'B'} and courts(app) == ['B'], (moves(app), courts(app))
    # And on a court the old tie was not on.
    old = another_tie(app, 4, lambda s: {frozenset(('P1', 'P3')): 'P3'})
    move(app, key, 'A')
    assert undo_redo(app) == {**old, key: 'A'}, 'the later move wins over the old one'
    assert moves(app) == {key: 'A'} and courts(app) == ['A'], (moves(app), courts(app))


def moved_rest(browser, problems):
    """#13 PR 2: tiebreaks that do not exist when the rest of a division is moved are made on the new court."""
    def device():
        page = browser.new_page(viewport={'width': 1280, 'height': 900})
        page.on('dialog', lambda d: d.dismiss() if d.message.startswith('Create Staff password') else d.accept())
        page.on('pageerror', lambda e: problems.append(str(e)))
        return KsmApp.local(page)

    def move_rest(app, division):
        app.nav('overview')
        box = mv.card(app, 'A')
        mv.move_button(app, 'A').click(timeout=5000)
        mv.rest_button(box, division).click()
        app.wait_for(lambda: state_of(app).get('matchCourts', {}).get(division), message='the rest moved')

    def play(app, court, winner):
        m = app.page.evaluate('c => KSMTest.prepareCourt(c)', court)
        assert m, f'nothing to play on Court {court}'
        side = winner(m)
        app.page.evaluate('p => KSMTest.play(p)', [[side, 'M']] if side else [])

    # A pool of three, level: every tiebreak is new, and on Court B. The open match was played on A.
    app = device()
    app.configure([{'name': DIV, 'format': 'Round Robin', 'court': 'A', 'entrants': [
        {'name': f'P{i}', 'dojo': f'D{i}', 'seed': '', 'status': 'Checked'} for i in range(1, 4)]}])
    move_rest(app, DIV)
    pool = state_of(app)['allMatches'][DIV][0]['pool']
    assert moves(app)[f'tiebreaks:{pool}'] == 'B', moves(app)
    beats = {frozenset(('P1', 'P3')): 'P3'}
    circle = lambda m: 'W' if m['white'] == beats.get(frozenset((m['white'], m['red'])), min(m['white'], m['red'])) else 'R'
    for court in ('A', 'B', 'B'):
        play(app, court, circle)
    assert len(tiebreaks(app)) == 3 and set(courts(app)) == {'B'}, tiebreaks(app)
    assert [m['court'] for m in state_of(app)['allMatches'][DIV] if not m.get('tiebreak')].count('A') == 1
    app.page.context.close()

    # A team round robin: the open pairing stays on A, the daihyosen made at the end is on B.
    app = device()
    app.configure([{'team': True, 'format': '3-Person Team', 'tournament': 'Round Robin', 'teams': 3, 'court': 'A'}])
    team = next(iter(state_of(app)['allMatches']))
    move_rest(app, team)
    wins = {frozenset(('Team A', 'Team B')): 'Team A', frozenset(('Team B', 'Team C')): 'Team B', frozenset(('Team A', 'Team C')): 'Team C'}
    def senpo(m):
        if m['position'] != 'Senpo':
            return None
        return 'W' if wins[frozenset((m['teamWhite'], m['teamRed']))] == m['teamWhite'] else 'R'
    for court in 'AAABBBBBB':
        play(app, court, senpo)
    made = [m for m in state_of(app)['allMatches'][team] if m.get('roundRobinTiebreak')]
    assert made and {m['court'] for m in made} == {'B'}, made
    app.page.context.close()


def moved_rest_back(browser, problems):
    """Decisions 2 and 3 of #13 PR 2: with the rest moved back, later tiebreaks are on the pool's own court again, and the
    other court no longer lists the division."""
    page = browser.new_page(viewport={'width': 1280, 'height': 900})
    page.on('dialog', lambda d: d.dismiss() if d.message.startswith('Create Staff password') else d.accept())
    page.on('pageerror', lambda e: problems.append(str(e)))
    app = KsmApp.local(page)
    app.configure([{'name': DIV, 'format': 'Round Robin', 'court': 'A', 'entrants': [
        {'name': f'P{i}', 'dojo': f'D{i}', 'seed': '', 'status': 'Checked'} for i in range(1, 4)]}])
    listed = lambda: DIV in page.evaluate("KSMTest.app.ksmCourtDivisionList('B')")
    assert not listed()
    mv.rest_button(mv.open_panel(app, 'A'), DIV).click()
    app.wait_for(lambda: len(moves(app)) == 3, message='the rest moved')
    marker = next(k for k in moves(app) if k.startswith('tiebreaks:'))
    assert moves(app)[marker] == 'B' and listed(), moves(app)
    rest = [m for m in state_of(app)['allMatches'][DIV] if m['court'] == 'B']
    assert len(rest) == 2, rest
    for i, m in enumerate(rest):
        mv.back_button(mv.open_panel(app, 'B'), m['white'], m['red']).click()
        app.wait_for(lambda: moves(app)[key_of(app, m)] == 'A', message='moved back')
        assert moves(app)[marker] == ('A' if i else 'B'), f'after {i + 1} back: {moves(app)}'
    assert not listed(), 'Court B still lists a division with nothing on it'
    show(app, 'A')
    play_pool(app, {frozenset(('P1', 'P3')): 'P3'})
    assert len(tiebreaks(app)) == 3 and set(courts(app)) == {'A'}, tiebreaks(app)
    app.page.context.close()


def main():
    problems = []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        page = browser.new_page(viewport={'width': 1280, 'height': 900})
        page.on('dialog', lambda d: d.dismiss() if d.message.startswith('Create Staff password') else d.accept())
        page.on('pageerror', lambda e: problems.append(str(e)))
        app = KsmApp.local(page)
        app.configure([{'name': DIV, 'format': 'Round Robin', 'court': 'A', 'entrants': [
            {'name': f'P{i}', 'dojo': f'D{i}', 'seed': '', 'status': 'Checked'} for i in range(1, 4)]}])
        show(app, 'A')
        play_pool(app, {frozenset(('P1', 'P3')): 'P3'})
        made = pairs(app)
        assert len(made) == 3 and set(courts(app)) == {'A'}, tiebreaks(app)
        move_all(app)
        show(app, 'A')
        app.undo()
        app.wait_for(lambda: not tiebreaks(app), message='the tiebreaks taken back')
        app.next_match(settle=True)
        app.wait_for(lambda: tiebreaks(app), message='the tiebreaks again')
        assert pairs(app) == made and set(courts(app)) == {'B'}, f'made again on {courts(app)}, not on their moved court'

        # Scored on their court: one point undone moves nothing.
        show(app, 'B')
        app.score_point('W', 'M')
        app.score_point('R', 'K')
        before = [(m['white'], m['red'], m['court']) for m in tiebreaks(app)]
        on = state_of(app)['courtState']['B']
        app.undo()
        app.wait_for(lambda: not any(m['rp'] for m in tiebreaks(app)), message='the point undone')
        assert [(m['white'], m['red'], m['court']) for m in tiebreaks(app)] == before, tiebreaks(app)
        assert state_of(app)['courtState']['B'] == on, state_of(app)['courtState']

        # Even a file whose map and matches disagree: an Undo leaves a match that is being scored where it is.
        payload = app.payload()
        for m in payload['state']['allMatches'][DIV]:
            if m.get('tiebreak'):
                m['court'] = 'A'
        app.apply_live_update(payload)
        assert set(courts(app)) == {'A'}, courts(app)
        app.undo()
        app.wait_for(lambda: not any(m['wp'] for m in tiebreaks(app)), message='both points undone')
        assert set(courts(app)) == {'A'}, f'the Undo moved the matches: {courts(app)}'

        # The tie is made again between other players: the old move does not follow them.
        app.configure([{'name': DIV, 'format': 'Round Robin', 'court': 'A', 'entrants': [
            {'name': f'P{i}', 'dojo': f'D{i}', 'seed': '', 'status': 'Checked'} for i in range(1, 5)]}])
        show(app, 'A')
        # P1 beats P2, P2 beats P3, P3 beats P1 and all beat P4 but one: who loses to P4 last decides the tie.
        loop = {frozenset(('P1', 'P3')): 'P3'}
        play_pool(app, loop)
        first = pairs(app)
        assert first == {frozenset(x) for x in (('P1', 'P2'), ('P2', 'P3'), ('P1', 'P3'))}, first
        move_all(app)
        show(app, 'A')
        app.undo()
        app.wait_for(lambda: not tiebreaks(app), message='the tiebreaks taken back')
        last = state_of(app)['allMatches'][DIV][state_of(app)['courtState']['A']['index']]
        app.undo()  # its point
        winner = max(last['white'], last['red'])
        app.score_point('W' if last['white'] == winner else 'R', 'M')
        app.next_match(settle=True)
        app.wait_for(lambda: tiebreaks(app), message='another tie')
        second = pairs(app)
        assert second != first, second
        assert set(courts(app)) == {'A'}, f'the old move was put on another tie: {[(m["white"], m["red"], m["court"]) for m in tiebreaks(app)]}'
        assert not (state_of(app)['matchCourts'].get(DIV) or {}), state_of(app)['matchCourts']
        # Undo and Redo of that Next Match: the same.
        app.undo()
        app.wait_for(lambda: not tiebreaks(app), message='taken back')
        app.redo()
        app.wait_for(lambda: tiebreaks(app), message='made again')
        assert pairs(app) == second and set(courts(app)) == {'A'}, tiebreaks(app)

        later_moves(app)
        moved_rest(browser, problems)
        moved_rest_back(browser, problems)

        assert not problems, '\n'.join(problems)
        browser.close()
    print('PASS moved tiebreaks made again are on their court from the start, a point undone moves nothing, another tie starts unmoved, Undo/Redo keep the moves made since')


if __name__ == '__main__':
    main()
