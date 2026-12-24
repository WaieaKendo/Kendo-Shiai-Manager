"""#13 PR 3: a bracket place "Winner of <division>".

A place saved as {name:'', dojo:'', winnerOf:'<division>'} reads "Winner of <division>" on every screen, is never a bye
and cannot start; it is filled when the division is decided and emptied again if the division reopens before the place's
match starts. A started match is left alone.

Nothing in the app creates such a place yet (#210), so the test builds one in a payload: a grand champion of three
divisions (SF1: Open's winner vs Women's; Final: SF1's winner vs Masters'), and loads it as a live update or a reload
does. Court A plays the three divisions, the pending draw is on Court B. A throwaway `wrangler dev`.
"""
import json
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, app_path, sel
from ksm_browser import launch_chromium
from ksm_server import local_worker

DIVS = ['Open', 'Women', 'Masters']
NAMES = {'Open': ['Aki', 'Ben'], 'Women': ['Cora', 'Dee'], 'Masters': ['Eli', 'Fay']}
DIVISIONS = [{'name': d, 'format': 'Single Elimination', 'court': 'A',
              'entrants': [{'name': n, 'dojo': n + ' Dojo', 'seed': '', 'status': 'Checked'} for n in NAMES[d]]} for d in DIVS]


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


def has(text, *wanted, where):
    low = ' '.join(text.split()).lower()
    for w in wanted:
        assert w.lower() in low, f'{where}: no "{w}" in: {text!r}'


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
        unchanged_without_places(app)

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
        has(app.page.locator('#score').inner_text(), label, where='court and queue')
        app.nav('results')
        app.page.evaluate("id => KSMTest.app.openResultsBracket(id)", gc)
        app.page.wait_for_selector('#resultsBracketModal .bracket-card')
        has(' '.join(app.page.locator('#resultsBracketModal .bracket-card').all_inner_texts()), label, where='Brackets')
        app.page.evaluate('KSMTest.app.closeResultsBracket()')
        app.nav('overview')
        card = app.page.locator('#director section', has=app.page.get_by_role('heading', name='Court B')).first
        card.wait_for()
        has(card.inner_text(), label, where='Overview')
        app.show_screen('public')  # the Live Scores screen: its court cards have the "Next" line
        has(app.page.locator(f'#public {sel("live-court-B")} .live-next').inner_text(), label, where='Live Scores "Next"')
        has(app.page.evaluate('id => KSMTest.app.printDivisionSheet(id)', gc), label, where='print')
        app.save_now('filled')
        app.wait_idle()
        for screen, testid in (('tv', 'tv-upcoming'), ('overlay', 'overlay-next')):
            ctx = browser.new_context(viewport={'width': 1920, 'height': 1080}, service_workers='block')
            page = ctx.new_page()
            page.on('pageerror', lambda e: problems.append(f'{screen}: page error: {e}'))
            page.goto(base + app_path(tid, screen, 'B'))
            page.wait_for_selector(sel(testid))
            has(page.locator(sel(testid)).inner_text(), label, where=screen)
            ctx.close()

        # Reopened before the place's match starts: the place empties, the label is back. Decided the other way: the other name.
        reopen(app, 'Open')
        left = {'Women': winners['Women']}
        agree(app, gc, left, 'Open reopened')
        app.open_court('B')
        has(app.page.locator('#score').inner_text(), 'Winner of Open', where='court after reopening')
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
        assert not problems, problems
        app.close()
        browser.close()
    print('PASS: a "Winner of <division>" place is labelled, waits, fills, empties and is left alone once started')


main()
