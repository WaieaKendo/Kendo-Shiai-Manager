"""#210 PR 3: a grand champion pool of winners is drawn when the tournament is generated, one place per division in Setup
order, "Winner of <division>" until that division is decided.

Every case runs even when an earlier one fails; the failures are listed at the end. The helpers are
grand-champion-test.py's and grand-champion-courts-test.py's (this file is its own, so each stays within the suite's time
limit per file). The rules without a screen are in tests/engine/grand-champion.test.mjs, and offline scores in
tests/match-courts-rebase-test.mjs.
"""
import importlib.util
import json
import traceback
from pathlib import Path

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, app_path, sel, fetch_record, put_record
from ksm_browser import launch_chromium
from ksm_server import local_worker


def _load(name, file):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).resolve().parent / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


courts = _load('grand_champion_courts', 'grand-champion-courts-test.py')
gct, on_court = courts.gct, courts.on_court
ON_A, FOUR, division, local_app = gct.ON_A, gct.FOUR, gct.division, gct.local_app
decide, reopen, gc_matches, status, choose, open_decision = gct.decide, gct.reopen, gct.gc_matches, gct.status, gct.choose, gct.open_decision
shows, texts, court_card = gct.shows, gct.texts, gct.court_card

DRAG_JS = _load('pool_edit_safety', 'pool-edit-safety-test.py').DRAG_JS
SOURCES = ['Open', 'Women', 'Masters']
# Not the order their winners' names and dojos would give.
SETUP_ORDER = ['Masters', 'Women', 'Open']
ORDER = [('A', 'B'), ('C', 'B'), ('C', 'A')]  # a pool of three: [white, red] by slot


def pool_gc(app, sources, court='B', name='Champions'):
    gc = app.page.evaluate("([s,court,name])=>KSMTest.addGrandChampion(s,{court,name,format:'Round Robin'})", [sources, court, name])
    app.page.evaluate('KSMTest.app.generatePools({validated:true})')
    return gc


def drawn_gc(app, sources, court='B'):
    gc = pool_gc(app, sources, court)
    assert players(app, gc), 'not drawn at generation'
    return gc


def players(app, gc):
    """[(source, name, slot)] of the pool's places."""
    pools = app.page.evaluate('id=>KSMTest.payload().state.pools?.[id]||[]', gc)
    return [(x.get('winnerOf'), x['name'], x.get('poolSlot')) for p in pools for x in p['players']]


def places(sources, **winners):
    return [(s, winners.get(s, ''), 'ABCDE'[i]) for i, s in enumerate(sources)]


def saved(app, gc):
    return app.page.evaluate('id=>KSMTest.payload().state.allMatches[id]||[]', gc)


def order(matches):
    return [(m['whitePoolSlot'], m['redPoolSlot']) for m in matches]


def pair(m):
    return [m['white'], m['red']]


def by_slots(app, gc, two):
    return next(m for m in saved(app, gc) if not m.get('tiebreak') and {m['whitePoolSlot'], m['redPoolSlot']} == set(two))


def play_pool(app, court, beats):
    """Court `court` plays its ready grand champion match; `beats`: {'AB': winning slot}."""
    got = app.page.evaluate("""([c,beats])=>{const m=KSMTest.prepareCourt(c);if(!m||!String(m.division).startsWith('gc:'))return m?m.division:null;
      const k=[m.whitePoolSlot,m.redPoolSlot].sort().join('');KSMTest.play([[beats[k]===m.whitePoolSlot?'W':'R','M']]);return true;}""", [court, beats])
    assert got is True, f'Court {court} has no grand champion match to play: {got}'


def pool_names(app, gc):
    """The player names on the Pools screen."""
    app.nav('registration')
    app.page.evaluate("d=>{KSMTest.app.regTab('pools');const s=document.getElementById('poolDiv');s.value=d;KSMTest.app.renderPools();}", gc)
    app.page.wait_for_selector(sel('pool-player'), timeout=5000)
    return app.page.locator(sel('pool-player')).all_text_contents()


def printed(app, gc):
    """The printed sheet: the pool's names, and [white, red] per match."""
    return app.page.evaluate("""id => { const d = new DOMParser().parseFromString(KSMTest.app.printDivisionSheet(id), 'text/html');
      return [[...d.querySelectorAll('[data-testid=print-pool-player] .print-name')].map(e => e.textContent),
        [...d.querySelectorAll('.print-match')].map(m => ['.print-white', '.print-red'].map(s => m.querySelector(s + ' .print-name').textContent))]; }""", gc)


def drawn_and_filled_case(browser, base, problems):
    """Drawn at generation, filled place by place, never redrawn or reordered; awards only once the pool is complete."""
    app = local_app(browser, ON_A, problems)
    page = app.page
    gc = pool_gc(app, SETUP_ORDER)
    assert players(app, gc) == places(SETUP_ORDER), f'not drawn at generation: {players(app, gc)}'
    assert order(saved(app, gc)) == ORDER and all(pair(m) == ['', ''] for m in saved(app, gc)), saved(app, gc)
    assert page.evaluate("KSMTest.prepareCourt('B')") is None, 'a court opened a match of two waiting places'
    assert status(app) == 'On Court B. Waiting for Masters, Women, Open', status(app)
    for control in ('grand-champion-court', 'grand-champion-enabled', 'grand-champion-format'):
        assert not page.locator(sel(control)).is_disabled(), f'{control} is locked before the first point'

    masters = decide(app, 'Masters')
    assert players(app, gc) == places(SETUP_ORDER, Masters=masters), players(app, gc)
    assert [pair(m) for m in saved(app, gc)] == [[masters, ''], ['', ''], ['', masters]], saved(app, gc)
    assert page.evaluate("KSMTest.prepareCourt('B')") is None, 'a court opened a match with one player'
    open_ = decide(app, 'Open')  # slots A and C: the third match is ready first
    assert [pair(m) for m in saved(app, gc)] == [[masters, ''], [open_, ''], [open_, masters]] and order(saved(app, gc)) == ORDER, saved(app, gc)
    got = page.evaluate("()=>{const m=KSMTest.prepareCourt('B');return m&&[m.whitePoolSlot,m.redPoolSlot]}")
    assert got == ['C', 'A'], f'the court is not on the match whose players are known: {got}'
    reopen(app, 'Open')
    assert players(app, gc) == places(SETUP_ORDER, Masters=masters), f'the reopened place keeps its player: {players(app, gc)}'
    open_ = decide(app, 'Open'); women = decide(app, 'Women')
    assert players(app, gc) == places(SETUP_ORDER, Masters=masters, Women=women, Open=open_), players(app, gc)
    assert order(saved(app, gc)) == ORDER, saved(app, gc)

    page.evaluate("id=>KSMTest.updateGrandChampion(id,{awardMode:'top2'})", gc)
    for _ in range(2):
        play_pool(app, 'B', {'AB': 'A', 'BC': 'C', 'AC': 'C'})
    state = app.final_state()[gc]
    assert not state['complete'] and not state['placements'] and not any(m.get('tiebreak') for m in saved(app, gc)), state
    play_pool(app, 'B', {'AB': 'A', 'BC': 'C', 'AC': 'C'})
    assert app.final_state()[gc]['placements'] == [{'place': 'Grand Champion', 'name': open_}, {'place': 'Runner-up', 'name': masters}], app.final_state()[gc]
    app.page.close()


def setup_redraw_case(browser, base, problems):
    """Editable until the first match starts: sources, order and format draw again, the name and awards do not."""
    app = local_app(browser, FOUR, problems)
    page = app.page
    names = [d['name'] for d in FOUR]
    gc = pool_gc(app, names[:3])
    assert players(app, gc) == places(names[:3]), players(app, gc)
    update = lambda patch: page.evaluate('([id,p])=>KSMTest.updateGrandChampion(id,p)', [gc, patch])
    before = saved(app, gc)
    assert update({'name': 'Kings', 'awardMode': 'top2'}) is None and saved(app, gc) == before, 'the name or awards redrew the pool'
    for sources in (names, [names[2], names[0], names[1]], names[:3]):
        assert update({'sources': sources}) is None
        assert players(app, gc) == places(sources) and len(saved(app, gc)) == len(sources) * (len(sources) - 1) // 2, players(app, gc)
    assert update({'court': 'A'}) is None
    assert {m['court'] for m in saved(app, gc)} == {'A'} and players(app, gc) == places(names[:3]), saved(app, gc)
    assert update({'format': 'Single Elimination'}) is None
    comps = page.evaluate('id=>(KSMTest.payload().state.singleElimComps?.[id]||[]).map(c=>c.winnerOf)', gc)
    assert comps == names[:3] and not players(app, gc) and len(saved(app, gc)) == 2, (comps, players(app, gc))
    assert update({'format': 'Round Robin'}) is None
    assert players(app, gc) == places(names[:3]) and len(saved(app, gc)) == 3, players(app, gc)
    assert not page.evaluate('id=>KSMTest.payload().state.singleElimComps?.[id]||null', gc), 'the bracket was left behind'
    assert page.evaluate('id=>KSMTest.removeGrandChampion(id)', gc) and not saved(app, gc) and not players(app, gc), 'not removed'
    gc = pool_gc(app, names[:3])
    for d in names[:3]:
        decide(app, d)
    play_pool(app, 'B', {'AB': 'A'})
    assert update({'court': 'A'}) is not None and update({'sources': names}) is not None and update({'format': 'Single Elimination'}) is not None
    assert not page.evaluate('id=>KSMTest.removeGrandChampion(id)', gc), 'removed after the first point'
    app.page.close()


def labels_case(browser, base, problems):
    """"Winner of X" and "Waiting for X" on Setup, Overview, Live Scores, TV, court and queue, Pools and print."""
    app = local_app(browser, ON_A, problems, query='?court=B')  # its TV shows Court B
    page = app.page
    gc = pool_gc(app, SOURCES)
    decide(app, 'Open', 'Aki')
    reason = 'Waiting for Women'
    assert status(app) == 'On Court B. Waiting for Women, Masters', status(app)
    shows(app, court_card(app, 'B'), reason, 'Overview')
    shows(app, court_card(app, 'B'), 'Winner of Women', 'Overview')
    app.show_screen('public')
    card = page.locator(f'#public {sel("live-court-B")}')
    for text in ('Waiting for the next match', reason):
        shows(app, card, text, 'Live Scores', visible=False)
    page.evaluate("()=>{KSMTest.app.setPublicCourt('B');KSMTest.renderTv();}")
    page.wait_for_selector(sel('tv-waiting'), state='attached', timeout=5000)
    assert page.locator(sel('tv-waiting-reason')).text_content() == reason
    cards = page.locator(sel('tv-upcoming-card')).evaluate_all(
        "els=>els.map(e=>['tv-upcoming-white','tv-upcoming-red'].map(id=>e.querySelector(`[data-testid=${id}]`)?.textContent))")
    assert cards == [['Aki', 'Winner of Women'], ['Winner of Masters', 'Winner of Women']], f'TV upcoming matches: {cards}'
    app.open_court('B')
    shows(app, page.locator('#score'), reason, 'court')
    shows(app, page.locator('#score'), 'Winner of Women', 'court queue')
    scoring = ['point-white-M', 'point-red-M', 'fusen-gachi', 'next-match']
    assert not [b for b in scoring if page.locator(f'#score {sel(b)}').is_enabled()], 'a waiting court can score'
    got = pool_names(app, gc)
    assert got == ['Aki', 'Winner of Women', 'Winner of Masters'], f'Pools screen: {got}'
    pool, matches = printed(app, gc)
    assert pool == got, f'printed pool: {pool}'
    assert matches == [['Aki', 'Winner of Women'], ['Winner of Masters', 'Winner of Women'], ['Winner of Masters', 'Aki']], f'printed matches: {matches}'
    app.page.close()


def correction_case(browser, base, problems):
    """A winner corrected after playing: the question is about that player; the new one in clears their matches and the
    pool's tiebreaks only; keep clears nothing; a reopened division asks nothing."""
    cycle = {'AB': 'A', 'BC': 'B', 'AC': 'C'}

    def played(bouts):
        app = local_app(browser, ON_A, problems)
        gc = pool_gc(app, SOURCES)
        won = {d: decide(app, d) for d in SOURCES}
        for _ in range(bouts):
            play_pool(app, 'B', cycle)
        return app, gc, won

    def correct(app, div, won):
        reopen(app, div)
        other = next(e['name'] for d in ON_A if d['name'] == div for e in d['entrants'] if e['name'] != won[div])
        decide(app, div, other)
        return other

    # A cycle of wins: a tiebreak is drawn. Masters (slot C) is then corrected.
    app, gc, won = played(3)
    before = saved(app, gc)
    assert any(m.get('tiebreak') for m in before), before
    ab = by_slots(app, gc, 'AB')
    reopen(app, 'Masters')
    app.nav('setup')
    assert saved(app, gc) == before and not app.page.evaluate('KSMTest.grandChampionQuestion()') and not app.page.locator(sel('grand-champion-decide')).count(), 'asked for a reopened division'
    new = next(n for n in ('Eli', 'Fay') if n != won['Masters'])
    decide(app, 'Masters', new)
    q = open_decision(app)
    assert q['choices'] == ['keep', 'rebuild'] and new in q['message'] and won['Open'] not in q['message'] and won['Women'] not in q['message'], q
    choose(app, 'rebuild')
    after = saved(app, gc)
    assert by_slots(app, gc, 'AB') == ab, f'the match without the corrected player changed: {by_slots(app, gc, "AB")}'
    for two in ('BC', 'AC'):
        m = by_slots(app, gc, two)
        assert new in pair(m) and won['Masters'] not in pair(m) and not m['done'] and not m['wp'] and not m['rp'], m
    assert len(after) == 3 and order(after) == ORDER, f'tiebreaks kept, or the pool was drawn again: {after}'
    app.page.close()

    app, gc, won = played(2)
    before = saved(app, gc)
    new = correct(app, 'Women', won)
    q = open_decision(app)
    assert new in q['message'] and won['Open'] not in q['message'], q
    choose(app, 'keep')
    assert saved(app, gc) == before and not app.page.locator(sel('grand-champion-decide')).count(), saved(app, gc)
    app.page.close()

    # A player who has played nothing is replaced without a question.
    app, gc, won = played(1)  # A v B
    first = saved(app, gc)[0]
    new = correct(app, 'Masters', won)
    app.nav('setup')
    assert not app.page.evaluate('KSMTest.grandChampionQuestion()') and not app.page.locator(sel('grand-champion-decide')).count()
    assert players(app, gc)[2] == ('Masters', new, 'C') and saved(app, gc)[0] == first, (players(app, gc), saved(app, gc))
    app.page.close()


def stand_in_case(browser, base, problems):
    """A runner-up fills the place at once, a Fusen-sho applies once the opponent is known, one person wins two."""
    for how in ('runner-up', 'fusen-sho'):
        app = local_app(browser, ON_A, problems)
        gc = pool_gc(app, SOURCES)
        winner = decide(app, 'Open')
        app.nav('setup')
        app.page.wait_for_selector(sel('grand-champion-withdraw'), timeout=5000)
        app.click('grand-champion-withdraw')
        choose(app, 'source:Open')
        choose(app, how)
        if how == 'runner-up':
            assert players(app, gc) == places(SOURCES, Open='Ben' if winner == 'Aki' else 'Aki'), players(app, gc)
        else:
            assert not any(m['done'] or m['wp'] or m['rp'] for m in saved(app, gc)), f'a Fusen-sho without an opponent: {saved(app, gc)}'
            other = decide(app, 'Women')
            ab = by_slots(app, gc, 'AB')
            assert ab['done'] and ab['wp' if ab['white'] == other else 'rp'] == ['F', 'F'], ab
            assert not by_slots(app, gc, 'AC')['done'] and not by_slots(app, gc, 'BC')['done'], saved(app, gc)
        app.page.close()

    divisions = [FOUR[0], FOUR[1], division('Masters', 'A', 'Aki', 'Fay')]
    sources = ['Open', 'Juniors', 'Masters']
    reason = 'Waiting for the director: who plays for Open'
    # A started place keeps the person: here the later division's.
    app = local_app(browser, divisions, problems)
    gc = pool_gc(app, sources)
    decide(app, 'Masters', 'Aki'); juniors = decide(app, 'Juniors')
    play_pool(app, 'B', {'BC': 'C'})
    decide(app, 'Open', 'Aki')
    assert players(app, gc) == places(sources, Juniors=juniors, Masters='Aki'), players(app, gc)
    shows(app, court_card(app, 'B'), reason, 'Overview')
    app.open_court('B')
    shows(app, app.page.locator('#score'), reason, 'court and queue')
    app.page.close()
    # Neither started: the earlier division keeps the place.
    app = local_app(browser, divisions, problems)
    gc = pool_gc(app, sources)
    decide(app, 'Masters', 'Aki'); decide(app, 'Open', 'Aki')
    assert players(app, gc) == places(sources, Open='Aki'), players(app, gc)
    app.nav('setup')
    app.click('grand-champion-withdraw')
    choose(app, 'runner-up')
    assert players(app, gc) == places(sources, Open='Aki', Masters='Fay'), players(app, gc)
    app.page.close()


def court_case(browser, base, problems):
    """A court never opens a match that can't start, goes on by itself while the pool waits, comes to the pool after
    its other divisions, and a moved match stays moved through a fill."""
    app = local_app(browser, ON_A, problems)
    page = app.page
    gc = pool_gc(app, SOURCES, court='A')
    decide(app, 'Open'); decide(app, 'Women')
    assert players(app, gc) and all(pair(by_slots(app, gc, 'AB'))), f'no ready pool match: {players(app, gc)}'
    got = page.evaluate("()=>{KSMTest.app.chooseCourt('B');KSMTest.app.chooseCourt('A');return KSMTest.prepareCourt('A')?.division}")
    assert got == 'Masters', f'Court A plays {got} before its own divisions are done'
    app.page.close()

    # Court B: the pool, and a division of its own.
    app = local_app(browser, [ON_A[0], ON_A[1], division('Masters', 'B', 'Eli', 'Fay')], problems)
    page = app.page
    gc = pool_gc(app, ['Open', 'Women'] + ['Masters'])
    decide(app, 'Open'); decide(app, 'Women')
    app.open_court('B')
    app.switch_division('Champions')
    app.wait_for(lambda: on_court(app)[:2] == ('Champions', gc), message='Court B on the ready pool match')
    reopen(app, 'Open')  # its match is open on Court B, nothing scored
    app.wait_for(lambda: on_court(app) == ('Masters', 'Masters', {'Eli', 'Fay'}), message='Court B going on from the waiting pool', timeout=5)
    app.page.close()

    # A match moved to Court A before it can start stays there once filled.
    app = local_app(browser, ON_A, problems)
    page = app.page
    gc = pool_gc(app, SOURCES)
    assert saved(app, gc), 'not drawn at generation'
    third = saved(app, gc)[2]
    key = page.evaluate('m=>KSMTest.app.matchCourtKey(m)', third)
    assert page.evaluate("([d,k])=>KSMTest.app.KSMCommands.moveMatches(d,[k],'A')", [gc, key]) == {'ok': True}
    for d in SOURCES:
        decide(app, d)
    assert [m['court'] for m in saved(app, gc)] == ['B', 'B', 'A'] and all(all(pair(m)) for m in saved(app, gc)), saved(app, gc)
    app.page.close()


def pool_editor_case(browser, base, problems):
    """The pool editor's order is Setup's order: it is saved there, the places stay, and it is refused once started."""
    app = local_app(browser, ON_A, problems)
    page = app.page
    gc = drawn_gc(app, SOURCES)
    def edit():  # the first place dragged to the end, then Save
        app.pools('Champions')
        app.click('pool-edit')
        page.evaluate(DRAG_JS, [sel('pool-edit-player'), sel('pool-edit-pool'), 0])
        app.click('pool-edit-save')

    edit()
    moved = SOURCES[1:] + SOURCES[:1]
    assert players(app, gc) == places(moved), players(app, gc)
    assert page.evaluate('()=>KSMTest.payload().state.grandChampions[0].sources') == moved, 'Setup has another order'
    won = {d: decide(app, d) for d in SOURCES}
    assert players(app, gc) == places(moved, **won), players(app, gc)
    app.open_court('B'); app.score_point('W', 'M')
    edit()
    assert players(app, gc) == places(moved, **won), f'a started pool was reordered: {players(app, gc)}'
    app.page.close()


def undo_redo_case(browser, base, problems):
    """A Redo after its place emptied or changed puts no points on an empty side or on another player."""
    for again in (None, 'other'):
        app = local_app(browser, ON_A, problems)
        page = app.page
        gc = drawn_gc(app, SOURCES)
        won = {d: decide(app, d) for d in ('Open', 'Women')}
        app.open_court('B')
        app.switch_division('Champions')
        app.score_point('W', 'M')
        assert by_slots(app, gc, 'AB')['wp'] == ['M'], saved(app, gc)
        app.undo()
        reopen(app, 'Open')
        if again:
            decide(app, 'Open', 'Ben' if won['Open'] == 'Aki' else 'Aki')
        assert players(app, gc)[0][0] == 'Open', players(app, gc)
        page.evaluate("()=>{KSMTest.app.chooseCourt('B');KSMTest.app.redo();}")
        m = by_slots(app, gc, 'AB')
        assert not m['wp'] and not m['rp'] and not m['done'], f'Redo put points on {pair(m)} ({again or "emptied"})'
        app.page.close()


def old_draw_case(browser, base, problems):
    """Old saved pools (no winnerOf): a played one is byte-identical with the whole-draw question; an unstarted one stays
    until a source changes, then gets places."""
    for play in (True, False):
        app = local_app(browser, ON_A, problems)
        page = app.page
        gc = pool_gc(app, SOURCES)
        for d in SOURCES:
            decide(app, d)
        old = app.payload()
        for p in old['state']['pools'][gc]:
            for x in p['players']:
                x.pop('winnerOf', None)
        page.evaluate('p=>KSMTest.app.applyTournamentPayload(p,false)', old)
        if play:
            play_pool(app, 'B', {'AB': 'A', 'AC': 'A', 'BC': 'B'})
        same = lambda: page.evaluate('id=>{const s=KSMTest.payload().state;return JSON.stringify([s.pools[id],s.allMatches[id]])}', gc)
        drawn = same()
        page.evaluate('p=>KSMTest.app.applyTournamentPayload(p,false)', app.payload())
        page.evaluate("KSMTest.saveNow('old pool')")
        assert same() == drawn, f'an old pool changed on load and save (played={play})'
        reopen(app, 'Open')
        if play:
            q = open_decision(app)
            assert q['choices'] == ['keep', 'rebuild'] and 'no longer decided' in q['message'], q
            assert same() == drawn
        else:
            assert [(s, bool(n)) for s, n, _ in players(app, gc)] == [('Open', False), ('Women', True), ('Masters', True)], f'not drawn again with places: {players(app, gc)}'
        app.page.close()


def saved_waiting_case(browser, base, problems):
    """A saved tournament whose pool still waits is drawn when staff open it; a TV never writes."""
    a = KsmApp.open_device(browser, base, 'maker', problems, tournament_name='Waiting pool')
    tid = a.create_tournament(); a.wait_idle()
    a.page.evaluate('entries=>KSMTest.configure(entries)', ON_A)
    a.page.evaluate('KSMTest.app.setDraw({generated:false})')
    gc = pool_gc(a, SOURCES)
    a.save_now(); a.wait_idle()
    a.close()
    record = fetch_record(base, tid)
    payload = record['payload']
    for key in ('allMatches', 'pools'):
        payload['state'].get(key, {}).pop(gc, None)
    put_record(base, tid, payload, record['revision'])
    revision = fetch_record(base, tid)['revision']
    ctx = browser.new_context(service_workers='block')
    page = ctx.new_page()
    page.goto(base + app_path(tid, 'tv', 'B'))
    page.wait_for_selector(sel('tv-display'))
    page.wait_for_timeout(1500)
    ctx.close()
    assert fetch_record(base, tid)['revision'] == revision, 'a TV wrote the tournament'
    b = KsmApp.open_device(browser, base, 'staff', problems, f'?tournament={tid}')
    b.staff_login(); b.wait_idle()
    b.wait_for(lambda: fetch_record(base, tid)['payload']['state']['allMatches'].get(gc), message='the pool saved after staff open it', timeout=8)
    b.wait_idle()
    assert players(b, gc) == places(SOURCES), players(b, gc)
    b.close()


def devices_case(browser, base, problems):
    """Two devices: a fill is saved once; the court stays on its open match, keeps an offline score, and the TV and
    overlay show "Winner of"."""
    a = KsmApp.open_device(browser, base, 'A', problems, tournament_name='Pool sync')
    tid = a.create_tournament(); a.wait_idle()
    a.page.evaluate('entries=>KSMTest.configure(entries)', ON_A)
    a.page.evaluate('KSMTest.app.setDraw({generated:false})')
    gc = pool_gc(a, SOURCES)
    a.save_now(); a.wait_idle()
    decide(a, 'Women'); decide(a, 'Masters'); a.save_now(); a.wait_idle()
    # An idle court's overlay shows no match (as before): the waiting place is read on the next match, once one can start.
    ctx = browser.new_context(service_workers='block')
    overlay = ctx.new_page()
    overlay.goto(f'{base}/t/{tid}/overlay/b')
    overlay.wait_for_function("()=>(document.querySelector('[data-testid=overlay]')?.textContent||'').includes('Winner of Open')", timeout=8000)
    ctx.close()

    b = KsmApp.open_device(browser, base, 'B', problems, f'?tournament={tid}')
    b.staff_login(); b.wait_idle(); b.open_court('B')
    opened = on_court(b)  # slots C and B: the second match, while the first waits for Open
    assert opened[:2] == ('Champions', gc) and '\u2014' not in opened[2], opened
    b.page.context.set_offline(True)
    b.score_point('W', 'M')
    decide(a, 'Open'); a.save_now(); a.wait_idle()
    b.page.context.set_offline(False); b.save_now(); b.wait_idle()
    b.wait_revision(fetch_record(base, tid)['revision']); b.wait_idle()
    assert on_court(b) == opened, f'Court B left its open match: {on_court(b)}, was {opened}'
    b.score_point('W', 'K'); b.wait_idle()

    def settled(what):
        a.wait_idle(); b.wait_idle()
        record = fetch_record(base, tid)
        for app in (a, b):
            app.wait_revision(record['revision']); app.wait_idle()
        b.page.wait_for_timeout(1500)
        assert fetch_record(base, tid)['revision'] == record['revision'], f'{what}: the devices keep saving'
        for app in (a, b):
            assert saved(app, gc) == record['payload']['state']['allMatches'][gc], f'{what}: {app.name} differs'
        return record['payload']['state']['allMatches'][gc]

    matches = settled('a fill during a match')
    assert [m['wp'] for m in matches] == [[], ['M', 'K'], []], matches

    # Reopened on A while B scores that player's first point offline: the player and the point stay.
    b.page.context.set_offline(True)
    b.score_point('R', 'D')
    reopen(a, 'Women'); a.save_now(); a.wait_idle()
    b.page.context.set_offline(False); b.save_now()
    matches = settled('a source reopened during its player\'s match')
    assert matches[1]['rp'] == ['D'] and all(pair(matches[1])), matches[1]
    a.close(); b.close()


def old_device_case(browser, base, problems):
    """A device on the app before pools with places (schema 4) is refused with 426; its scores are saved after a reload."""
    a = KsmApp.open_device(browser, base, 'old tablet', problems, tournament_name='Old tablet 4')
    tid = a.create_tournament(); a.wait_idle()
    a.page.evaluate('entries=>KSMTest.configure(entries)', ON_A[:1])
    a.save_now(); a.wait_idle()
    point = lambda: fetch_record(base, tid)['payload']['state']['allMatches']['Open'][0]['wp']
    a.open_court('A')

    def as_old(route):
        route.continue_(headers={**route.request.headers, 'x-ksm-client-schema': '4'})
    a.page.route('**/api/tournaments/**', as_old)
    with a.page.expect_response(lambda r: r.request.method == 'PUT' and f'/api/tournaments/{tid}' in r.url) as response:
        a.score_point('W', 'M')
    assert response.value.status == 426, f'a schema 4 save was answered {response.value.status}'
    assert point() == [] and a.outbox(), (point(), a.outbox())
    a.page.unroute('**/api/tournaments/**', as_old)
    a.reload()
    a.wait_generated()
    a.wait_idle()
    assert point() == ['M'], f'the refused score was lost: {point()}'
    a.close()


LOCAL = [drawn_and_filled_case, setup_redraw_case, labels_case, correction_case, stand_in_case, court_case, pool_editor_case, undo_redo_case, old_draw_case]
CLOUD = [saved_waiting_case, devices_case, old_device_case]


def main():
    failed = []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        with local_worker() as base:
            for case in [*LOCAL, *CLOUD]:
                problems = []
                try:
                    case(browser, base, problems)
                    assert not problems, problems
                    print(f'ok   {case.__name__}', flush=True)
                except Exception as error:
                    failed.append(case.__name__)
                    where = next((f.lineno for f in reversed(traceback.extract_tb(error.__traceback__)) if f.filename == __file__), '?')
                    print(f'FAIL {case.__name__} (line {where}): {str(error).splitlines()[0][:300] if str(error) else type(error).__name__}', flush=True)
                for context in browser.contexts:
                    context.close()
        browser.close()
    assert not failed, f'{len(failed)} cases failed: {", ".join(failed)}'
    print('PASS grand champion pool of winners drawn with places')


if __name__ == '__main__':
    main()
