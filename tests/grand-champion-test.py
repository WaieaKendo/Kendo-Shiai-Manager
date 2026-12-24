"""#86: grand champion — Setup, fill-in, the court queue, awards (Results, TV, print), a withdrawal,
a source corrected before and after the start, a pool of winners, and two devices racing.

Every app operation goes through KsmApp / KSMTest and the Setup island's controls. Held requests
order the cloud saves; no sleeps.
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, app_path, sel, fetch_record, put_record
from ksm_browser import launch_chromium
from ksm_server import local_worker

def entrants(*names):
    return [{'name': n, 'dojo': n + ' Dojo', 'seed': '', 'status': 'Checked'} for n in names]

DIVISIONS = [
    {'name': 'Open', 'format': 'Single Elimination', 'court': 'A', 'entrants': entrants('Aki', 'Ben')},
    {'name': 'Women', 'format': 'Single Elimination', 'court': 'B', 'entrants': entrants('Cora', 'Dee')},
    {'name': 'Masters', 'format': 'Single Elimination', 'court': 'A', 'entrants': entrants('Eli', 'Fay')},
]


def gc_matches(app, gc):
    return [m for m in app.page.evaluate('id=>KSMTest.structure()[id]?.matches||[]', gc)]


def play_court(app, court, points):
    """Play the court's next ready match with `points` (engine-level, as the court buttons do)."""
    m = app.page.evaluate("([court,points])=>{const m=KSMTest.prepareCourt(court);if(!m)return null;const d=m.division;KSMTest.play(points);return d;}", [court, points])
    assert m, f'nothing to play on Court {court}'
    return m


def names_of(matches):
    return [[m['white'], m['red']] for m in matches]


def division(name, court, *people):
    return {'name': name, 'format': 'Single Elimination', 'court': court, 'entrants': entrants(*people)}


# Every source on Court A, so Court B has only the grand champion.
ON_A = [division('Open', 'A', 'Aki', 'Ben'), division('Women', 'A', 'Cora', 'Dee'), division('Masters', 'A', 'Eli', 'Fay')]
FOUR = [ON_A[0], division('Juniors', 'A', 'Gus', 'Hal'), ON_A[2], ON_A[1]]


def decide(app, div, name=None):
    """Court A plays `div`'s Final, `name` winning (the White side without one); the winner."""
    got = app.page.evaluate("""([d,n])=>{KSMTest.app.chooseCourt('A');KSMTest.app.selectScorekeeperDivision(d);
      const m=KSMTest.prepareCourt('A');if(!m||m.division!==d)return null;const s=!n||m.white===n?'W':'R',w=s==='W'?m.white:m.red;
      KSMTest.play([[s,'M']]);return w;}""", [div, name])
    assert got, f'could not play {div} on Court A'
    return got


def reopen(app, div):
    got = app.page.evaluate("d=>KSMTest.app.KSMCommands.reopenBracketMatch(d,'F')", div)
    assert got == {'ok': True}, f'reopen {div}: {got}'


def comps(app, gc):
    """[(source, name)] of the bracket's places."""
    return [(c.get('winnerOf'), c['name']) for c in app.page.evaluate('id=>KSMTest.payload().state.singleElimComps?.[id]||[]', gc)]


def bouts(app, gc):
    """The saved bracket matches by node (KSMTest.structure()'s summaries have no node)."""
    return {m['elimNodeId']: m for m in app.page.evaluate('id=>KSMTest.payload().state.allMatches[id]||[]', gc)}


def local_app(browser, divisions, problems, query=''):
    page = browser.new_page(viewport={'width': 1280, 'height': 900})
    app = KsmApp.local(page, problems=problems, query=query)
    app.expect_dialog('Create Staff password')
    app.configure(divisions)
    page.evaluate('KSMTest.app.setDraw({generated:false})')
    return app


def bracket_gc(app, sources, court='B', name='Champions'):
    gc = app.page.evaluate("([s,court,name])=>KSMTest.addGrandChampion(s,{court,name,format:'Single Elimination'})", [sources, court, name])
    app.page.evaluate('KSMTest.app.generatePools({validated:true})')
    return gc


def texts(locator, visible=True):
    """The texts of a part of the page as written (some screens use CSS capitals). visible=False for the Live Scores
    screen, which is drawn whether or not it is the one on top."""
    return locator.evaluate_all("""(els, visible) => els.flatMap(el => { const out = [], w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) { const t = w.currentNode.textContent.trim(); if (t && (!visible || w.currentNode.parentElement.checkVisibility())) out.push(t); }
      return out; })""", visible)


def court_card(app, court):
    app.nav('overview')
    card = app.page.locator('#director section', has=app.page.get_by_role('heading', name=f'Court {court}')).first
    card.wait_for()
    return card


def shows(app, locator, wanted, where, visible=True):
    """`wanted` is a whole text there."""
    locator.first.wait_for(state='visible' if visible else 'attached')
    try:
        app.wait_for(lambda: wanted in texts(locator, visible), timeout=5)
    except AssertionError:
        raise AssertionError(f'{where}: no text "{wanted}" in {texts(locator, visible)}') from None


def early_bracket_case(browser):
    """#210: drawn at generation with every place waiting; editable until the first point; a full regenerate draws places again."""
    problems = []
    app = local_app(browser, ON_A, problems)
    page = app.page
    gc = bracket_gc(app, ['Open', 'Women', 'Masters'])
    waiting = [('Open', ''), ('Women', ''), ('Masters', '')]
    assert comps(app, gc) == waiting and sorted(bouts(app, gc)) == ['F', 'SF1'], f'not drawn at generation: {comps(app, gc)}'
    assert page.evaluate("KSMTest.prepareCourt('B')") is None, 'a court opened a match of two waiting places'
    assert status(app) == 'On Court B. Waiting for Open, Women, Masters', status(app)
    for control in ('grand-champion-court', 'grand-champion-enabled', 'grand-champion-format'):
        assert not page.locator(sel(control)).is_disabled(), f'{control} is locked before the first point'

    update = lambda patch: page.evaluate('([id,p])=>KSMTest.updateGrandChampion(id,p)', [gc, patch])
    draw = lambda: page.evaluate('id=>{const s=KSMTest.payload().state;return JSON.stringify([s.singleElimComps?.[id],s.singleElimNodes?.[id],s.allMatches[id]])}', gc)
    before = draw()
    assert update({'name': 'Kings', 'awardMode': 'top2'}) is None
    assert draw() == before, 'the name or award mode redrew the places'
    assert update({'court': 'A'}) is None
    assert comps(app, gc) == waiting and {m['court'] for m in gc_matches(app, gc)} == {'A'}, gc_matches(app, gc)
    assert update({'court': 'B', 'sources': ['Masters', 'Open', 'Women']}) is None
    assert comps(app, gc) == [waiting[2], waiting[0], waiting[1]], comps(app, gc)
    assert update({'format': 'Round Robin'}) is None
    assert not gc_matches(app, gc) and not comps(app, gc), 'a pool of winners waits for every division (as before)'
    assert update({'format': 'Single Elimination', 'sources': ['Open', 'Women', 'Masters']}) is None
    assert comps(app, gc) == waiting, comps(app, gc)
    assert page.evaluate('id=>KSMTest.removeGrandChampion(id)', gc), 'cannot be removed before the first point'
    assert not gc_matches(app, gc) and not comps(app, gc) and not page.evaluate('KSMTest.grandChampions()')

    # One store notification for the draw the sync makes, none when nothing changes.
    page.evaluate('KSMTest.app.setDraw({generated:false})')
    gc = page.evaluate("KSMTest.addGrandChampion(['Open','Women','Masters'],{court:'B',name:'Champions'})")
    page.evaluate('KSMTest.app.setDraw({generated:true})')
    notifications = """() => { let n = 0, prev = window.KSMStore.getState().tournament;
      const off = window.KSMStore.subscribe(() => { const t = window.KSMStore.getState().tournament; if (t !== prev) { n++; prev = t; } });
      try { KSMTest.app.criticalAutoSave('test'); } finally { off(); } return n; }"""
    got = page.evaluate(notifications)
    assert comps(app, gc) == waiting, comps(app, gc)
    assert got == 1, f'the draw made {got} store notifications'
    assert page.evaluate(notifications) == 0, 'the sync wrote again with nothing to change'

    # A ready bout is picked and scored while the Final waits; from its first point the setup is fixed.
    decide(app, 'Open'); decide(app, 'Women')
    app.open_court('B')
    app.switch_division('Champions')
    app.score_point('W', 'M')
    assert bouts(app, gc)['SF1']['wp'] == ['M'], bouts(app, gc)
    assert update({'court': 'A'}) is not None and update({'sources': ['Open', 'Women']}) is not None, 'edited after the first point'
    assert not page.evaluate('id=>KSMTest.removeGrandChampion(id)', gc), 'removed after the first point'
    assert update({'name': 'Kings'}) is None

    # Full regenerate: places again, filled by nobody, nothing scored.
    page.evaluate('KSMTest.app.setDraw({generated:false});KSMTest.app.generatePools({validated:true})')
    assert comps(app, gc) == waiting and all(not m['wp'] and not m['done'] for m in gc_matches(app, gc)), (comps(app, gc), gc_matches(app, gc))
    assert not problems, problems
    page.close()


def partial_stand_in_case(browser):
    """#210: a withdrawal with only some divisions decided: the runner-up fills the place at once; a Fusen-sho applies
    once the opponent is known."""
    for how in ('runner-up', 'fusen-sho'):
        problems = []
        app = local_app(browser, ON_A, problems)
        page = app.page
        gc = bracket_gc(app, ['Open', 'Women', 'Masters'])
        winner = decide(app, 'Open')
        runner_up = 'Ben' if winner == 'Aki' else 'Aki'
        assert comps(app, gc) == [('Open', winner), ('Women', ''), ('Masters', '')], comps(app, gc)
        app.nav('setup')
        app.click('grand-champion-withdraw')
        choose(app, 'source:Open')
        choose(app, how)
        if how == 'runner-up':
            assert comps(app, gc)[0] == ('Open', runner_up), comps(app, gc)
        else:
            sf = bouts(app, gc)['SF1']
            assert not sf['done'] and not sf['wp'] and not sf['rp'], f'a Fusen-sho without an opponent: {sf}'
            other = decide(app, 'Women')
            sf = bouts(app, gc)['SF1']
            assert sf['done'] and sf['wp' if sf['white'] == other else 'rp'] == ['F', 'F'], sf
        assert not problems, problems
        page.close()


def walkover_correction_case(browser):
    """#210 review: the question about a player who only had a walkover does not say that they started."""
    problems = []
    app = local_app(browser, ON_A, problems)
    gc = bracket_gc(app, ['Open', 'Women', 'Masters'])
    decide(app, 'Open', 'Aki')
    app.nav('setup')
    app.click('grand-champion-withdraw')
    choose(app, 'source:Open'); choose(app, 'fusen-sho')
    decide(app, 'Women', 'Cora')
    assert bouts(app, gc)['SF1']['done'], 'no walkover'
    reopen(app, 'Women'); decide(app, 'Women', 'Dee')
    q = open_decision(app)
    assert q['message'] == "Women changed after Cora's Champions result was recorded. Its winner is now Dee.", q
    assert not problems, problems
    app.page.close()


def per_player_correction_case(browser):
    """#210: a division corrected after its player played: only that player's bouts, and those that depended on them."""
    problems = []
    app = local_app(browser, FOUR, problems)
    page = app.page
    gc = bracket_gc(app, ['Open', 'Juniors', 'Masters', 'Women'])
    won = {d: decide(app, d) for d in ('Open', 'Juniors', 'Masters', 'Women')}
    for _ in range(3):
        play_court(app, 'B', [['W', 'M']])
    before = bouts(app, gc)
    assert all(m['done'] for m in before.values()) and len(before) == 3, before

    def correct(div):
        reopen(app, div)
        other = next(e['name'] for d in FOUR if d['name'] == div for e in d['entrants'] if e['name'] != won[div])
        decide(app, div, other)
        return other

    new = correct('Masters')
    assert bouts(app, gc) == before, 'changed without the director'
    q = open_decision(app)
    assert q['choices'] == ['keep', 'rebuild'], q
    assert new in q['message'] and not any(won[d] in q['message'] for d in ('Open', 'Juniors', 'Women')), f'asked about others: {q}'
    choose(app, 'rebuild')
    after = bouts(app, gc)
    assert after['SF1'] == before['SF1'], f'the other semifinal changed: {after["SF1"]}'
    sf2, final = after['SF2'], after['F']
    assert new in (sf2['white'], sf2['red']) and not sf2['done'] and not sf2['wp'] and not sf2['rp'], sf2
    assert not final['done'] and not final['wp'] and not final['rp'], f'the Final that depended on it was kept: {final}'
    assert sorted([final['white'], final['red']])[0] == '', final
    assert not page.locator(sel('grand-champion-decide')).count()

    # "Keep" leaves every result.
    before = bouts(app, gc)
    correct('Open')
    open_decision(app)
    choose(app, 'keep')
    assert bouts(app, gc) == before and not page.locator(sel('grand-champion-decide')).count()

    # A player who has played nothing is replaced without a question (SF2 was emptied above).
    new = correct('Women')
    assert ('Women', new) in comps(app, gc), comps(app, gc)
    app.nav('setup')
    assert not page.evaluate('KSMTest.grandChampionQuestion()') and not page.locator(sel('grand-champion-decide')).count()
    assert not problems, problems
    page.close()


def old_draw_case(browser):
    """Guard (#210): a draw from before this change (no winnerOf) is byte-identical after load and save, and keeps the
    whole-draw question."""
    problems = []
    app = local_app(browser, ON_A[:2], problems)
    page = app.page
    gc = bracket_gc(app, ['Open', 'Women'])
    decide(app, 'Open'); decide(app, 'Women')
    old = app.payload()
    for c in old['state']['singleElimComps'][gc]:
        c.pop('winnerOf', None)
    page.evaluate('p=>KSMTest.app.applyTournamentPayload(p,false)', old)
    play_court(app, 'B', [['W', 'M']])
    same = lambda: page.evaluate('id=>{const s=KSMTest.payload().state;return JSON.stringify([s.singleElimComps[id],s.singleElimNodes[id],s.allMatches[id]])}', gc)
    drawn = same()
    page.evaluate('p=>KSMTest.app.applyTournamentPayload(p,false)', app.payload())
    page.evaluate("KSMTest.saveNow('old draw')")
    assert same() == drawn, 'a played draw from before changed on load and save'
    assert all('winnerOf' not in c for c in app.payload()['state']['singleElimComps'][gc])
    reopen(app, 'Open')
    q = open_decision(app)
    assert q['choices'] == ['keep', 'rebuild'] and 'no longer decided' in q['message'], q
    assert not problems, problems
    page.close()


def double_winner_case(browser):
    """#210: one person wins two divisions. A started place keeps them, else the earlier division; the other waits."""
    divisions = [FOUR[0], FOUR[1], division('Masters', 'A', 'Aki', 'Fay'), FOUR[3]]
    sources = ['Open', 'Juniors', 'Masters', 'Women']
    reason = 'Waiting for the director: who plays for Open'
    problems = []
    # The later division's place has started: it keeps the player.
    app = local_app(browser, divisions, problems)
    gc = bracket_gc(app, sources)
    decide(app, 'Masters', 'Aki'); decide(app, 'Women')
    play_court(app, 'B', [['W', 'M']])
    decide(app, 'Open', 'Aki')
    assert [n for _, n in comps(app, gc)][:3] == ['', '', 'Aki'], comps(app, gc)
    decide(app, 'Juniors')
    shows(app, court_card(app, 'B'), reason, 'Overview')
    app.show_screen('public')
    shows(app, app.page.locator(f'#public {sel("live-court-B")}'), reason, 'Live Scores', visible=False)
    app.open_court('B')
    shows(app, app.page.locator('#score'), reason, 'court and queue')
    app.page.close()
    # Neither has started: the earlier division keeps the place, even when the later one finished first.
    app = local_app(browser, divisions, problems)
    gc = bracket_gc(app, sources)
    decide(app, 'Masters', 'Aki')
    decide(app, 'Open', 'Aki')
    assert [n for _, n in comps(app, gc)] == ['Aki', '', '', ''], comps(app, gc)
    app.nav('setup')
    app.click('grand-champion-withdraw')
    choose(app, 'runner-up')
    assert [n for _, n in comps(app, gc)] == ['Aki', '', 'Fay', ''], comps(app, gc)
    assert not problems, problems
    app.page.close()


def court_readiness_case(browser):
    """#210: a court never lands on a bout that can't start, also when a division is reopened while its bout is open;
    grand champion bouts come after the court's other divisions."""
    problems = []
    app = local_app(browser, ON_A, problems)
    page = app.page
    gc = bracket_gc(app, ['Open', 'Women', 'Masters'], court='A')
    decide(app, 'Open'); decide(app, 'Women')
    assert bouts(app, gc)['SF1']['ready'], f'the semifinal is not ready: {bouts(app, gc)}'
    got = page.evaluate("()=>{KSMTest.app.chooseCourt('B');KSMTest.app.chooseCourt('A');return KSMTest.prepareCourt('A')?.division}")
    assert got == 'Masters', f'Court A plays {got} before its own divisions are done'
    page.close()

    app = local_app(browser, ON_A, problems)
    page = app.page
    gc = bracket_gc(app, ['Open', 'Women', 'Masters'])
    open_winner = decide(app, 'Open'); women = decide(app, 'Women')
    app.open_court('B')
    app.wait_for(lambda: app.court_screen()['white'] == women, message='Court B on the semifinal')
    reopen(app, 'Open')  # its bout is open on Court B
    app.open_court('B')
    screen = app.court_screen()
    assert not screen['white'].startswith('Winner') and not screen['red'].startswith('Winner'), f'court on a waiting bout: {screen}'
    assert page.evaluate("KSMTest.prepareCourt('B')") is None
    page.evaluate("()=>{KSMTest.app.point('W','M');KSMTest.app.nextMatch();KSMTest.app.point('R','K');}")
    assert page.evaluate("KSMTest.app.state.score") == {'W': [], 'R': [], 'WT': 0, 'RT': 0}, 'a waiting court took points for whoever comes next'
    for where, card in (('Overview', lambda: court_card(app, 'B')),
                        ('Live Scores', lambda: (app.show_screen('public'), page.locator(f'#public {sel("live-court-B")}'))[1])):
        got = card()
        got.first.wait_for(state='attached')
        assert not got.locator(sel('live-white-name')).count(), f'{where}: a current match that cannot start: {texts(got, False)}'
    assert not problems, problems
    page.close()


def waiting_wording_case(browser):
    """#210: what the court, queue, Overview, Live Scores, TV and Setup say while the grand champion waits."""
    problems = []
    app = local_app(browser, ON_A, problems, query='?court=B')  # its TV shows Court B
    page = app.page
    bracket_gc(app, ['Open', 'Women', 'Masters'])
    decide(app, 'Open', 'Aki')
    reason = 'Waiting for Women'
    assert status(app) == 'On Court B. Waiting for Women, Masters', status(app)
    shows(app, court_card(app, 'B'), reason, 'Overview')
    for label in ('Winner of Women', 'Winner SF1'):
        shows(app, court_card(app, 'B'), label, 'Overview')
    app.show_screen('public')
    card = page.locator(f'#public {sel("live-court-B")}')
    shows(app, card, 'Waiting for the next match', 'Live Scores', visible=False)
    shows(app, card, reason, 'Live Scores', visible=False)
    page.evaluate("()=>{KSMTest.app.setPublicCourt('B');KSMTest.renderTv();}")
    page.wait_for_selector(sel('tv-waiting'), state='attached')
    assert page.locator(sel('tv-waiting')).text_content() == 'Waiting for the next match'
    assert page.locator(sel('tv-waiting-reason')).text_content() == reason
    cards = page.locator(sel('tv-upcoming-card')).evaluate_all(
        "els=>els.map(e=>['tv-upcoming-white','tv-upcoming-red'].map(id=>e.querySelector(`[data-testid=${id}]`)?.textContent))")
    assert cards == [['Winner of Women', 'Aki'], ['Winner of Masters', 'Winner SF1']], f'TV upcoming matches: {cards}'
    app.open_court('B')
    shows(app, page.locator('#score'), reason, 'court and queue')
    shows(app, page.locator('#score'), 'Winner of Women', 'court queue')
    scoring = [f'{kind}-{side}{letter}' for side in ('white', 'red') for kind, letter in [('point', '-M'), ('point', '-K'), ('point', '-D'), ('point', '-T'), ('hansoku', '')]]
    pressable = lambda: [b for b in [*scoring, 'fusen-gachi', 'next-match'] if page.locator(f'#score {sel(b)}').is_enabled()]
    assert not pressable(), f'buttons that do nothing look active: {pressable()}'
    decide(app, 'Women'); app.open_court('B')
    app.wait_for(lambda: {*scoring, 'fusen-gachi'} <= set(pressable()), message='the buttons on once the semifinal is ready')
    assert not problems, problems
    page.close()


def saved_waiting_case(browser, base):
    """#210: a saved tournament whose grand champion still waits gets its draw when staff open it, not for a spectator."""
    problems = []
    a = KsmApp.open_device(browser, base, 'maker', problems, tournament_name='Saved waiting')
    tid = a.create_tournament(); a.wait_idle()
    a.page.evaluate('entries=>KSMTest.configure(entries)', DIVISIONS[:2])
    a.page.evaluate('KSMTest.app.setDraw({generated:false})')
    gc = bracket_gc(a, ['Open', 'Women'])
    a.save_now(); a.wait_idle()
    a.close()
    record = fetch_record(base, tid)
    payload = record['payload']
    for key in ('allMatches', 'singleElimNodes', 'singleElimComps'):
        payload['state'].get(key, {}).pop(gc, None)
    put_record(base, tid, payload, record['revision'])
    revision = fetch_record(base, tid)['revision']

    ctx = browser.new_context(service_workers='block')
    page = ctx.new_page()
    page.on('pageerror', lambda e: problems.append(f'tv: page error: {e}'))
    page.goto(base + app_path(tid, 'tv', 'B'))
    page.wait_for_selector(sel('tv-display'))
    page.wait_for_timeout(1500)
    ctx.close()
    assert fetch_record(base, tid)['revision'] == revision, 'a TV wrote the tournament'

    b = KsmApp.open_device(browser, base, 'staff', problems, f'?tournament={tid}')
    b.staff_login(); b.wait_idle()
    b.wait_for(lambda: fetch_record(base, tid)['payload']['state']['allMatches'].get(gc), message='the draw saved after staff open it')
    b.wait_idle()
    state = fetch_record(base, tid)['payload']['state']
    assert [(c.get('winnerOf'), c['name']) for c in state['singleElimComps'][gc]] == [('Open', ''), ('Women', '')], state['singleElimComps'][gc]
    assert not problems, problems
    b.close()


def old_device_case(browser, base):
    """#210: a device still on the old app (schema 3) is refused with 426; its scores wait and are saved after a reload."""
    problems = []
    a = KsmApp.open_device(browser, base, 'old tablet', problems, tournament_name='Old tablet')
    tid = a.create_tournament(); a.wait_idle()
    a.page.evaluate('entries=>KSMTest.configure(entries)', DIVISIONS[:1])
    a.save_now(); a.wait_idle()
    point = lambda: next(m for m in fetch_record(base, tid)['payload']['state']['allMatches']['Open'])['wp']
    a.open_court('A')

    def as_old(route):
        route.continue_(headers={**route.request.headers, 'x-ksm-client-schema': '3'})
    a.page.route('**/api/tournaments/**', as_old)
    with a.page.expect_response(lambda r: r.request.method == 'PUT' and f'/api/tournaments/{tid}' in r.url) as saved:
        a.score_point('W', 'M')
    assert saved.value.status == 426, f'an old app\'s save was answered {saved.value.status}'
    a.wait_toast('This device runs an older version of Kendo Shiai Manager. Reload the page to update it, then save again.')
    assert point() == [] and a.outbox(), (point(), a.outbox())
    a.page.unroute('**/api/tournaments/**', as_old)
    a.reload()
    a.wait_generated()
    a.wait_idle()
    assert point() == ['M'], f'the refused score was lost: {point()}'
    assert not problems, problems
    a.close()


def two_devices_case(browser, base):
    """#210: two staff devices see one early draw; no repeated saves after a fill; a director's decision survives a
    save conflict."""
    problems = []
    a = KsmApp.open_device(browser, base, 'A', problems, tournament_name='Early draw sync')
    tid = a.create_tournament(); a.wait_idle()
    a.page.evaluate('entries=>KSMTest.configure(entries)', ON_A[:2])
    a.page.evaluate('KSMTest.app.setDraw({generated:false})')
    gc = bracket_gc(a, ['Open', 'Women'])
    a.save_now(); a.wait_idle()
    b = KsmApp.open_device(browser, base, 'B', problems, f'?tournament={tid}')
    b.staff_login(); b.wait_idle(); b.watch_conflicts()
    assert comps(b, gc) == [('Open', ''), ('Women', '')], comps(b, gc)

    def settled(what):
        a.wait_idle(); b.wait_idle()
        record = fetch_record(base, tid)
        for app in (a, b):
            app.wait_revision(record['revision']); app.wait_idle()
        b.page.wait_for_timeout(1500)
        assert fetch_record(base, tid)['revision'] == record['revision'], f'{what}: the devices keep saving'
        for app in (a, b):
            assert app.payload()['state']['allMatches'][gc] == record['payload']['state']['allMatches'][gc], f'{what}: {app.name} differs'

    winner = decide(a, 'Open')
    settled('a fill')
    assert comps(b, gc)[0] == ('Open', winner), comps(b, gc)
    decide(a, 'Women')
    settled('both filled')
    play_court(a, 'B', [['W', 'M']])
    settled('played')
    final = gc_matches(a, gc)
    reopen(a, 'Open')
    decide(a, 'Open', 'Ben' if winner == 'Aki' else 'Aki')
    settled('corrected')
    b.hold_next_save()
    open_decision(b)
    choose(b, 'keep')
    b.wait_held_save()
    a.page.evaluate("id=>KSMTest.updateGrandChampion(id,{awardMode:'top2'})", gc)
    a.save_now(); a.wait_idle()
    b.release_save()
    settled('decision')
    assert b.conflicts(), 'no save conflict'
    for app in (a, b):
        app.nav('setup')
        assert not app.page.locator(sel('grand-champion-decide')).count() and not app.page.evaluate('KSMTest.grandChampionQuestion()'), f'{app.name}: the decision was lost'
        assert gc_matches(app, gc) == final
    assert not problems, problems
    a.close(); b.close()


def on_court(app, court='B'):
    """What `court`'s own screen shows and where its shared pointer is, with nothing pressed."""
    app.page.evaluate('KSMTest.app.renderScore()')
    screen = app.court_screen()
    return screen['division'], app.page.evaluate('c=>KSMTest.app.state.courtState[c].division', court), {screen['white'], screen['red']}


def court_moves_on_case(browser):
    """#210 review: a court whose grand champion has no match to play goes on to the next ready match on that court by
    itself, never off a match in use, nor off a grand champion that can be played. A pool of winners changes nothing."""
    problems = []
    women_on_b = [ON_A[0], division('Women', 'B', 'Cora', 'Dee')]

    def ready_on_b(divisions=women_on_b):
        """The grand champion open on Court B, both players known, nothing scored."""
        app = local_app(browser, divisions, problems)
        gc = bracket_gc(app, ['Open', 'Women'])
        decide(app, 'Open')
        app.open_court('B')
        app.page.evaluate("()=>{KSMTest.app.selectScorekeeperDivision('Women');KSMTest.play([['W','M']]);}")
        app.switch_division('Champions')
        app.wait_for(lambda: app.court_screen()['division'] == 'Champions', message='the grand champion open on Court B')
        return app, gc

    # The director reopens Women while the grand champion is open there with no points.
    app, gc = ready_on_b()
    reopen(app, 'Women')
    assert on_court(app) == ('Women', 'Women', {'Cora', 'Dee'}), f'Women reopened: {on_court(app)}'
    assert app.page.evaluate("KSMTest.app.buildTV3ViewModel('B').match?.division") == 'Women'
    app.page.close()

    # Not off a match with a point, a hansoku or its clock started.
    for what in ('point', 'hansoku', 'clock'):
        app, gc = ready_on_b()
        if what == 'point':
            app.score_point('W', 'M')
        elif what == 'hansoku':
            app.hansoku('W')
        else:
            app.wait_timer_mounted()
            app.click('timer-toggle')
            app.wait_for(lambda: app.timer()['status'] == 'Running', message='the clock started')
        reopen(app, 'Women')
        got = on_court(app)
        assert got[:2] == ('Champions', gc), f'the court left a match with a {what}: {got}'
        app.page.close()

    # A match moved to the court, ready at once or later (its last match is decided on Court A).
    for later in (False, True):
        app = local_app(browser, [division('Open', 'A', 'Aki', 'Ben', 'Cal', 'Dan'), ON_A[1]], problems)
        gc = bracket_gc(app, ['Open', 'Women'])
        app.open_court('B')
        assert on_court(app)[:2] == ('Champions', gc), on_court(app)
        key = app.page.evaluate("f=>KSMTest.app.matchCourtKey(KSMTest.app.state.allMatches.Open.find(m=>f?m.elimNodeId==='F':m.white&&m.red))", later)
        assert app.page.evaluate("k=>KSMTest.app.KSMCommands.moveMatches('Open',[k],'B')", key) == {'ok': True}
        if later:
            assert on_court(app)[:2] == ('Champions', gc), 'the moved Final cannot start yet'
            for _ in range(2):
                decide(app, 'Open')
            app.open_court('B')
        assert on_court(app)[:2] == ('Open', 'Open'), f'moved, ready {"later" if later else "at once"}: {on_court(app)}'
        app.page.close()

    # Picked by hand, with a match that can start: it stays, though Masters is ready on this court too.
    app, gc = ready_on_b([*women_on_b, division('Masters', 'B', 'Eli', 'Fay')])
    app.page.evaluate('KSMTest.app.renderAll()')
    assert on_court(app)[:2] == ('Champions', gc), on_court(app)
    app.open_court('B')
    assert on_court(app)[:2] == ('Champions', gc), on_court(app)
    app.page.close()
    assert not problems, problems


def idle_court_pool_case(browser):
    """#210 review: a court with nothing of its own does not go to a pool of winners when it is drawn (as before)."""
    problems = []
    app = local_app(browser, ON_A, problems)
    pool = app.page.evaluate("KSMTest.addGrandChampion(['Open','Women','Masters'],{court:'B',name:'Pool',format:'Round Robin'})")
    app.page.evaluate('KSMTest.app.generatePools({validated:true})')
    was = app.page.evaluate('KSMTest.app.state.courtState.B')
    for div in ('Open', 'Women', 'Masters'):
        decide(app, div)
    assert gc_matches(app, pool), 'the pool is not drawn'
    got = app.page.evaluate('KSMTest.app.state.courtState.B')
    assert got['division'] == was['division'], f'a newly drawn pool opened itself on an idle court: {was} -> {got}'
    app.page.close()
    assert not problems, problems


def court_moves_on_devices_case(browser, base):
    """#210 review: the same with the director on another device, the TV and the overlay, and after a reload."""
    problems = []
    a = KsmApp.open_device(browser, base, 'A', problems, tournament_name='Court moves on')
    tid = a.create_tournament(); a.wait_idle()
    a.page.evaluate('entries=>KSMTest.configure(entries)', [ON_A[0], division('Women', 'B', 'Cora', 'Dee')])
    a.page.evaluate('KSMTest.app.setDraw({generated:false})')
    bracket_gc(a, ['Open', 'Women'])
    decide(a, 'Open'); a.save_now(); a.wait_idle()
    b = KsmApp.open_device(browser, base, 'B', problems, f'?tournament={tid}')
    b.staff_login(); b.wait_idle(); b.open_court('B')
    b.score_point('W', 'M'); b.next_match(); b.wait_idle()
    b.switch_division('Champions'); b.wait_idle()
    ctx = browser.new_context(service_workers='block')
    tv, overlay = ctx.new_page(), ctx.new_page()
    tv.goto(base + app_path(tid, 'tv', 'B')); tv.wait_for_selector(sel('tv-display'))
    overlay.goto(f'{base}/t/{tid}/overlay/b'); overlay.wait_for_selector(sel('overlay-info'))
    a.wait_revision(fetch_record(base, tid)['revision'])
    reopen(a, 'Women'); a.save_now(); a.wait_idle()
    b.wait_revision(fetch_record(base, tid)['revision'])
    b.wait_for(lambda: b.court_screen()['division'] == 'Women', message='Court B on the reopened Women final')
    for page, testid in ((tv, 'tv-display'), (overlay, 'overlay')):
        page.wait_for_function("id=>{const t=document.querySelector(`[data-testid=${id}]`)?.innerText||'';return /cora/i.test(t)&&/dee/i.test(t)&&!/aki/i.test(t)}", arg=testid)
    b.reload(); b.wait_idle(); b.open_court('B')
    assert b.court_screen()['division'] == 'Women', b.court_screen()
    ctx.close()
    assert not problems, problems
    a.close(); b.close()


def kept_draw_case(browser, base):
    """#210 review: the director changes the grand champion while Court B scores its first point (two saves meet). The
    started draw is kept, on its court; its row says the same again, the director is told, and Withdraw offers its divisions."""
    problems = []
    divisions = [*ON_A, division('Juniors', 'A', 'Gus', 'Hal')]
    cases = [('its divisions', {'sources': ['Open', 'Juniors', 'Masters']}, ('director',)),
             ('its divisions', {'sources': ['Masters', 'Women', 'Open']}, ('director',)),
             ('its format', {'format': 'Round Robin'}, ('director', 'court')),
             ('its court', {'court': 'A'}, ('director', 'court')),
             (None, None, ('director',))]  # removed
    for what, patch, order in cases:
        for offline in order:  # whose save comes second
            tag = f'{patch or "removed"}, the {offline} saves second'
            a = KsmApp.open_device(browser, base, 'A', problems, tournament_name=f'Kept draw {cases.index((what, patch, order))} {offline}')
            tid = a.create_tournament(); a.wait_idle()
            a.page.evaluate('entries=>KSMTest.configure(entries)', divisions)
            a.page.evaluate('KSMTest.app.setDraw({generated:false})')
            gc = bracket_gc(a, ['Open', 'Women', 'Masters'])
            decide(a, 'Open', 'Aki'); decide(a, 'Women', 'Cora')
            a.save_now(); a.wait_idle()
            b = KsmApp.open_device(browser, base, 'B', problems, f'?tournament={tid}')
            b.staff_login(); b.wait_idle(); b.open_court('B')
            b.wait_for(lambda: b.court_screen()['white'] == 'Cora', message='Court B on the semifinal')
            first, second = (b, a) if offline == 'director' else (a, b)
            second.page.context.set_offline(True)
            if patch:
                assert a.page.evaluate('([id,p])=>KSMTest.updateGrandChampion(id,p)', [gc, patch]) is None
            else:
                assert a.page.evaluate('id=>KSMTest.removeGrandChampion(id)', gc)
            b.score_point('W', 'M')
            first.save_now(); first.wait_idle()
            second.page.context.set_offline(False); second.save_now()
            for app in (first, second):
                app.wait_idle()
            a.page.wait_for_timeout(4000)  # the edit's own delayed save (3 s) is done
            record = fetch_record(base, tid)
            a.page.wait_for_timeout(4000)
            assert fetch_record(base, tid)['revision'] == record['revision'], f'{tag}: the devices keep saving'
            for app in (a, b):
                app.wait_revision(record['revision']); app.wait_idle()
            state = record['payload']['state']
            row = next((g for g in state['grandChampions'] if g['id'] == gc), None)
            assert row and (row['sources'], row['format'], row['court'], state['divisionCourts'][gc]) == (['Open', 'Women', 'Masters'], 'Single Elimination', 'B', 'B'), f'{tag}: {row}'
            sf1 = next(m for m in state['allMatches'][gc] if m['elimNodeId'] == 'SF1')
            assert (sf1['white'], sf1['red'], sf1['wp']) == ('Cora', 'Aki', ['M']), f'{tag}: the point: {sf1}'
            assert {m['court'] for m in state['allMatches'][gc]} == {'B'}, f'{tag}: the started match left its court'
            screen = b.court_screen()
            assert (screen['white'], screen['white_points']) == ('Cora', 'M'), f'{tag}: {screen}'
            told = 'Champions: a match had already started, so ' + (f'your change to {what} was not applied.' if patch else 'it was not removed.')
            assert told in a.page.evaluate('KSMTest.toasts()'), f'{tag}: {a.page.evaluate("KSMTest.toasts()")}'
            assert told not in b.page.evaluate('KSMTest.toasts()'), f'{tag}: the court is told of a change it did not make'
            if patch and patch.get('sources', ['', ''])[1] == 'Juniors':
                # Women is offered in Withdraw once its match is no longer started.
                b.undo(); b.wait_idle(); a.wait_revision(fetch_record(base, tid)['revision'])
                a.nav('setup')
                a.page.evaluate('id=>window.ksmOpenGrandChampionWithdraw(id)', gc)
                assert {'source:Open', 'source:Women'} <= set(a.page.evaluate('KSMTest.grandChampionQuestion()')['choices']), f'{tag}: Withdraw'
            a.close(); b.close()
    assert not problems, problems


NEW_LOCAL = [early_bracket_case, partial_stand_in_case, walkover_correction_case, per_player_correction_case, old_draw_case, double_winner_case,
             court_readiness_case, waiting_wording_case, court_moves_on_case, idle_court_pool_case]
NEW_CLOUD = [saved_waiting_case, old_device_case, two_devices_case, court_moves_on_devices_case, kept_draw_case]


def status(app):
    app.nav('setup')
    return app.page.locator(sel('grand-champion-status')).first.inner_text()


def open_decision(app):
    """Setup: the director's question opens when Setup shows (else its row's Decide…)."""
    app.nav('setup')
    if not app.page.evaluate('KSMTest.grandChampionQuestion()'):
        app.page.wait_for_selector(sel('grand-champion-decide'))
        app.click('grand-champion-decide')
    return app.page.evaluate('KSMTest.grandChampionQuestion()')


def result_cards(app):
    """Results page: {card title: its In Progress message} for the cards without placings."""
    app.nav('results')
    return app.page.evaluate("""() => Object.fromEntries([...document.querySelectorAll('#results .result-progress-card')]
      .map(c => [c.querySelector('[data-testid="result-card-title"]').textContent.trim(), c.querySelector('.result-progress-message')?.textContent.trim()]))""")


def choose(app, choice):
    """Answer the open grand champion question by clicking its button."""
    app.page.wait_for_selector(f'{sel("grand-champion-choice")}[data-choice="{choice}"]')
    app.page.click(f'{sel("grand-champion-choice")}[data-choice="{choice}"]')


def local_cases(browser):
    problems = []
    page = browser.new_page(viewport={'width': 1280, 'height': 900})
    app = KsmApp.local(page, problems=problems, query='?court=B')  # its TV shows Court B
    app.expect_dialog('Create Staff password')  # an offline page's autosave offers the cloud
    app.configure(DIVISIONS[:2])
    # Setup: add the row with the island's controls (before the draw).
    page.evaluate('KSMTest.app.setDraw({generated:false});KSMTest.app.renderAll()')
    app.nav('setup')
    # One grand champion for now: the Enabled switch adds it (no Add button, no Order).
    assert not page.locator(sel('grand-champion-add')).count() and not page.locator(sel('grand-champion-up')).count()
    page.select_option(sel('grand-champion-enabled'), 'Enabled')
    page.wait_for_selector(sel('grand-champion-row'))
    assert 'Choose at least two divisions' in status(app)
    for div in ('Women', 'Open'):  # divisions as chips: picked from the list (each goes in at its running-order place)
        page.select_option(sel('grand-champion-source-add'), div)
    page.wait_for_function("KSMTest.grandChampions()[0]?.sources.length===2")
    chips = lambda: page.eval_on_selector_all(sel('grand-champion-chip'), 'els=>els.map(e=>e.dataset.division)')
    assert chips() == ['Open', 'Women'], chips()
    assert not page.locator(sel('grand-champion-bracket')).count(), 'two divisions: one match, no bracket to arrange'
    # A chip's × takes the division off again.
    page.locator(f'{sel("grand-champion-chip")}[data-division="Women"] {sel("grand-champion-source-remove")}').click()
    page.wait_for_function("KSMTest.grandChampions()[0]?.sources.length===1")
    page.select_option(sel('grand-champion-source-add'), 'Women')
    page.select_option(sel('grand-champion-court'), 'B')
    page.select_option(sel('grand-champion-awardMode'), 'top2')
    name = page.locator(sel('grand-champion-name'))
    name.fill('Grand Champion 2026'); name.press('Enter')
    page.wait_for_function("KSMTest.grandChampions()[0]?.name==='Grand Champion 2026'")
    assert page.locator(sel('grand-champion-format')).is_disabled(), 'two sources always play one match'
    assert 'from three' in page.locator(sel('grand-champion-format')).get_attribute('title')
    row = page.evaluate('KSMTest.grandChampions()[0]')
    gc = row['id']
    assert row['sources'] == ['Open', 'Women'] and row['court'] == 'B' and row['awardMode'] == 'top2', row
    assert 'Waiting for Open, Women' in status(app)
    page.evaluate('KSMTest.app.generatePools({validated:true})')
    # Results has a card for it before it is drawn (owner request): waiting for its source divisions.
    assert 'Grand Champion 2026' in result_cards(app), result_cards(app)
    app.nav('setup')
    # #210: drawn at once, but no match has started: still editable.
    assert not page.locator(sel('grand-champion-court')).is_disabled() and not page.locator(sel('grand-champion-enabled')).is_disabled(), 'locked before its draw'
    assert not page.locator(sel('grand-champion-note')).count()

    # Fill-in (#210): the Final on Court B (Encho) is drawn at once; each place fills as its division finishes.
    assert names_of(gc_matches(app, gc)) == [['', '']], gc_matches(app, gc)
    assert play_court(app, 'A', [['W', 'M']]) == 'Open'
    assert sorted(names_of(gc_matches(app, gc))[0])[0] == '', gc_matches(app, gc)
    assert status(app) == 'On Court B. Waiting for Women', status(app)
    assert play_court(app, 'B', [['W', 'M']]) == 'Women'
    final = gc_matches(app, gc)
    assert len(final) == 1 and final[0]['position'] == 'Final' and final[0]['court'] == 'B', final
    open_winner = page.evaluate("KSMTest.finalState().Open.placements[0].name")
    women_winner = page.evaluate("KSMTest.finalState().Women.placements[0].name")
    assert sorted([final[0]['white'], final[0]['red']]) == sorted([open_winner, women_winner]), final
    assert 'Ready on Court B' in status(app)
    # #210: ready but not started: still editable (it locks at its first point, below).
    assert not page.locator(sel('grand-champion-court')).is_disabled() and not page.locator(sel('grand-champion-enabled')).is_disabled(), 'locked before its first point'
    assert not page.locator(sel('grand-champion-note')).count()

    # The court queue: Court B's division list has it, and Continue goes there.
    app.open_court('B')
    assert 'Grand Champion 2026' in app.division_options()
    page.wait_for_selector(sel('court-continue'))
    assert page.locator(sel('court-continue')).inner_text() == 'Continue to Grand Champion 2026 →'
    app.click('court-continue')
    assert page.evaluate("KSMTest.app.state.courtState.B.division") == gc

    # Corrected before the start (Undo of the Open final on Court A): its place waits, then refills.
    app.open_court('A')
    app.undo()  # Next Match: the Open final is open again
    page.wait_for_function("id=>KSMTest.app.state.singleElimComps[id]?.[0]?.name===''", arg=gc)
    app.undo()  # and its point
    assert status(app) == 'On Court B. Waiting for Open', status(app)
    open_runner_up = 'Ben' if open_winner == 'Aki' else 'Aki'
    app.open_court('A')
    page.evaluate("KSMTest.play([['R','M']])")  # the other side wins this time
    corrected = page.evaluate("KSMTest.finalState().Open.placements[0].name")
    assert corrected == open_runner_up, corrected
    final = gc_matches(app, gc)
    assert corrected in (final[0]['white'], final[0]['red']), 'not refilled with the corrected winner'

    # Corrected after the start: the court is told, the director decides in Setup (keep).
    app.open_court('B')
    app.switch_division('Grand Champion 2026')
    app.score_point('W', 'M')
    page.wait_for_function('id=>KSMTest.app.state.allMatches[id][0].wp.length===1', arg=gc)
    app.nav('setup')
    assert page.locator(sel('grand-champion-court')).is_disabled() and not page.locator(sel('grand-champion-awardMode')).is_disabled(), 'not locked once started'
    assert page.locator(sel('grand-champion-enabled')).is_disabled(), 'a started grand champion can be switched off'
    assert page.locator(sel('grand-champion-court')).get_attribute('title').startswith('Fixed')
    assert 'fixed' in page.locator(sel('grand-champion-note')).inner_text()

    def decide_open_again(side):
        app.open_court('A')
        app.undo()  # the Open final's Next Match
        app.undo()  # its point
        page.evaluate("s=>KSMTest.play([[s,'M']])", side)
        return page.evaluate("KSMTest.finalState().Open.placements[0].name")

    assert decide_open_again('W') == open_winner
    app.wait_toast('Grand Champion 2026: a source division changed after it started. The director decides in Setup.')
    assert gc_matches(app, gc)[0]['wp'] == ['M'], 'a started grand champion changed without the director'
    assert not page.evaluate('KSMTest.grandChampionQuestion()'), 'a court device was asked (only Setup asks)'
    q = open_decision(app)
    assert q['choices'] == ['keep', 'rebuild'] and open_winner in q['message'] and women_winner not in q['message'], q
    choose(app, 'keep')
    final = gc_matches(app, gc)
    assert final[0]['wp'] == ['M'] and corrected in (final[0]['white'], final[0]['red']), f'keep did not keep the match: {final}'
    assert not page.locator(sel('grand-champion-decide')).count()
    # Its point undone on Court B: not started, so the new winner goes in without a question.
    app.open_court('B')
    app.switch_division('Grand Champion 2026')
    app.undo()
    page.wait_for_function("([id,n])=>[KSMTest.app.state.allMatches[id][0].white,KSMTest.app.state.allMatches[id][0].red].includes(n)", arg=[gc, open_winner])
    # Started again, corrected again: asked again; "put the new winner in" deletes that player's bout.
    app.score_point('W', 'M')
    assert decide_open_again('R') == corrected
    assert corrected in open_decision(app)['message']
    choose(app, 'rebuild')
    final = gc_matches(app, gc)
    assert final[0]['wp'] == [] and not final[0]['done'], 'the old score stayed with the new winner'
    assert corrected in (final[0]['white'], final[0]['red']), final
    assert decide_open_again('W') == open_winner  # not started: it just follows
    assert open_winner in (gc_matches(app, gc)[0]['white'], gc_matches(app, gc)[0]['red'])

    # A winner withdraws: the director chooses the runner-up.
    app.nav('setup')
    app.click('grand-champion-withdraw')
    choose(app, 'source:Open')
    q = page.evaluate('KSMTest.grandChampionQuestion()')
    assert q['choices'] == ['runner-up', 'fusen-sho', 'cancel'], q
    choose(app, 'runner-up')
    final = gc_matches(app, gc)
    assert open_runner_up in (final[0]['white'], final[0]['red']), 'the runner-up did not step in'
    assert f'{open_runner_up} (for Open, runner-up)' in status(app)
    # Review #86: a runner-up standing in is not withdrawn again here (that is the court's Fusen-sho).
    app.click('grand-champion-withdraw')
    q = page.evaluate('KSMTest.grandChampionQuestion()')
    assert 'source:Open' not in q['choices'], q
    choose(app, q['choices'][0]); choose(app, 'cancel')

    # Encho: a tie is refused; then a winner gives the Grand Champion award everywhere.
    app.open_court('B')
    app.switch_division('Grand Champion 2026')
    app.score_point('W', 'M'); app.score_point('R', 'K')
    page.wait_for_function('id=>KSMTest.app.state.allMatches[id][0].rp.length===1', arg=gc)
    assert page.locator(sel('next-match')).is_disabled(), 'a tie could end the grand champion (Encho)'
    app.score_point('R', 'M')
    app.next_match(settle=True)
    placements = page.evaluate('id=>KSMTest.finalState()[id].placements', gc)
    champion = final[0]['red']
    runner_up = final[0]['white']
    assert placements == [{'place': 'Grand Champion', 'name': champion}, {'place': 'Runner-up', 'name': runner_up}], placements
    assert app.placements()['Grand Champion 2026'] == [('Grand Champion', champion), ('Runner-up', runner_up)]
    assert 'Grand Champion: ' + champion in status(app)
    page.evaluate("()=>{KSMTest.app.setPublicCourt('B');KSMTest.renderTv();}")
    page.wait_for_function("document.querySelector('[data-testid=tv-division]')?.textContent==='Grand Champion 2026'")
    tv = app.tv_screen()
    assert tv['complete'] and tv['division'] == 'Grand Champion 2026', tv
    shown = page.locator(f'{sel("tv-display")} {sel("division-complete")}').inner_text()
    assert 'Grand Champion' in shown and champion in shown and 'Runner-up' in shown, shown
    page.evaluate("id=>KSMTest.updateGrandChampion(id,{awardMode:'top1'})", gc)
    app.nav('setup'); app.click('setup-export-results')
    printed = page.locator('#printBody').inner_text()
    assert 'Grand Champion 2026' in printed and champion in printed and gc not in printed, printed
    assert 'Runner-up' not in printed, 'award mode change did not reach print'
    assert not problems, problems
    page.close()


def pool_and_fusen_cases(browser):
    """Three sources as a pool of winners; a winner withdraws by Fusen-sho; a duplicate winner."""
    problems = []
    page = browser.new_page(viewport={'width': 1280, 'height': 900})
    app = KsmApp.local(page, problems=problems)
    app.expect_dialog('Create Staff password')
    app.configure(DIVISIONS)
    page.evaluate('KSMTest.app.setDraw({generated:false})')
    gc = page.evaluate("KSMTest.addGrandChampion(['Open','Women','Masters'],{format:'Round Robin',court:'A',name:'Champions Pool'})")
    assert page.evaluate("id=>KSMTest.updateGrandChampion(id,{format:'Round Robin'})", gc) is None
    page.evaluate('KSMTest.app.generatePools({validated:true})')
    for court in ('A', 'B', 'A'):
        play_court(app, court, [['W', 'M']])
    pool = gc_matches(app, gc)
    assert len(pool) == 3 and all(m['court'] == 'A' and not m['championship'] for m in pool), pool
    women = page.evaluate("KSMTest.finalState().Women.placements[0].name")
    app.nav('setup')
    app.click('grand-champion-withdraw')
    choose(app, 'source:Women')
    choose(app, 'fusen-sho')
    pool = gc_matches(app, gc)
    lost = [m for m in pool if women in (m['white'], m['red'])]
    assert len(lost) == 2 and all(m['done'] and m['winner'] != women and ['F', 'F'] in (m['wp'], m['rp']) for m in lost), lost
    assert not [m for m in pool if women not in (m['white'], m['red'])][0]['done']
    assert f'{women} (withdrew: Fusen-sho)' in status(app)
    play_court(app, 'A', [['W', 'M']])
    placements = page.evaluate('id=>KSMTest.finalState()[id].placements', gc)
    assert [p['place'] for p in placements] == ['Grand Champion'] and placements[0]['name'] != women, placements
    # Review #86: switching a source division off after the grand champion was played keeps it.
    played = gc_matches(app, gc)
    page.evaluate("KSMTest.app.toggleDivision('Masters',false);KSMTest.saveNow('source off')")
    assert gc_matches(app, gc) == played, 'a played grand champion was deleted when a source was switched off'
    page.evaluate("KSMTest.app.toggleDivision('Masters',true)")

    # The same person won two sources: no draw until the director picks the runner-up for one.
    page.evaluate("""()=>{const st=KSMTest.app.state;KSMTest.app.setDraw({generated:false});
      KSMTest.app.setPeople({competitors:st.competitors.map(c=>c.division==='Masters'&&c.name==='Eli'?{...c,name:'Aki',dojo:'Aki Dojo'}:c)});}""")
    dup = page.evaluate("KSMTest.addGrandChampion(['Open','Masters'],{name:'Twice'})")
    page.evaluate('KSMTest.app.generatePools({validated:true})')
    page.evaluate("""()=>{for(let i=0;i<4;i++){const m=KSMTest.prepareCourt('A');if(!m)break;KSMTest.play([[m.white==='Aki'?'W':'R','M']]);}}""")
    assert names_of(gc_matches(app, dup)) in ([['', 'Aki']], [['Aki', '']]), f'drew the same person twice: {gc_matches(app, dup)}'
    app.nav('setup')
    rows = page.locator(sel('grand-champion-status')).all_text_contents()
    assert any('The same person won Masters' in t for t in rows), rows
    page.locator(sel('grand-champion-withdraw')).last.click()
    q = page.evaluate('KSMTest.grandChampionQuestion()')
    assert q['choices'] == ['runner-up', 'cancel'], q
    choose(app, 'runner-up')
    final = gc_matches(app, dup)
    assert sorted([final[0]['white'], final[0]['red']]) == ['Aki', 'Fay'], final

    # PR review: a pool of winners under way; a winner who has not played yet withdraws, the runner-up
    # takes their place (no question, nothing played touched).
    page.evaluate("""()=>{const st=KSMTest.app.state;KSMTest.app.setDraw({generated:false});
      KSMTest.app.setPeople({competitors:st.competitors.map(c=>c.division==='Masters'&&c.name==='Aki'?{...c,name:'Eli',dojo:'Eli Dojo'}:c)});}""")
    sub = page.evaluate("KSMTest.addGrandChampion(['Open','Women','Masters'],{format:'Round Robin',court:'B',name:'Sub Pool'})")
    page.evaluate('KSMTest.app.generatePools({validated:true})')
    for court in ('A', 'B', 'A'):
        play_court(app, court, [['W', 'M']])
    pool = gc_matches(app, sub)
    page.evaluate("id=>{const m=KSMTest.prepareCourt('B');KSMTest.play([['W','M']]);}", sub)
    pool = gc_matches(app, sub)
    first = next(m for m in pool if m['done'])
    winners = {d: page.evaluate(f"KSMTest.finalState()['{d}'].placements[0].name") for d in ('Open', 'Women', 'Masters')}
    waiting_source, waiting_player = next((d, n) for d, n in winners.items() if n not in (first['white'], first['red']))
    app.nav('setup')
    page.locator(sel('grand-champion-withdraw')).last.click()
    choose(app, 'source:' + waiting_source)
    choose(app, 'runner-up')
    assert not page.evaluate('KSMTest.grandChampionQuestion()'), 'asked although nothing of theirs was played'
    after = gc_matches(app, sub)
    runner_up = page.evaluate(f"KSMTest.finalState()['{waiting_source}'].placements[1].name")
    assert next(m for m in after if m['done']) == first, 'a played bout changed'
    names = {n for m in after for n in (m['white'], m['red'])}
    assert runner_up in names and waiting_player not in names, after
    assert not problems, problems
    page.close()


def moved_court_cases(browser):
    """#13: a grand champion moved to the other court stays there through Undo and a redraw, until its row changes."""
    problems = []
    page = browser.new_page(viewport={'width': 1280, 'height': 900})
    app = KsmApp.local(page, problems=problems)
    app.expect_dialog('Create Staff password')
    app.configure(DIVISIONS[:2])
    page.evaluate('KSMTest.app.setDraw({generated:false})')
    gc = page.evaluate("KSMTest.addGrandChampion(['Open','Women'],{court:'B',name:'Moved GC'})")
    page.evaluate('KSMTest.app.generatePools({validated:true})')
    play_court(app, 'A', [['W', 'M']])
    play_court(app, 'B', [['W', 'M']])
    key = page.evaluate('id=>KSMTest.app.matchCourtKey(KSMTest.payload().state.allMatches[id][0])', gc)
    entries = lambda: page.evaluate('id=>KSMTest.payload().state.matchCourts?.[id]||{}', gc)
    queued = lambda c: 'Moved GC' in page.evaluate('c=>JSON.stringify(KSMTest.app.courtSummaryFor(c))', c)
    result = page.evaluate("([d,k])=>KSMTest.app.KSMCommands.moveMatches(d,[k],'A')", [gc, key])
    assert result == {'ok': True}, result
    assert gc_matches(app, gc)[0]['court'] == 'A' and entries() == {key: 'A'}

    app.open_court('A')
    app.undo()  # the Open final's Next Match: the grand champion's Open place waits again
    waits = "id=>KSMTest.app.state.singleElimComps[id]?.[0]?.name===''"
    page.wait_for_function(waits, arg=gc)
    assert entries() == {key: 'A'}, f'the move went with the emptied place: {entries()}'
    assert queued('A') and not queued('B'), 'the waiting grand champion stays on its moved court'
    app.undo()  # its point
    app.open_court('A')
    page.evaluate("KSMTest.play([['R','M']])")  # drawn again, other players
    final = gc_matches(app, gc)
    assert final and final[0]['court'] == 'A' and entries() == {key: 'A'}, (final, entries())

    # Its court chosen in Setup before the draw: the move is forgotten.
    app.open_court('A')
    app.undo()
    page.wait_for_function(waits, arg=gc)
    assert page.evaluate("id=>KSMTest.updateGrandChampion(id,{court:'A'})", gc) is None
    assert page.evaluate("id=>KSMTest.updateGrandChampion(id,{court:'B'})", gc) is None
    assert not entries(), entries()
    page.evaluate("KSMTest.play([['R','M']])")
    assert gc_matches(app, gc)[0]['court'] == 'B'

    # Moved again, then the row removed before the draw.
    assert page.evaluate("([d,k])=>KSMTest.app.KSMCommands.moveMatches(d,[k],'A')", [gc, key]) == {'ok': True}
    app.open_court('A')
    app.undo()
    page.wait_for_function(waits, arg=gc)
    assert page.evaluate("id=>KSMTest.removeGrandChampion(id)", gc)
    assert not entries(), entries()
    assert not problems, problems
    page.close()


def merge_cases(browser, base):
    """Two devices: Setup edits of the same row race (409), and both finish a source at once."""
    problems = []
    a = KsmApp.open_device(browser, base, 'A', problems, tournament_name='Grand champion sync')
    tid = a.create_tournament(); a.wait_idle()
    a.page.evaluate('entries=>KSMTest.configure(entries)', DIVISIONS[:2])
    a.page.evaluate('KSMTest.app.setDraw({generated:false})')
    gc = a.page.evaluate("KSMTest.addGrandChampion(['Open','Women'],{court:'A'})")
    a.save_now(); a.wait_idle()
    b = KsmApp.open_device(browser, base, 'B', problems, f'?tournament={tid}')
    b.staff_login(); b.wait_idle(); b.watch_conflicts()

    def race(mine, theirs):
        a.wait_idle(); b.wait_idle()
        b.hold_next_save(); mine()
        b.page.evaluate("KSMTest.saveNow('Grand champion race')")
        b.wait_held_save()
        theirs(); a.save_now(); a.wait_idle()
        b.release_save(); b.wait_idle()
        rev = fetch_record(base, tid)['revision']; a.wait_revision(rev); b.wait_revision(rev)
        return fetch_record(base, tid)['payload']['state']

    st = race(lambda: b.page.evaluate("id=>KSMTest.updateGrandChampion(id,{court:'B'})", gc),
              lambda: a.page.evaluate("id=>KSMTest.updateGrandChampion(id,{name:'Kings and Queens',awardMode:'top2'})", gc))
    row = st['grandChampions'][0]
    assert (row['court'], row['name'], row['awardMode']) == ('B', 'Kings and Queens', 'top2'), row
    assert st['divisionCourts'][gc] == 'B'
    st = race(lambda: b.page.evaluate("id=>KSMTest.updateGrandChampion(id,{court:'A'})", gc),
              lambda: a.page.evaluate("id=>KSMTest.removeGrandChampion(id)", gc))
    assert st.get('grandChampions') == [], 'a removed row came back'
    assert 'Grand champion' in b.page.evaluate('KSMTest.diagnostics().mergeConflicts'), b.page.evaluate('KSMTest.diagnostics()')

    # Both sources finish at once on two devices (B's save meets A's): one draw, both winners.
    a.page.evaluate('KSMTest.app.setDraw({generated:false})')
    gc = a.page.evaluate("KSMTest.addGrandChampion(['Open','Women'],{court:'B',name:'Grand Champion'})")
    a.page.evaluate('KSMTest.app.generatePools({validated:true})')
    a.save_now(); a.wait_idle(); b.wait_revision(fetch_record(base, tid)['revision'])
    st = race(lambda: play_court(b, 'B', [['W', 'M']]), lambda: play_court(a, 'A', [['W', 'M']]))
    rev = fetch_record(base, tid)['revision']
    final = st['allMatches'].get(gc) or []
    winners = {st_div: next(m for m in st['allMatches'][st_div] if m.get('position') == 'Final') for st_div in ('Open', 'Women')}
    assert all(m['done'] for m in winners.values()), 'a source result was lost in the race'
    assert len(final) == 1 and final[0]['white'] and final[0]['red'], final
    for device in (a, b):
        device.wait_revision(rev)
        assert device.payload()['state']['allMatches'][gc] == final, f'{device.name} has another draw'

    # Court B scores the grand champion while A corrects Open (not started on A: drawn again). B's
    # point was for the old players: it is not moved onto the new pairing, and B is told.
    old_pair = {final[0]['white'], final[0]['red']}
    def score_on_b():
        b.page.evaluate("KSMTest.prepareCourt('B')"); b.open_court('B'); b.score_point('W', 'M')
    def correct_on_a():
        a.open_court('A'); a.undo(); a.undo(); a.page.evaluate("KSMTest.play([['R','M']])")
    st = race(score_on_b, correct_on_a)
    redrawn = st['allMatches'][gc][0]
    assert {redrawn['white'], redrawn['red']} != old_pair, redrawn
    assert redrawn['wp'] == [] and redrawn['rp'] == [] and not redrawn['done'], f'a point for the old players landed on the new pairing: {redrawn}'
    b.wait_toast('Grand Champion: the players changed on another device, so this court\'s score for the old players was not saved.')

    # Review #86: B finishes the last source and scores the grand champion before its save lands; the
    # server copy has no draw yet (A saved meanwhile). B's draw and score are kept.
    a.page.evaluate('KSMTest.app.setDraw({generated:false})')
    late = a.page.evaluate("KSMTest.addGrandChampion(['Open','Women'],{court:'B',name:'Late'})")
    a.page.evaluate('KSMTest.app.generatePools({validated:true})')
    play_court(a, 'A', [['W', 'M']])
    a.save_now(); a.wait_idle(); b.wait_revision(fetch_record(base, tid)['revision'])
    def finish_and_score_on_b():
        play_court(b, 'B', [['W', 'M']])
        b.page.evaluate("id=>{KSMTest.prepareCourt('B');}", late); b.open_court('B'); b.switch_division('Late'); b.score_point('R', 'K')
    st = race(finish_and_score_on_b, lambda: a.page.evaluate("id=>KSMTest.updateGrandChampion(id,{awardMode:'top2'})", late))
    got = st['allMatches'].get(late) or []
    assert len(got) == 1 and got[0]['rp'] == ['K'], f'B\'s grand champion score was lost in the rebase: {got}'
    assert next(g for g in st['grandChampions'] if g['id'] == late)['awardMode'] == 'top2'
    assert b.conflicts() >= 3, b.conflicts()

    # PR review: two devices withdraw different winners at once: both stand-ins are kept.
    a.page.evaluate('''entries=>{const st=KSMTest.app.state;KSMTest.app.setDraw({generated:false});KSMTest.app.setDivisionLists({divisions:[...st.divisions,'Masters'],divisionTypes:{...st.divisionTypes,Masters:'Single Elimination'},
      divisionCourts:{...st.divisionCourts,Masters:'A'}});KSMTest.app.setPeople({competitors:[...st.competitors,...entries.map(e=>({...e,division:'Masters'}))]});}''', DIVISIONS[2]['entrants'])
    both = a.page.evaluate("KSMTest.addGrandChampion(['Open','Women'],{court:'B',name:'Both out'})")
    tie = a.page.evaluate("KSMTest.addGrandChampion(['Open','Women','Masters'],{court:'B',name:'Tie Pool',format:'Round Robin'})")
    a.page.evaluate('KSMTest.app.generatePools({validated:true})')
    for court in ('A', 'B', 'A'):
        play_court(a, court, [['W', 'M']])
    a.save_now(); a.wait_idle(); b.wait_revision(fetch_record(base, tid)['revision'])
    def withdraw(device, source):
        device.nav('setup')
        device.page.click(f'[data-grand-champion-id="{both}"] {sel("grand-champion-withdraw")}')
        choose(device, 'source:' + source); choose(device, 'runner-up')
    st = race(lambda: withdraw(b, 'Open'), lambda: withdraw(a, 'Women'))
    row = next(g for g in st['grandChampions'] if g['id'] == both)
    assert set(row.get('standIns', {})) == {'Open', 'Women'}, f'a withdrawal was undone by the other device: {row}'
    pair = st['allMatches'][both][0]
    finals = {d: next(m for m in st['allMatches'][d] if m.get('position') == 'Final') for d in ('Open', 'Women')}
    losers = {(f['red'] if f['wp'] else f['white']) for f in finals.values()}
    assert {pair['white'], pair['red']} == losers, (pair, losers)

    # PR review: a pool of winners' tiebreak made on Court B during a save conflict reaches the server.
    play_pool = """id=>{KSMTest.prepareCourt('B');KSMTest.app.selectScorekeeperDivision(id);const st=KSMTest.app.state,m=st.matches[st.current];
      const wins={};for(const x of st.allMatches[id])if(x.done){const w=x.wp.length>x.rp.length?x.white:x.red;wins[w]=(wins[w]||0)+1}
      KSMTest.play([[(wins[m.white]||0)<(wins[m.red]||0)?'W':'R','M']]);}"""
    for _ in range(2):
        b.page.evaluate(play_pool, tie)
    b.save_now(); b.wait_idle(); a.wait_revision(fetch_record(base, tid)['revision'])
    def last_bout_on_b():
        # Recorded as an older version did (index patches, no match ops: compactCourtActionEntry() leaves
        # the index patches out when match ops cover them), so the rebase replays it by index, the path the guard is on.
        b.page.evaluate("KSMTest.historyCompaction(false)")
        try:
            b.page.evaluate(play_pool, tie)
        finally:
            b.page.evaluate("KSMTest.historyCompaction(true)")
    st = race(last_bout_on_b, lambda: a.page.evaluate("id=>KSMTest.updateGrandChampion(id,{awardMode:'top2'})", tie))
    bouts = st['allMatches'][tie]
    assert sum(1 for m in bouts if m.get('tiebreak')) >= 1 and sum(1 for m in bouts if m['done'] and not m.get('tiebreak')) == 3, f'the tiebreak or the last bout was dropped: {bouts}'
    assert next(g for g in st['grandChampions'] if g['id'] == tie)['awardMode'] == 'top2'
    assert not problems, problems
    a.close(); b.close()


def bracket_cases(browser):
    """Setup's bracket: the draw's template in the divisions' order; tap two divisions to swap them; the draw follows."""
    problems = []
    page = browser.new_page(viewport={'width': 1280, 'height': 900})
    app = KsmApp.local(page, problems=problems)
    app.expect_dialog('Create Staff password')
    app.configure(DIVISIONS)
    page.evaluate('KSMTest.app.setDraw({generated:false});KSMTest.app.renderAll()')
    app.nav('setup')
    page.select_option(sel('grand-champion-enabled'), 'Enabled')
    page.wait_for_selector(sel('grand-champion-row'))
    for div in ('Open', 'Women', 'Masters'):
        page.select_option(sel('grand-champion-source-add'), div)
    page.wait_for_selector(sel('grand-champion-bracket'))
    slot = lambda d: page.locator(f'{sel("grand-champion-slot")}[data-division="{d}"]')
    matches = lambda: page.eval_on_selector_all(sel('grand-champion-bracket-match'), 'els=>els.map(e=>e.dataset.node+": "+[...e.querySelectorAll(".setup-gc-slot")].map(s=>s.querySelector(".setup-gc-slot-name")?.textContent||s.textContent).join(" vs "))')
    assert matches() == ['SF1: Open vs Women', 'F: Winner SF1 vs Masters'], matches()
    # Tap Masters, then Open: they trade places (the hint follows the pick); tapping the picked one again cancels.
    slot('Masters').click()
    assert slot('Masters').get_attribute('aria-pressed') == 'true'
    assert 'swap with Masters' in page.locator('.setup-gc-hint').inner_text()
    slot('Masters').click()
    assert slot('Masters').get_attribute('aria-pressed') == 'false'
    assert slot('Masters').get_attribute('aria-label') == '3. Masters, F: pick to swap its place', slot('Masters').get_attribute('aria-label')
    slot('Masters').click(); slot('Open').click()
    page.wait_for_function("KSMTest.grandChampions()[0]?.sources.join()==='Masters,Women,Open'")
    assert matches() == ['SF1: Masters vs Women', 'F: Winner SF1 vs Open'], matches()
    assert page.locator('.setup-gc-hint').inner_text() == 'Swapped Masters and Open.'
    # A pick does not outlive the order it was made on (here another device's swap arrives).
    slot('Women').click()
    assert slot('Women').get_attribute('aria-pressed') == 'true'
    gc_id = page.evaluate('KSMTest.grandChampions()[0].id')
    page.evaluate("id=>KSMTest.swapGrandChampionSources(id,'Masters','Open')", gc_id)
    page.wait_for_function("KSMTest.grandChampions()[0]?.sources.join()==='Open,Women,Masters'")
    page.wait_for_function("document.querySelector('[data-testid=grand-champion-slot][data-division=Women]').getAttribute('aria-pressed')==='false'")
    slot('Open').click(); slot('Masters').click()
    page.wait_for_function("KSMTest.grandChampions()[0]?.sources.join()==='Masters,Women,Open'")
    # The draw follows: Masters' and Women's winners meet first, Open's winner waits in the Final.
    page.evaluate('KSMTest.app.generatePools({validated:true})')
    gc = page.evaluate('KSMTest.grandChampions()[0].id')
    for court in ('A', 'A', 'B'):
        play_court(app, court, [['W', 'M']])
    page.wait_for_function("id=>(KSMTest.app.state.allMatches[id]||[]).length>0", arg=gc)
    comps = page.evaluate("id=>KSMTest.app.state.singleElimComps[id].map(c=>c.name)", gc)
    winners = [page.evaluate(f"KSMTest.finalState()['{d}'].placements[0].name") for d in ('Masters', 'Women', 'Open')]
    assert comps == winners, (comps, winners)
    app.nav('setup')
    tag = lambda: page.locator(sel('grand-champion-slot')).first.evaluate('e=>e.tagName')
    assert tag() == 'BUTTON', 'drawn but not started: the places can still be swapped'
    page.evaluate("()=>{KSMTest.prepareCourt('A');KSMTest.app.point('W','M');}")  # the row's court
    app.nav('setup')
    assert tag() == 'DIV', 'started: the bracket is fixed'
    assert not problems, problems
    page.close()


def main():
    with sync_playwright() as p:
        browser = launch_chromium(p)
        local_cases(browser)
        bracket_cases(browser)
        pool_and_fusen_cases(browser)
        for case in NEW_LOCAL:
            case(browser)
        with local_worker() as base:
            merge_cases(browser, base)
            moved_court_cases(browser)
            for case in NEW_CLOUD:
                case(browser, base)
        browser.close()
    print('PASS grand champion: setup, bracket order and swaps, fill-in, court queue, awards on Results/TV/print, withdrawals, corrections before/after start, pool, two-device race')


if __name__ == '__main__':
    main()
