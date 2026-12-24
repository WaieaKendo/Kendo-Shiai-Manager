"""A court per match (#13): moved pool tiebreaks that are made again (Undo, Next Match) are on their moved court from the
start, and an Undo of a point never moves a match that is being scored. When the tie is then between other players, the old
move is forgotten. Offline, one device: a pool of 5 on Court A, whose last match decides who is tied.
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp
from ksm_browser import launch_chromium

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

        assert not problems, '\n'.join(problems)
        browser.close()
    print('PASS moved tiebreaks made again are on their court from the start, a point undone moves nothing, another tie starts unmoved')


if __name__ == '__main__':
    main()
