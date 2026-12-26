"""Undo of a Lineup must not overwrite the lineup another device set meanwhile (#299).

Court A's scorekeeper changes a pairing's lineup, and the director moves the pairing to Court B. The Lineup is still on Court A's
Undo list. Team matches and kachinuki:
  1. Nothing else happened: Undo on Court A works.
  2. Court B then set its own lineup: Undo on Court A is refused with "Lineup not applied: ..." (the teams named), no name changes,
     also after a reload.
  1b. A roster edit of the opponent's player reaches the bout between Undo and Redo: the next Undo still works.
  3. Court A was offline when it pressed Undo, and Court B's lineup was saved first: Court B's stays.
  4. Court B started the pairing: Undo is refused.
A Lineup holds its match for a few minutes, so the director's and Court B's clocks are put four minutes ahead: for them Court A's
hold has ended.

    .venv/bin/python tests/lineup-undo-guard-test.py
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel, fetch_record, app_path
from ksm_browser import launch_chromium
from ksm_server import local_worker
import ksm_move as mv

CLOCK_AHEAD = 'const now = Date.now.bind(Date); Date.now = () => now() + 4 * 60 * 1000;'
AHEAD = {'before_load': lambda page: page.add_init_script(CLOCK_AHEAD)}
rr_team = lambda n: {'team': f'T{n}', 'senpo': f'T{n}S', 'chuken': f'T{n}C', 'taisho': f'T{n}T'}


def white_names(all_matches, div, pair):
    bouts = [m for m in all_matches[div] if m.get('teamPair') == pair]
    return [m['white'] for m in bouts] if bouts[0]['type'] == 'teamPosition' else bouts[0]['lineupW']


def lineup(app, **slots):
    app.click('court-lineup')
    app.page.wait_for_selector(sel('lineup-dialog'), state='visible')
    for slot, name in slots.items():
        app.page.fill(sel(f'lineup-input-W-{slot}'), name)
    app.click('lineup-save')
    app.page.wait_for_selector(sel('lineup-dialog'), state='hidden')


def go_to(b, div, pair):
    """Court B opens the pairing moved to it."""
    moved = lambda: next(m for m in b.all_matches()[div] if m['teamPair'] == pair)
    b.wait_for(lambda: moved()['court'] == 'B', message='the move reaches Court B')
    b.wait_idle()
    result = mv.run(b, 'goToMovedMatch', div, mv.key_of(b, moved()))
    assert result == {'ok': True}, result
    b.page.wait_for_selector(sel('court-lineup'), state='visible', timeout=10000)


def case(browser, base, problems, fmt):
    director = KsmApp.open_device(browser, base, f'Director {fmt}', problems, tournament_name=f'Lineup Undo {fmt}', **AHEAD)
    tid = director.create_tournament()
    director.configure([{'team': True, 'name': 'Team RR', 'format': fmt, 'tournament': 'Round Robin', 'court': 'A',
                         'teams': [rr_team(n) for n in (1, 2, 3)]}])
    director.save_now(); director.wait_idle()
    div = director.page.evaluate('KSMTest.teamDivisions()')[0]['id']
    a = KsmApp.open_device(browser, base, f'Court A {fmt}', problems, app_path(tid, 'court', 'A'))
    b = KsmApp.open_device(browser, base, f'Court B {fmt}', problems, app_path(tid, 'court', 'B'), **AHEAD)
    for d, court in ((a, 'A'), (b, 'B')):
        d.wait_generated(); d.staff_login(); d.open_court(court)
    a.page.wait_for_selector(sel('court-lineup'), state='visible', timeout=10000)
    first = a.all_matches()[div][0]
    pair, key = first['teamPair'], mv.key_of(director, first)
    named = f"{first['teamWhite']} vs {first['teamRed']}"
    here = lambda d: white_names(d.all_matches(), div, pair)
    saved = lambda: white_names(fetch_record(base, tid)['payload']['state']['allMatches'], div, pair)
    roster = here(a)

    def everywhere(expected, message):
        for d in (director, a, b):
            d.wait_for(lambda: here(d) == expected, message=f'{fmt}, {message} ({d.name})')
        a.wait_for(lambda: saved() == expected, message=f'{fmt}, {message} (server)')
        for d in (director, a, b):
            d.wait_idle()

    def undo_refused(expected, reason, message):
        a.undo()
        a.page.wait_for_timeout(300)
        assert here(a) == expected, f'{fmt}, {message}: Undo changed the lineup to {here(a)}, expected {expected}'
        assert 'Lineup not applied: ' in a.toast() and reason in a.toast() and named in a.toast(), f'{fmt}, {message}: not told: {a.toast()!r}'
        a.wait_idle()
        assert saved() == expected, f'{fmt}, {message}: the server has {saved()}, expected {expected}'

    # 1. moved, and nothing else: Undo works
    lineup(a, senpo='A One')
    everywhere(['A One', *roster[1:]], 'Court A\'s lineup')
    assert mv.run(director, 'moveMatches', div, [key], 'B') == {'ok': True}
    director.wait_idle()
    go_to(b, div, pair)
    a.wait_for(lambda: next(m for m in a.all_matches()[div] if m['teamPair'] == pair)['court'] == 'B', message='the move reaches Court A')
    a.undo()
    everywhere(roster, 'Undo with nothing else changed')
    a.redo()
    everywhere(['A One', *roster[1:]], 'and its Redo')

    # 1b. a roster edit between Undo and Redo is no lineup of another device
    if fmt != 'Kachinuki':  # (its lists: lineup-sync-guard-test.mjs)
        a.undo()
        everywhere(roster, 'Undo before the roster edit')
        reds = lambda: [m['red'] for m in a.all_matches()[div] if m['teamPair'] == pair]
        director.nav('registration'); director.click('reg-tab-team')
        field = director.page.locator(sel('team-card')).nth(int(first['teamRed'][1:]) - 1).locator(sel('team-member-senpo'))
        field.fill('Roster New'); field.press('Tab')
        director.nav('overview')  # an open field holds updates back
        a.wait_for(lambda: reds()[0] == 'Roster New', message='the roster edit reaches Court A'); a.wait_idle()
        a.redo()
        everywhere(['A One', *roster[1:]], 'Redo after the roster edit')
        a.undo()
        everywhere(roster, 'Undo after the roster edit')
        a.redo()
        everywhere(['A One', *roster[1:]], 'Redo again')

    # 2. Court B sets its own
    lineup(b, senpo='B One', chuken='B Two')
    theirs = ['B One', 'B Two', roster[2]]
    everywhere(theirs, 'Court B\'s lineup')
    undo_refused(theirs, 'another device changed', '2')
    a.reload(); a.wait_generated(); a.open_court('A')
    undo_refused(theirs, 'another device changed', '2 after a reload')

    # 4. Court B starts the pairing
    b.score_point('W', 'M'); b.wait_idle()
    a.wait_for(lambda: any(m.get('wp') == ['M'] for m in a.all_matches()[div]), message='the point reaches Court A')
    undo_refused(theirs, 'has started', '4')
    for d in (director, a, b):
        d.close()
    print(f'PASS {fmt}: Undo of a Lineup leaves another court\'s lineup alone')


def offline_case(browser, base, problems):
    """Court A undoes its Lineup offline, before it knows of Court B's."""
    director = KsmApp.open_device(browser, base, 'Director offline', problems, tournament_name='Lineup Undo offline', **AHEAD)
    tid = director.create_tournament()
    director.configure([{'team': True, 'name': 'Team RR', 'format': '3-Person Team', 'tournament': 'Round Robin', 'court': 'A',
                         'teams': [rr_team(n) for n in (1, 2, 3)]}])
    director.save_now(); director.wait_idle()
    div = director.page.evaluate('KSMTest.teamDivisions()')[0]['id']
    a = KsmApp.open_device(browser, base, 'Court A offline', problems, app_path(tid, 'court', 'A'))
    b = KsmApp.open_device(browser, base, 'Court B offline', problems, app_path(tid, 'court', 'B'), **AHEAD)
    for d, court in ((a, 'A'), (b, 'B')):
        d.wait_generated(); d.staff_login(); d.open_court(court)
    a.page.wait_for_selector(sel('court-lineup'), state='visible', timeout=10000)
    first = a.all_matches()[div][0]
    pair = first['teamPair']
    here = lambda d: white_names(d.all_matches(), div, pair)
    lineup(a, senpo='A One'); a.wait_idle()
    director.wait_for(lambda: here(director)[0] == 'A One', message='the lineup reaches the director')
    assert mv.run(director, 'moveMatches', div, [mv.key_of(director, first)], 'B') == {'ok': True}
    director.wait_idle()
    go_to(b, div, pair)
    a.wait_for(lambda: next(m for m in a.all_matches()[div] if m['teamPair'] == pair)['court'] == 'B', message='the move reaches Court A')
    a.wait_idle()
    a.page.context.set_offline(True)
    a.undo()
    assert here(a)[0] == first['white'], here(a)
    lineup(b, senpo='B One'); b.wait_idle()
    a.page.context.set_offline(False)
    for d in (a, b, director):
        d.wait_for(lambda: here(d)[0] == 'B One', message=f'Court B\'s lineup stays ({d.name})')
    a.wait_idle()
    assert white_names(fetch_record(base, tid)['payload']['state']['allMatches'], div, pair)[0] == 'B One'
    for d in (director, a, b):
        d.close()
    print('PASS an Undo made offline leaves another court\'s lineup alone')


def main():
    problems = []
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        case(browser, base, problems, '3-Person Team')
        case(browser, base, problems, 'Kachinuki')
        offline_case(browser, base, problems)
        browser.close()
    assert not problems, problems


if __name__ == '__main__':
    main()
