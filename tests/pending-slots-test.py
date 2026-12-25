"""#13 PR 3: a bracket place "Winner of <division>".

A place saved as {name:'', dojo:'', winnerOf:'<division>'} reads "Winner of <division>" on every screen, is never a bye
and cannot start; it is filled when the division is decided and emptied again if the division reopens before the place's
match starts. A started match is left alone.

#210: a real setup draws such places at generation. Most cases below start from one built in a payload: a grand champion
of three divisions (SF1: Open's winner vs Women's; Final: SF1's winner vs Masters'), loaded as a live update or a reload
does. Court A plays the three divisions, the pending draw is on Court B. A throwaway `wrangler dev`.

#210: a point Court B could not save yet, on a filled place whose division another device reopens meanwhile, is kept.
"""
import json
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, app_path, fetch_record, sel, show_bracket_list
from ksm_browser import launch_chromium
from ksm_server import local_worker

DIVS = ['Open', 'Women', 'Masters']
NAMES = {'Open': ['Aki', 'Ben'], 'Women': ['Cora', 'Dee'], 'Masters': ['Eli', 'Fay']}
DIVISIONS = [{'name': d, 'format': 'Single Elimination', 'court': 'A',
              'entrants': [{'name': n, 'dojo': n + ' Dojo', 'seed': '', 'status': 'Checked'} for n in NAMES[d]]} for d in DIVS]

JUNIORS = {**DIVISIONS[0], 'name': 'Juniors', 'entrants': [{'name': n, 'dojo': n + ' Dojo', 'seed': '', 'status': 'Checked'} for n in ('Gus', 'Hal')]}


def slot(div):
    return {'name': '', 'dojo': '', 'winnerOf': div}


def with_pending_draw(payload, gc):
    """`payload` with the grand champion `gc` drawn onto three pending places, Court B on it."""
    st = payload['state']
    nodes = [{'id': 'SF1', 'round': 'Semifinal', 'court': 'A', 'left': {'team': 1}, 'right': {'team': 2}, 'slot': 0, 'winner': None},
             {'id': 'F', 'round': 'Final', 'court': 'A', 'left': {'ref': 'SF1'}, 'right': {'team': 3}, 'slot': 0, 'winner': None}]
    st.setdefault('singleElimComps', {})[gc] = [slot(d) for d in DIVS]
    st.setdefault('singleElimNodes', {})[gc] = nodes
    st['allMatches'][gc] = [{
        'division': gc, 'pool': 'Championship', 'white': '', 'red': '', 'wdojo': '', 'rdojo': '', 'position': n['round'],
        'done': False, 'wp': [], 'rp': [], 'type': 'individual', 'championship': True, 'singleElim': True,
        'templateNode': True, 'origin': 'TEMPLATE', 'ready': False, 'elimNodeId': n['id'], 'court': 'B', 'bracketSlot': 0,
    } for n in nodes]
    st['courtState']['B'] = {'division': gc, 'index': 0}
    st['courtActiveDivision']['B'] = gc
    return payload


def state(app):
    return app.payload()['state']


def places(app, gc):
    return (state(app).get('singleElimComps') or {}).get(gc)


def bouts(app, gc):
    """{node: [red, white, ready]} of the pending draw."""
    return {m['elimNodeId']: [m['red'], m['white'], m['ready']] for m in state(app)['allMatches'].get(gc) or []}


def filled(name, div):
    return {'name': name, 'dojo': name + ' Dojo', 'winnerOf': div}


def agree(app, gc, winners, what):
    """The places and the draw's sides say the same: `winners` {division: name} are filled, the rest wait."""
    want = [filled(winners[d], d) if d in winners else slot(d) for d in DIVS]
    assert places(app, gc) == want, f'{what}: places {places(app, gc)}, not {want}'
    sf = [winners.get('Open', ''), winners.get('Women', ''), 'Open' in winners and 'Women' in winners]
    got = bouts(app, gc)
    assert got.get('SF1') == sf, f'{what}: SF1 {got.get("SF1")}, not {sf}'
    assert got.get('F') == ['', winners.get('Masters', ''), False], f'{what}: Final {got.get("F")}'
    nodes = state(app)['singleElimNodes'][gc]
    assert not any(n.get('winner') for n in nodes), f'{what}: a pending or waiting place advanced someone: {nodes}'


def final_of(app, div):
    return next(m for m in state(app)['allMatches'][div] if m.get('position') == 'Final')


def play(app, div, side='W'):
    """Court A plays `div`'s Final, `side` winning; the winner's name."""
    got = app.page.evaluate("s=>{const m=KSMTest.prepareCourt('A');if(!m)return null;const d=m.division,w=s==='W'?m.white:m.red;KSMTest.play([[s,'M']]);return [d,w];}", side)
    assert got and got[0] == div, f'Court A played {got}, not {div}'
    return got[1]


def reopen(app, div):
    got = app.page.evaluate("d=>KSMTest.app.KSMCommands.reopenBracketMatch(d,'F')", div)
    assert got == {'ok': True}, f'reopen {div}: {got}'


def sync_notifications(app):
    """Store notifications that changed tournament data during one save request (the grand champion sync runs inside it;
    a redraw's dispatches that change nothing are not counted)."""
    return app.page.evaluate("""() => { let n = 0, prev = window.KSMStore.getState().tournament;
      const off = window.KSMStore.subscribe(() => { const t = window.KSMStore.getState().tournament; if (t !== prev) { n++; prev = t; } });
      try { KSMTest.app.criticalAutoSave('test'); } finally { off(); } return n; }""")


def texts(locator):
    """The visible texts of a part of the page as written (not as its CSS shows them: some screens use capitals)."""
    return locator.evaluate_all("""els => els.flatMap(el => { const out = [], w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) { const t = w.currentNode.textContent.trim(); if (t && w.currentNode.parentElement.checkVisibility()) out.push(t); }
      return out; })""")


def names(locator, *wanted, where):
    """Each of `wanted` is a whole text there."""
    locator.first.wait_for()
    got = texts(locator)
    for w in wanted:
        assert w in got, f'{where}: no text "{w}" in {got}'


def printed(app, gc):
    """The printed bracket: [white, red] per match."""
    return app.page.evaluate("""id => [...new DOMParser().parseFromString(KSMTest.app.printDivisionSheet(id), 'text/html').querySelectorAll('.print-match')]
      .map(m => ['.print-white', '.print-red'].map(s => m.querySelector(s + ' .print-name').textContent))""", gc)


def court_card(app, court):
    app.nav('overview')
    card = app.page.locator('#director section', has=app.page.get_by_role('heading', name=f'Court {court}')).first
    card.wait_for()
    return card


def on_display(browser, base, tid, screen, testid, problems, read):
    """`read` of a part of Court B's TV or overlay page, as a spectator."""
    ctx = browser.new_context(viewport={'width': 1920, 'height': 1080}, service_workers='block')
    page = ctx.new_page()
    page.on('pageerror', lambda e: problems.append(f'{screen}: page error: {e}'))
    page.goto(base + app_path(tid, screen, 'B'))
    page.wait_for_selector(sel(testid))
    try:
        return read(page)
    finally:
        ctx.close()


def unchanged_without_places(app):
    """A tournament with no pending place goes through load, sync and save byte-identical."""
    app.page.evaluate('p => KSMTest.app.applyTournamentPayload(p, false)', app.payload())
    before = json.dumps(state(app))
    app.page.evaluate('p => KSMTest.app.applyTournamentPayload(p, false)', app.payload())
    assert json.dumps(state(app)) == before, 'load changed a payload without pending places'
    assert sync_notifications(app) == 0, 'the sync wrote without anything to change'
    assert json.dumps(state(app)) == before, 'the sync changed a payload without pending places'
    app.save_now()
    app.wait_idle()
    app.reload()
    app.wait_generated()
    assert json.dumps(state(app)) == before, 'save and reload changed a payload without pending places'


def load(app, payload):
    app.page.evaluate('p => KSMTest.app.applyTournamentPayload(p, false)', payload)
    app.page.evaluate("KSMTest.app.chooseCourt('A')")


def nothing_decided(browser, base, app, tid, gc, payload, problems):
    """Pending places on both sides: no current match on Live Scores and Overview (#210), both sides in print; then a
    semifinal of two pending places as the next match of the TV and the overlay, and never as their current one."""
    load(app, with_pending_draw(payload, gc))
    assert printed(app, gc) == [['Winner of Women', 'Winner of Open'], ['Winner of Masters', 'TBD']], printed(app, gc)
    app.show_screen('public')
    card = app.page.locator(f'#public {sel("live-court-B")}')
    card.wait_for(state='attached')
    assert not card.locator(sel('live-white-name')).count(), f'Live Scores, a current match that cannot start: {card.text_content()}'
    card = court_card(app, 'B')
    assert not card.locator(sel('live-white-name')).count(), f'Overview, a current match that cannot start: {texts(card)}'

    # Four divisions: SF1 Open's winner vs Women's, SF2 two pending places.
    four = KsmApp.open_device(browser, base, 'four divisions', problems, tournament_name='Four places')
    tid = four.create_tournament()
    four.configure(DIVISIONS + [JUNIORS])
    four.page.evaluate('KSMTest.app.setDraw({generated:false})')
    gc = four.page.evaluate("KSMTest.addGrandChampion(['Open','Women','Masters','Juniors'],{court:'B',name:'Champions',format:'Single Elimination'})")
    four.page.evaluate('KSMTest.app.generatePools({validated:true})')
    red, white = play(four, 'Open'), play(four, 'Women')
    four.wait_idle()
    app, payload = four, four.payload()
    st = payload['state']
    assert [m['elimNodeId'] for m in st['allMatches'][gc]] == ['SF1', 'SF2', 'F'], st['allMatches'][gc]
    for index, what in ((0, 'next'), (1, 'current')):
        st['courtState']['B'] = {'division': gc, 'index': index}
        load(app, payload)
        app.save_now(what)
        app.wait_idle()
        if what == 'next':
            tv = on_display(browser, base, tid, 'tv', 'tv-upcoming', problems, lambda page: [page.locator(sel(f'tv-upcoming-{side}')).first.text_content() for side in ('white', 'red')])
            assert tv == ['Winner of Juniors', 'Winner of Masters'], f'tv, next: {tv}'
            over = on_display(browser, base, tid, 'overlay', 'overlay-next', problems, lambda page: page.locator(sel('overlay-next')).text_content())
            assert over == 'Next: Winner of Juniors vs Winner of Masters', f'overlay, next: {over}'
        else:
            tv = on_display(browser, base, tid, 'tv', 'tv-current-match', problems, lambda page: [texts(page.locator(sel(f'tv-{side}-name'))) for side in ('white', 'red')])
            assert tv == [[white], [red]], f'tv: the current match is the one that can start: {tv}'
            over = on_display(browser, base, tid, 'overlay', 'overlay-bar', problems, lambda page: [page.locator(sel(f'overlay-{side}-name')).text_content() for side in ('white', 'red')])
            assert over == [white, red], f'overlay: the current match is the one that can start: {over}'
    four.close()


def a_bye(app, gc, payload):
    """A filled place against a No Show advances; reopened, its bye is taken back. (#210: only a started draw keeps a
    bye its sources do not have; an unstarted one is drawn again.)"""
    load(app, with_pending_draw(payload, gc))
    play(app, 'Open'); play(app, 'Women')
    app.page.evaluate("()=>{KSMTest.prepareCourt('B');KSMTest.app.point('W','M');KSMTest.app.chooseCourt('A');}")
    payload = app.payload()
    st = payload['state']
    st['singleElimComps'][gc].append(None)
    first, final = st['singleElimNodes'][gc]
    st['singleElimNodes'][gc] = [first, {**final, 'id': 'SF2', 'round': 'Semifinal', 'left': {'team': 3}, 'right': {'team': 4}, 'slot': 1}, {**final, 'right': {'ref': 'SF2'}}]
    sf, f = st['allMatches'][gc]
    st['allMatches'][gc] = [sf, {**f, 'position': 'Semifinal', 'elimNodeId': 'SF2', 'bracketSlot': 1}, f]
    load(app, payload)
    advanced = lambda: [(n.get('winner') or {}).get('name') for n in state(app)['singleElimNodes'][gc]]
    winner = play(app, 'Masters')
    assert advanced() == [None, winner, None] and bouts(app, gc)['F'][1] == winner, f'bye: {advanced()} {bouts(app, gc)}'
    reopen(app, 'Masters')
    assert advanced() == [None, None, None] and bouts(app, gc)['F'] == ['', '', False], f'bye taken back: {advanced()} {bouts(app, gc)}'


def source_switched_off(app, gc, payload):
    """Before the start the draw goes; once started its places keep filling, and a decided winner stays."""
    off = lambda div: app.page.evaluate("d => { KSMTest.app.toggleDivision(d, false); KSMTest.app.criticalAutoSave('test'); }", div)
    draw = json.dumps(with_pending_draw(payload, gc))
    load(app, json.loads(draw))
    play(app, 'Open')
    off('Open')
    assert not places(app, gc) and not state(app)['allMatches'].get(gc), f'an unstarted draw stayed: {places(app, gc)}'

    load(app, json.loads(draw))
    first = [play(app, 'Open'), play(app, 'Women')]
    app.page.evaluate("()=>{KSMTest.prepareCourt('B');KSMTest.app.point('W','M');KSMTest.app.chooseCourt('A');}")
    off('Open')
    last = play(app, 'Masters')
    want = [filled(n, d) for n, d in zip(first + [last], DIVS)]
    assert places(app, gc) == want and bouts(app, gc)['F'][1] == last, f'started, Open switched off: {places(app, gc)} {bouts(app, gc)}'
    # Masters' place has not started: its winner stays when Masters is switched off, also when its matches are gone.
    off('Masters')
    assert places(app, gc) == want, f'Masters switched off: {places(app, gc)}'
    bare = app.payload()
    for key in ('allMatches', 'singleElimNodes', 'singleElimComps'):
        bare['state'][key].pop('Masters')
    load(app, bare)
    app.page.evaluate("KSMTest.app.criticalAutoSave('test')")
    assert places(app, gc) == want, f'Masters switched off, its matches gone: {places(app, gc)}'


def redo_after_emptied(app, gc, payload):
    """#210: Redo after an Undo that emptied a place does not put the point on a bout with an empty side."""
    load(app, with_pending_draw(payload, gc))
    play(app, 'Open'); play(app, 'Women')
    app.page.evaluate("()=>{KSMTest.prepareCourt('B');KSMTest.app.point('W','M');KSMTest.app.undo();KSMTest.app.chooseCourt('A');}")
    reopen(app, 'Open')
    app.page.evaluate("()=>{KSMTest.app.chooseCourt('B');KSMTest.app.redo();}")
    bout = state(app)['allMatches'][gc][0]
    assert bout['red'] == '' and places(app, gc)[0] == slot('Open'), f'the place did not stay empty: {bout}'
    assert bout['wp'] == [] and bout['rp'] == [] and not app.page.evaluate("KSMTest.app.state.score.W.length"), \
        f'Redo put a point on a bout with an empty side: {bout}'
    app.page.evaluate("KSMTest.app.chooseCourt('A')")


def offline_score_survives_reopen(browser, base, problems):
    """#210: Court B (its own device, logged in as staff: an unsigned one is read only and proves nothing) scores a point
    that does not reach the server; the director reopens a source and saves first; then Court B's save goes through."""
    director = KsmApp.open_device(browser, base, 'director 2', problems, tournament_name='Offline score')
    tid = director.create_tournament()
    director.configure(DIVISIONS)
    director.page.evaluate('KSMTest.app.setDraw({generated:false})')
    gc = director.page.evaluate("KSMTest.addGrandChampion(['Open','Women','Masters'],{court:'B',name:'Champions',format:'Single Elimination'})")
    director.page.evaluate('KSMTest.app.generatePools({validated:true})')
    director.wait_idle()
    load(director, with_pending_draw(director.payload(), gc))
    director.save_now('pending draw')
    director.wait_idle()
    winners = {div: play(director, div) for div in ('Open', 'Women')}
    director.wait_idle()
    agree(director, gc, winners, 'decided')

    court = KsmApp.open_device(browser, base, 'Court B', problems, app_path(tid, 'court', 'B'))
    court.wait_generated()
    court.staff_login()
    court.open_court('B')
    assert court.staff_session(), 'Court B is not logged in as staff'
    court.wait_for(lambda: court.court_screen()['white'] == winners['Women'], message='Court B on SF1')
    court.wait_idle()
    director.wait_idle()

    court.watch_conflicts()
    court.hold_next_save()
    court.score_point('W', 'M')
    sent = court.wait_held_save()['state']['allMatches'][gc][0]
    assert sent['wp'] == ['M'], f'the held save has no point: {sent}'
    reopen(director, 'Open')
    director.wait_idle()
    server = fetch_record(base, tid)['payload']['state']
    assert server['singleElimComps'][gc][0] == slot('Open') and server['allMatches'][gc][0]['red'] == '', \
        f"the server's place was not emptied: {server['singleElimComps'][gc]}"
    court.release_save()
    court.wait_idle()
    assert court.conflicts(), 'Court B met no save conflict'

    for where, got in (('Court B', state(court)), ('server', fetch_record(base, tid)['payload']['state'])):
        bout = got['allMatches'][gc][0]
        assert bout['wp'] == ['M'], f'{where}: the point is lost: {bout}'
        assert [bout['red'], bout['white']] == [winners['Open'], winners['Women']], f'{where}: the players: {bout}'
        assert got['singleElimComps'][gc][0] == filled(winners['Open'], 'Open'), f"{where}: the place: {got['singleElimComps'][gc]}"

    # The sync after the rebase leaves the started match alone: every copy agrees, and no device saves again.
    draw = lambda st: json.dumps([st['singleElimComps'][gc], st['singleElimNodes'][gc], st['allMatches'][gc]], sort_keys=True)
    def settled(what):
        record = fetch_record(base, tid)
        for app in (director, court):
            app.wait_revision(record['revision'])
            app.wait_idle()
        court.page.wait_for_timeout(1500)
        after = fetch_record(base, tid)
        assert after['revision'] == record['revision'], f"{what}: the devices keep saving ({record['revision']} -> {after['revision']})"
        for app in (director, court):
            assert draw(state(app)) == draw(after['payload']['state']), f'{what}: {app.name} differs from the server'
        return after['payload']['state']
    settled('kept')

    # Court B undoes the point: the match has not started any more, so the place follows its reopened source.
    court.page.evaluate('KSMTest.app.undo()')
    court.wait_idle()
    got = settled('Undo')
    assert got['singleElimComps'][gc][0] == slot('Open'), f"Undo: the place {got['singleElimComps'][gc][0]}"
    assert [got['allMatches'][gc][0][k] for k in ('red', 'wp')] == ['', []], f"Undo: the match {got['allMatches'][gc][0]}"
    court.close()
    director.close()


def main():
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        problems = []
        app = KsmApp.open_device(browser, base, 'director', problems, tournament_name='Pending places')
        tid = app.create_tournament()
        app.configure(DIVISIONS)
        app.page.evaluate('KSMTest.app.setDraw({generated:false})')
        gc = app.page.evaluate("KSMTest.addGrandChampion(['Open','Women','Masters'],{court:'B',name:'Champions',format:'Single Elimination'})")
        app.page.evaluate('KSMTest.app.generatePools({validated:true})')
        app.save_now('drawn')
        app.wait_idle()
        # #210: the real setup draws the places at generation.
        got = [(c.get('winnerOf'), c['name']) for c in places(app, gc) or []]
        assert got == [(d, '') for d in DIVS], f'generated: {got}'
        unchanged_without_places(app)
        clean = json.dumps(app.payload())

        # Load, save and reload keep the places; nobody advances and nothing can start.
        app.page.evaluate('p => KSMTest.app.applyTournamentPayload(p, false)', with_pending_draw(app.payload(), gc))
        agree(app, gc, {}, 'loaded')
        app.save_now('pending draw')
        app.wait_idle()
        app.reload()
        app.wait_generated()
        agree(app, gc, {}, 'reloaded')
        assert app.page.evaluate("KSMTest.prepareCourt('B')") is None, 'a match of two pending places could start'
        assert sync_notifications(app) == 0, 'nothing decided, but the sync wrote'

        # Deciding a source fills its place; the match starts once both places are filled.
        winners = {'Open': play(app, 'Open')}
        agree(app, gc, winners, 'Open decided')
        assert app.page.evaluate("KSMTest.prepareCourt('B')") is None, 'a match with one pending place could start'
        court = app.court_screen()
        winners['Women'] = play(app, 'Women')
        agree(app, gc, winners, 'Open and Women decided')

        # One notification per fill, none when nothing changes. The place and its side are emptied by direct writes first.
        app.page.evaluate("""([gc, empty]) => { const s = KSMTest.app.state;
          KSMTest.app.setDraw({singleElimComps: {...s.singleElimComps, [gc]: s.singleElimComps[gc].map((c, i) => i ? c : empty)}});
          KSMTest.app.updateMatch(gc, 0, {red: '', rdojo: '', ready: false}); }""", [gc, slot('Open')])
        got = sync_notifications(app)
        assert got == 1, f'a fill made {got} store notifications'
        agree(app, gc, winners, 'filled by the sync')
        assert sync_notifications(app) == 0, 'the sync wrote again with nothing to change'

        # Every screen names the place that waits.
        label = 'Winner of Masters'
        ready = app.page.evaluate("KSMTest.prepareCourt('B')")
        assert ready and ready['elimNodeId'] == 'SF1', ready
        app.open_court('B')
        app.wait_for(lambda: app.court_screen()['white'] == winners['Women'], message='Court B on SF1')
        names(app.page.locator('#score'), label, where='court and queue')
        app.nav('results')
        app.page.evaluate("id => KSMTest.app.openResultsBracket(id)", gc)
        show_bracket_list(app.page)
        app.page.wait_for_selector('#resultsBracketModal .bracket-card')
        names(app.page.locator('#resultsBracketModal .bracket-card'), label, where='Brackets')
        app.page.evaluate('KSMTest.app.closeResultsBracket()')
        names(court_card(app, 'B'), label, where='Overview')
        app.show_screen('public')  # the Live Scores screen: its court cards have the "Next" line
        got = app.page.locator(f'#public {sel("live-court-B")} .live-next b').all_text_contents()  # text as written, whether or not the screen is on top
        assert got == [label, 'TBD'], f'Live Scores "Next": {got}'
        assert printed(app, gc) == [[winners['Women'], winners['Open']], [label, 'TBD']], printed(app, gc)
        app.save_now('filled')
        app.wait_idle()
        got = on_display(browser, base, tid, 'tv', 'tv-upcoming', problems, lambda page: page.locator(sel('tv-upcoming-white')).first.text_content())
        assert got == label, f'tv: {got}'
        got = on_display(browser, base, tid, 'overlay', 'overlay-next', problems, lambda page: page.locator(sel('overlay-next')).text_content())
        assert got == f'Next: {label} vs Winner SF1', f'overlay: {got}'

        # Reopened before the place's match starts: the place empties, the label is back. Decided the other way: the other name.
        reopen(app, 'Open')
        left = {'Women': winners['Women']}
        agree(app, gc, left, 'Open reopened')
        app.open_court('B')
        names(app.page.locator('#score'), 'Winner of Open', where='court after reopening')
        other = play(app, 'Open', 'R')
        assert other != winners['Open'], (other, winners)
        winners['Open'] = other
        agree(app, gc, winners, 'Open corrected')

        # Undo and Redo around a fill leave place and side agreeing.
        app.open_court('A')
        app.page.evaluate('KSMTest.app.undo()')
        assert not final_of(app, 'Open')['done']
        agree(app, gc, left, 'Undo')
        app.page.evaluate('KSMTest.app.redo()')
        assert final_of(app, 'Open')['done']
        agree(app, gc, winners, 'Redo')

        # Points on Court B's screen that have not reached the match yet count as started.
        app.page.evaluate("()=>{KSMTest.prepareCourt('B');KSMTest.app.setScore({W:['M'],R:[],WT:0,RT:0});}")
        final = final_of(app, 'Open')
        flipped = {'wp': final['rp'], 'rp': final['wp'], 'winner': final['red'] if final['wp'] else final['white']}
        app.page.evaluate("""f => { KSMTest.app.updateMatch('Open', 0, f, ['completedResult']); KSMTest.app.criticalAutoSave('test'); }""", flipped)
        assert places(app, gc)[0] == filled(winners['Open'], 'Open'), f'corrected under live points: {places(app, gc)}'
        assert bouts(app, gc)['SF1'][0] == winners['Open'], bouts(app, gc)
        app.page.evaluate("""f => { KSMTest.app.updateMatch('Open', 0, f, ['completedResult']); KSMTest.app.setScore({W:[],R:[],WT:0,RT:0}); }""",
                          {'wp': final['wp'], 'rp': final['rp'], 'winner': winners['Open']})

        # A started match is left alone, whether its source is reopened or corrected; the other places still fill.
        app.page.evaluate("()=>{KSMTest.prepareCourt('B');KSMTest.app.point('W','M');}")
        started = state(app)['allMatches'][gc][0]
        assert started['wp'] == ['M'], started
        app.page.evaluate("KSMTest.app.chooseCourt('A')")
        reopen(app, 'Open')
        assert state(app)['allMatches'][gc][0] == started and places(app, gc)[0] == filled(winners['Open'], 'Open'), \
            f'a started match changed with its source reopened: {bouts(app, gc)} {places(app, gc)}'
        assert play(app, 'Open', 'W') != winners['Open']
        assert state(app)['allMatches'][gc][0] == started and places(app, gc)[0] == filled(winners['Open'], 'Open'), \
            f'a started match changed with its source corrected: {bouts(app, gc)} {places(app, gc)}'
        winners['Masters'] = play(app, 'Masters')
        assert places(app, gc)[2] == filled(winners['Masters'], 'Masters'), places(app, gc)
        assert bouts(app, gc)['F'] == ['', winners['Masters'], False], bouts(app, gc)
        assert state(app)['allMatches'][gc][0] == started, 'the started match changed'
        app.save_now('end')
        app.wait_idle()
        app.reload()
        app.wait_generated()
        assert state(app)['allMatches'][gc][0] == started and places(app, gc)[2] == filled(winners['Masters'], 'Masters'), places(app, gc)
        nothing_decided(browser, base, app, tid, gc, json.loads(clean), problems)
        a_bye(app, gc, json.loads(clean))
        source_switched_off(app, gc, json.loads(clean))
        redo_after_emptied(app, gc, json.loads(clean))
        assert not problems, problems
        app.close()
        offline_score_survives_reopen(browser, base, problems)
        assert not problems, problems
        browser.close()
    print('PASS: a "Winner of <division>" place is labelled, waits, fills, empties and is left alone once started')


main()
