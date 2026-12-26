"""After a save conflict no score stays on players it was not scored for, and each score not kept is told (#305).

The save conflict's merge (rebaseLocalPayloadOnRecord) on the built app without a server. Each case takes a base copy,
lets the other device change it (the server's copy), goes back to the base, scores on this device and merges:
  - the first match held or finished with another winner there: the later rounds scored here go (bracket, two later
    rounds, championship after pools, team bracket, grand champion with and without "Winner of" places);
  - a semifinal of a grand champion emptied there, and a No Show saved there (#316);
  - a semifinal reopened here while the Final was scored, or not, there (#319);
  - a match taken over here from the device that holds it there (#320);
  - the controls: both players did get there, so nothing may be dropped.
A dropped action leaves Undo and Redo, and merging the result again changes nothing and says nothing.

    .venv/bin/python tests/dropped-score-rebase-test.py [part of a case name ...]
"""
import copy
import json
import sys
import time

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel
from ksm_browser import launch_chromium

DIV, TEAM, GC = 'Op', 'Team Tournament', 'Champions'
APPLY = "p=>KSMTest.app.applyTournamentPayload(p,false,{source:'test'})"
MERGE = "([l,s,b])=>KSMTest.app.rebaseLocalPayloadOnRecord(l,{payload:s,revision:1},0,b).state"
# The court's next ready match: scored for `side` and finished, or (finish false) one point only.
PLAY = """([court,side,finish])=>{const m=KSMTest.prepareCourt(court);if(!m)return null;
  const got={division:m.division,node:m.elimNodeId||m.champNodeId||'',position:m.position||'',pool:m.pool||'',white:m.white,red:m.red};
  if(finish)KSMTest.play(finish===1?[[side,'M']]:[[side,'M'],[side,'K']]);else KSMTest.app.point(side,'M');return got}"""
NEXT = "court=>{const m=KSMTest.prepareCourt(court);return {white:m.white,red:m.red}}"
RESULT = ('done', 'wp', 'rp', 'wt', 'rt')


def changed_text(div, m):
    return f"{div}: the players changed on another device, so this court's score for {m['white']} vs {m['red']} was not saved."


def held_text(div, m):
    return f"{div}: {m['white']} vs {m['red']} is being scored on another device, so this court's score was not saved."


def finished_text(div, m):
    return f"{div}: {m['white']} vs {m['red']} was already finished on another device, so this court's result was not saved."


def people(n, prefix='P'):
    return [{'name': f'{prefix}{i}', 'dojo': f'{prefix} Dojo {i}', 'seed': '', 'status': 'Checked'} for i in range(1, n + 1)]


def row(m):
    out = {k: m.get(k) for k in ('white', 'red', 'teamWhite', 'teamRed', 'position')}
    out.update({k: m.get(k) or ([] if k in ('wp', 'rp') else 0) for k in RESULT})
    out['done'] = bool(m.get('done'))
    out['winner'] = (m.get('completedResult') or {}).get('winner') or ''
    return out


def rows(state, div):
    return [row(m) for m in state['allMatches'].get(div, [])]


def winners(state, div):
    out = {}
    for key in ('singleElimNodes', 'championshipNodes', 'teamBracketNodes'):
        for n in (state.get(key) or {}).get(div, []):
            w = n.get('winner')
            out[n['id']] = w.get('name') if isinstance(w, dict) else w or ''
    return out


def scored(m):
    return bool(m.get('done') or m.get('wp') or m.get('rp') or m.get('wt') or m.get('rt'))


def node(state, div, ident):
    return next(m for m in state['allMatches'][div] if ident in (m.get('elimNodeId'), m.get('champNodeId')))


def own(state):
    """This device's entries on the Undo and Redo lists of both courts."""
    return [e['label'] for k in ('courtActionHistory', 'courtRedoHistory') for c in 'AB'
            for e in (state.get(k) or {}).get(c, []) if e.get('clientId') == 'me']


class Case:
    """One app on its own page: the base copy, the other device's copy, this device's copy and the merge."""

    def __init__(self, browser, entries, problems, gc=None, court='A'):
        self.page = browser.new_page(viewport={'width': 1280, 'height': 900})
        self.app = KsmApp.local(self.page, 'D', problems=problems)
        self.app.answers['Create Staff password'] = ''
        self.app.expect_dialog('Mark ', accept=True)
        self.court, self.div, self.fails = court, DIV, []
        self.app.configure(entries)
        self.as_device('other', court)
        if gc is not None:
            self.page.evaluate('KSMTest.app.setDraw({generated:false})')
            self.gc = self.page.evaluate(
                "s=>KSMTest.addGrandChampion(s,{court:'B',name:'Champions',format:'Single Elimination'})", gc)
            self.page.evaluate('KSMTest.app.generatePools({validated:true})')

    def as_device(self, who, court=None):
        self.page.evaluate("([who,court])=>{const c=KSMTest.app.cloudSession;c.clientId=who;c.court=court;"
                           "KSMTest.app.pinCourtLocally(court)}", [who, court or self.court])

    def play(self, side='W', finish=2, court=None):
        got = self.page.evaluate(PLAY, [court or self.court, side, finish])
        assert got, 'nothing to play'
        return got

    def state(self):
        return self.app.payload()['state']

    def server(self, base, change=None):
        """What the other device saved: `change` made on `base`; this device is back on `base` after it."""
        self.as_device('other')
        if change:
            change()
        saved = self.app.payload()
        self.page.evaluate(APPLY, base)
        self.as_device('me')
        return saved

    def merge(self, local, server, base):
        self.page.evaluate("()=>document.querySelectorAll('[data-testid=toast]').forEach(x=>{x.textContent=''})")
        state = self.page.evaluate(MERGE, [local, server, base])
        return state, self.app.toast()

    def run(self, server, base):
        """Merge this device's copy, then merge the result again, as when the retried save meets a conflict too."""
        local = self.app.payload()
        state, toast = self.merge(local, server, base)
        again, second = self.merge({**local, 'state': state}, server, server)
        self.again(state, again, second)
        return state, toast

    def again(self, state, again, toast):
        for div in state['allMatches']:
            self.check(rows(again, div) == rows(state, div),
                       f'a second merge changes {div}: {[(r["white"], r["red"], r["wp"]) for r in rows(state, div)]} -> '
                       f'{[(r["white"], r["red"], r["wp"]) for r in rows(again, div)]}')
        held = lambda s: {(d, i): (m.get('scoredBy') or {}).get('clientId') for d, ms in s['allMatches'].items() for i, m in enumerate(ms)}
        self.check(held(again) == held(state), f'a second merge gives a match to another device: {held(state)} -> {held(again)}')
        self.check(own(again) == own(state), f'a second merge changes Undo/Redo: {own(state)} -> {own(again)}')
        self.check('not saved' not in toast, f'a second merge says again: {toast!r}')

    def check(self, ok, what):
        if not ok:
            self.fails.append(what)

    def as_server(self, state, server, div=None, what='the matches'):
        div = div or self.div
        got, want = rows(state, div), rows(server['state'], div)
        diff = [(g, w) for g, w in zip(got, want) if g != w]
        self.check(got == want, f'{what} of {div} are not as the server has them ({len(got)} for {len(want)}): '
                   + '; '.join(f"{g['white']}/{g['red']} done={g['done']} {g['wp']}{g['rp']}, server "
                               f"{w['white']}/{w['red']} done={w['done']} {w['wp']}{w['rp']}" for g, w in diff[:3]))
        self.check(winners(state, div) == winners(server['state'], div),
                   f'the node winners are {winners(state, div)}, server {winners(server["state"], div)}')

    def told(self, toast, *texts):
        for text in texts:
            self.check(text in toast, f'not told "{text}" (toast: {toast!r})')

    def quiet(self, toast):
        self.check('not saved' not in toast, f'told of a loss: {toast!r}')


def claim(match):
    match['scoredBy'] = {'clientId': 'other', 'tabId': 'x', 'name': 'Other', 'at': int(time.time() * 1000)}


def bracket(n):
    return [{'name': DIV, 'format': 'Single Elimination', 'court': 'A', 'entrants': people(n)},
            {'name': 'Kid', 'format': 'Single Elimination', 'court': 'B', 'entrants': people(4, 'K')}]


def other_first(c, base, how):
    """The other device `how` ('held', 'finished') the first match of court A; returns its copy and the notice."""
    if how == 'finished':
        got = {}
        server = c.server(base, lambda: got.update(c.play('R')))
        return server, finished_text(c.div, got)
    server = c.server(base)
    got = c.page.evaluate(NEXT, 'A')
    c.page.evaluate(APPLY, base)
    c.as_device('me')
    claim(next(x for x in server['state']['allMatches'][c.div] if (x['white'], x['red']) == (got['white'], got['red'])))
    return server, held_text(c.div, got)


# ---- Ordinary bracket -------------------------------------------------------------------------

def issue_case(how, then):
    """#305's steps: the first match, then a point in the Final (`then`: left, or undone, so it waits for Redo)."""
    def run(browser, problems):
        c = Case(browser, bracket(3), problems)
        base = c.app.payload()
        server, first = other_first(c, base, how)
        c.play('W')
        final = c.play('W', finish=0)
        if then == 'undone':
            c.page.evaluate('()=>KSMTest.app.undo()')
        state, toast = c.run(server, base)
        c.as_server(state, server)
        c.told(toast, first, changed_text(DIV, final))
        c.check(own(state) == [], f'the dropped actions are still on Undo/Redo: {own(state)}')
        return c
    return run


def as_server(server, ident, mine, kept_side):
    """The server's row of a match, with the winner of a match this device keeps on the side that match feeds."""
    return {**row(node(server['state'], DIV, ident)), **{side: node(mine, DIV, fed)['completedResult']['winner'] for side, fed in kept_side.items()}}


def chain_case(how):
    """Eight players: the refused first quarterfinal takes its semifinal and the Final with it; the rest stays."""
    def run(browser, problems):
        c = Case(browser, bracket(8), problems)
        base = c.app.payload()
        server, first = other_first(c, base, how)
        played = [c.play('W') for _ in range(6)]
        final = c.play('W', finish=0)
        mine = c.state()
        state, toast = c.run(server, base)
        way = ('QF1', 'SF1', 'F')
        assert played[0]['node'] == way[0] and played[4]['node'] == way[1] and final['node'] == 'F', (played, final)
        # SF1 and the Final: nothing scored, the refused side as the server has it, and the kept match's winner on the other.
        for ident, kept_side in (('QF1', {}), ('SF1', {'white': 'QF2'}), ('F', {'white': 'SF2'})):
            c.check(row(node(state, DIV, ident)) == as_server(server, ident, mine, kept_side),
                    f'{ident} is not as the server has it: {row(node(state, DIV, ident))}')
        for ident in ('QF2', 'QF3', 'QF4', 'SF2'):
            c.check(row(node(state, DIV, ident)) == row(node(mine, DIV, ident)),
                    f'{ident} was lost: {row(node(state, DIV, ident))}')
        c.check(winners(state, DIV).get('QF1') == winners(server['state'], DIV).get('QF1')
                and winners(state, DIV).get('SF1') == winners(server['state'], DIV).get('SF1'),
                f'node winners: {winners(state, DIV)}')
        c.told(toast, first, changed_text(DIV, played[4]), changed_text(DIV, final))
        labels = own(mine)  # three entries a match, then the Final's point
        kept = labels[3:12] + labels[15:18]
        c.check(own(state) == kept, f'Undo/Redo should keep the 4 other matches only: {own(state)}')
        return c
    return run


def same_winner(browser, problems):
    c = Case(browser, bracket(3), problems)
    base = c.app.payload()
    server = c.server(base, lambda: c.play('W'))
    first = c.play('W')
    final = c.play('W', finish=0)
    mine = c.state()
    state, toast = c.run(server, base)
    got = node(state, DIV, first['node'])
    c.check(got['done'] and got['completedResult']['winner'] == first['white'], f'the first match: {row(got)}')
    f = node(state, DIV, 'F')
    c.check((f['white'], f['red']) == (final['white'], final['red']) and f['wp'] == ['M'], f'the Final point: {row(f)}')
    c.quiet(toast)
    c.check(own(state) == own(mine), f'Undo/Redo changed: {own(mine)} -> {own(state)}')
    return c


def rescored(saved):
    """A result is changed here on purpose (reopened): one this device had loaded, or its own not saved yet."""
    def run(browser, problems):
        c = Case(browser, bracket(3), problems)
        if saved:
            first = c.play('W')
        base = c.app.payload()
        server = c.server(base, lambda: c.play('W', finish=0, court='B'))
        if not saved:
            first = c.play('W')
        got = c.page.evaluate("([d,n])=>KSMTest.app.KSMCommands.reopenBracketMatch(d,n)", [DIV, first['node']])
        assert got == {'ok': True}, got
        c.play('R')
        final = c.play('W', finish=0)
        state, toast = c.run(server, base)
        got = node(state, DIV, first['node'])
        c.check(got['done'] and got['completedResult']['winner'] == first['red'], f'the new result is lost: {row(got)}')
        f = node(state, DIV, 'F')
        c.check((f['white'], f['red']) == (final['white'], final['red']) and f['wp'] == ['M'], f'the Final: {row(f)}')
        c.quiet(toast)
        return c
    return run


# ---- A No Show saved there (#316) -------------------------------------------------------------

def no_show_case(played):
    """Four players. Staff mark the first semifinal's winner here No Show while this court scores offline."""
    def run(browser, problems):
        c = Case(browser, bracket(4), problems)
        base = c.app.payload()
        sf = c.play('W', finish=0)
        c.page.evaluate(APPLY, base)

        def absent():
            i = next(i for i, p in enumerate(c.state()['competitors']) if p['name'] == sf['white'])
            for _ in range(3):
                if c.state()['competitors'][i]['status'] == 'NoShow':
                    break
                c.page.evaluate('i=>KSMTest.app.cycleCompetitorStatus(i)', i)
            assert c.state()['competitors'][i]['status'] == 'NoShow'
        server = c.server(base, absent)
        if played == 'point':
            done = [c.play('W', finish=0)]
        elif played == 'match':
            done = [c.play('W')]
        else:
            done = [c.play('W'), c.play('W'), c.play('W')]
        mine = c.state()
        state, toast = c.run(server, base)
        out = sf['white']
        for m in state['allMatches'][DIV]:
            ident = m['elimNodeId']
            c.check(out not in (m['white'], m['red']), f'{ident} still has the No Show {out}: {row(m)}')
            if ident == 'SF2' and played == 'all':  # both its players did get there
                c.check(row(m) == row(node(mine, DIV, ident)), f'the other semifinal was lost: {row(m)}')
            else:
                c.check(not scored(m), f'{ident} keeps a score on {m["white"]}/{m["red"]}: {row(m)}')
        dropped = done[0]
        c.check('not saved' in toast and DIV in toast, f'the court is not told: {toast!r}')
        c.check(f"{dropped['white']} vs {dropped['red']}" in toast or 'bracket was changed' in toast,
                f"the dropped match {dropped['white']} vs {dropped['red']} is not named: {toast!r}")
        c.check(not any(out in label for label in own(state)), f'the dropped actions are still on Undo/Redo: {own(state)}')
        return c
    return run


# ---- Championship after pools -----------------------------------------------------------------

def pools(browser, problems):
    """Six players in two pools."""
    return Case(browser, [{'name': DIV, 'format': 'Round Robin', 'court': 'A', 'entrants': people(6)}], problems)


def play_pools(c, keep=0):
    """All pool matches played but `keep` of them."""
    total = sum(1 for m in c.state()['allMatches'][DIV] if not m.get('championship'))
    for i in range(total - keep):
        got = c.play('W', finish=1)
        assert got['pool'] != 'Championship', got


def championship_case(how):
    def run(browser, problems):
        c = pools(browser, problems)
        play_pools(c)
        base = c.app.payload()
        server, first = other_first(c, base, how)
        semi1 = c.play('W')
        semi2 = c.play('W')
        final = c.play('W', finish=0)
        mine = c.state()
        assert semi1['pool'] == 'Championship' and semi1['node'] and final['position'] == 'Final', (semi1, final)
        state, toast = c.run(server, base)
        for ident, kept_side in ((semi1['node'], {}), (final['node'], {'white': semi2['node']})):
            c.check(row(node(state, DIV, ident)) == as_server(server, ident, mine, kept_side),
                    f'{ident} is not as the server has it: {row(node(state, DIV, ident))}')
        c.check(row(node(state, DIV, semi2['node'])) == row(node(mine, DIV, semi2['node'])), 'the other semifinal was lost')
        c.told(toast, first, changed_text(DIV, final))
        c.check(own(state) == own(mine)[3:6], f'Undo/Redo should keep the other semifinal only: {own(state)}')
        return c
    return run


def championship_kept(how):
    """Control: the last pool match and a championship point are scored here; both players did get there.
    'undecided': that pool match is held there, so its pool is not decided in the merged copy and is not judged."""
    def run(browser, problems):
        c = pools(browser, problems)
        play_pools(c, keep=1)
        base = c.app.payload()
        server = c.server(base)
        if how == 'undecided':
            claim(next(m for m in server['state']['allMatches'][DIV] if not m.get('championship') and not m.get('done')))
        last = c.play('W', finish=1)
        champ = c.play('W', finish=0)
        assert last['pool'] != 'Championship' and champ['pool'] == 'Championship', (last, champ)
        state, toast = c.run(server, base)
        got = node(state, DIV, champ['node'])
        c.check((got['white'], got['red'], got['wp']) == (champ['white'], champ['red'], ['M']),
                f'the championship point is lost: {row(got)}')
        if how != 'undecided':
            c.quiet(toast)
        return c
    return run


# ---- Team bracket -----------------------------------------------------------------------------

def team_entries():
    return [{'team': True, 'format': '3-Person Team', 'tournament': 'Single Elimination', 'teams': 3, 'court': 'A'}]


def team_case(how):
    """Three teams: three bouts decide the first pairing, then a point in the first bout of the Final."""
    def run(browser, problems):
        c = Case(browser, team_entries(), problems)
        c.div = TEAM
        base = c.app.payload()
        if how == 'held':
            server = c.server(base)
            claim(server['state']['allMatches'][TEAM][0])
        else:
            server = c.server(base, lambda: [c.play('R' if how == 'finished' else 'W', finish=1) for _ in range(3)])
        for _ in range(3):
            c.play('W', finish=1)
        final = c.play('W', finish=0)
        mine = c.state()
        state, toast = c.run(server, base)
        if how == 'same':
            got = [r for r in rows(state, TEAM) if r['wp'] or r['rp']]
            c.check(got == [r for r in rows(mine, TEAM) if r['wp'] or r['rp']], f'a bout was lost: {got}')
            c.quiet(toast)
            return c
        final_bouts = [m for m in state['allMatches'][TEAM] if m.get('position') and
                       (m['white'], m['red']) == (final['white'], final['red'])]
        c.check(not any(scored(m) for m in final_bouts), f'the Final point stays: {[row(m) for m in final_bouts]}')
        if how == 'finished':
            c.as_server(state, server)
        c.check(f'{TEAM}: ' in toast and 'was not saved' in toast, f'the court is not told: {toast!r}')
        c.check('players changed' in toast, f'not told that the players of the Final changed: {toast!r}')
        kept = own(mine)[2:6] if how == 'held' else []  # two entries a bout: the other two bouts stay
        c.check(own(state) == kept, f'Undo/Redo should keep {kept}: {own(state)}')
        return c
    return run


# ---- Grand champion ---------------------------------------------------------------------------

def gc_entries():
    return [{'name': n, 'format': 'Single Elimination', 'court': 'A', 'entrants': people(2, n[0])}
            for n in ('Open', 'Women', 'Masters')]


def choose(c, choice):
    button = f'{sel("grand-champion-choice")}[data-choice="{choice}"]'
    c.page.wait_for_selector(button)
    c.page.click(button)


def gc_case(how, plain=False, final_finished=True):
    """Court B scores the grand champion's semifinal and Final; the other device saved `how` first.
    'corrected': the semifinalist's division is reopened and won by the other player; 'runner-up'/'fusen-sho': the director
    withdraws the semifinalist. 'reopened' (control): the division is only reopened, and the player this court started
    with keeps the place (#210).
    plain: a draw without "Winner of" places."""
    def run(browser, problems):
        c = Case(browser, gc_entries(), problems, gc=['Open', 'Women', 'Masters'])
        c.div = c.gc
        for name in ('Open', 'Women', 'Masters'):
            c.page.evaluate("d=>{KSMTest.app.chooseCourt('A');KSMTest.app.selectScorekeeperDivision(d)}", name)
            assert c.play('W', court='A')['division'] == name
        base = c.app.payload()
        if plain:
            for place in base['state']['singleElimComps'][c.gc]:
                place.pop('winnerOf', None)
            c.page.evaluate(APPLY, base)
            base = c.app.payload()
            assert not any(p.get('winnerOf') for p in base['state']['singleElimComps'][c.gc]), 'still has places'
        c.court = 'B'
        first = c.play('W', finish=0)
        assert first['division'] == c.gc and first['node'] == 'SF1', first
        c.page.evaluate(APPLY, base)
        if how in ('held', 'finished'):
            if how == 'finished':
                server = c.server(base, lambda: c.play('R'))
                notice = finished_text(GC, first)
            else:
                server = c.server(base)
                claim(node(server['state'], c.gc, 'SF1'))
                notice = held_text(GC, first)
        elif how in ('reopened', 'corrected', 'runner-up', 'fusen-sho'):
            source = c.page.evaluate("([gc,w])=>KSMTest.payload().state.singleElimComps[gc].find(p=>p.name===w).winnerOf",
                                     [c.gc, first['white']])

            def change():
                if how in ('runner-up', 'fusen-sho'):
                    c.app.nav('setup')
                    c.app.click('grand-champion-withdraw')
                    choose(c, 'source:' + source)
                    choose(c, how)
                    return
                got = c.page.evaluate("d=>KSMTest.app.KSMCommands.reopenBracketMatch(d,'F')", source)
                assert got == {'ok': True}, got
                if how == 'corrected':
                    c.page.evaluate("d=>{KSMTest.app.chooseCourt('A');KSMTest.app.selectScorekeeperDivision(d)}", source)
                    assert c.play('R', court='A')['division'] == source
            server = c.server(base, change)
            notice = None
        else:
            server = c.server(base, lambda: c.page.evaluate("()=>{KSMTest.app.pinCourtLocally('A')}"))
            notice = None
        c.as_device('me')
        c.play('W')
        final = c.play('W', finish=2 if final_finished else 0)
        assert final['node'] == 'F', final
        mine = c.state()
        state, toast = c.run(server, base)
        if how in ('kept', 'reopened'):
            c.check(rows(state, c.gc) == rows(mine, c.gc), f'a score was lost: {rows(state, c.gc)}')
            c.quiet(toast)
            return c
        c.as_server(state, server)
        c.told(toast, notice or changed_text(GC, first), changed_text(GC, final))
        c.check(own(state) == [], f'the dropped actions are still on Undo/Redo: {own(state)}')
        return c
    return run


# ---- Results this device knows, or lost sight of ----------------------------------------------

REOPEN = "([d,n])=>KSMTest.app.KSMCommands.reopenBracketMatch(d,n)"


def lost_reply(browser, problems):
    """The save of a finished match landed but its reply was lost: Edit result and the Final after it are kept."""
    c = Case(browser, bracket(4), problems)
    base = c.app.payload()
    c.as_device('me')
    first = c.play('W')
    c.play('W')
    server = c.app.payload()
    assert c.page.evaluate(REOPEN, [DIV, first['node']]) == {'ok': True}
    c.play('R')
    c.play('W')
    mine = c.state()
    state, toast = c.run(server, base)
    c.check(rows(state, DIV) == rows(mine, DIV), f'the edited result or the Final is lost: {rows(state, DIV)}')
    c.quiet(toast)
    return c


def kachinuki_next(browser, problems):
    """The other device finished the first bout the other way: the bout this court then drew does not exist there."""
    c = Case(browser, [{'team': True, 'format': 'Kachinuki', 'tournament': 'Single Elimination', 'teams': 3, 'court': 'A'}], problems)
    c.div = TEAM
    base = c.app.payload()
    server, first = other_first(c, base, 'finished')
    c.play('W')
    second = c.page.evaluate("()=>{const m=KSMTest.prepareCourt('A');const got={white:m.white,red:m.red};KSMTest.play([]);return got}")
    assert any((r['white'], r['red']) == (second['white'], second['red']) and r['done'] for r in rows(c.state(), TEAM)), second
    state, toast = c.run(server, base)
    c.as_server(state, server)
    c.told(toast, first, changed_text(TEAM, second))
    c.check(own(state) == [], f'the dropped actions are still on Undo/Redo: {own(state)}')
    return c


def many_offline(first_there, kind='Single Elimination'):
    """More matches offline than the Undo list keeps (100 actions): the early results come along, or their loss is told."""
    def run(browser, problems):
        sizes = (32, 16) if kind == 'Single Elimination' else (30, 15)
        entries = [{'name': n, 'format': kind, 'court': 'A', 'entrants': people(size, n[0])} for n, size in zip((DIV, 'Sr'), sizes)]
        c = Case(browser, [*entries, {'name': 'Kid', 'format': 'Single Elimination', 'court': 'B', 'entrants': people(4, 'K')}], problems)
        base = c.app.payload()
        told = None
        if first_there:
            server, told = other_first(c, base, first_there)
        else:
            server = c.server(base, lambda: c.play('W', finish=0, court='B'))
        total = sum(1 for d in (DIV, 'Sr') for m in c.state()['allMatches'][d] if kind != 'Round Robin' or m['pool'] != 'Championship')
        assert total > 40, total
        for i in range(total - (1 if first_there == 'held' else 0)):
            c.play('RW'[i % 3 != 1])
        mine = c.state()
        assert len(mine['courtActionHistory']['A']) == 100
        state, toast = c.run(server, base)
        if not told:
            for div in (DIV, 'Sr'):
                lost = [(m['white'], m['red']) for m, g in zip(rows(mine, div), rows(state, div)) if m != g]
                c.check(not lost, f'{div}: lost {lost}')
            c.quiet(toast)
            return c
        c.told(toast, told)
        lost = [m for m, g in zip(rows(mine, DIV), rows(state, DIV)) if m['done'] and not g['done']]
        c.check(len(lost) <= 4, f'more than the first match\'s own way is lost: {[(m["white"], m["red"]) for m in lost]}')
        c.check(rows(state, 'Sr') == rows(mine, 'Sr'), 'the other division lost something')
        return c
    return run


POOL_REDRAW = """names=>{const st=KSMTest.app.state;KSMTest.app.setPeople({competitors:st.competitors.filter(c=>c.division!=='Op'||!names.includes(c.name))});
  return KSMTest.app.regenerateSingleDivision('Op')}"""


def slim(base):
    """The base copy as the app keeps it: without the court lists, with the identities of their entries."""
    st = base['state']
    lists = [e for k in ('courtActionHistory', 'courtRedoHistory') for c in 'AB' for e in (st.get(k) or {}).get(c, [])]
    ids = ['|'.join(str(e.get(k) or '') for k in ('clientId', 'when', 'court', 'label')) for e in lists]
    kept = {k: v for k, v in st.items() if k not in ('courtActionHistory', 'courtRedoHistory', 'courtUndoLog')}
    return {**base, 'state': {**kept, 'courtHistoryIds': ids}}


def long_entries(kind='Single Elimination'):
    sizes = (32, 16) if kind == 'Single Elimination' else (30, 15)
    return [{'name': n, 'format': kind, 'court': 'A', 'entrants': people(size, n[0])} for n, size in zip((DIV, 'Sr'), sizes)]


def landed_then_open(how, small=False):
    """A finish landed but its reply was lost, the other device took it back, and this one scored on for long: it stays open."""
    def run(browser, problems):
        c = Case(browser, long_entries(), problems)
        base = c.app.payload()
        c.as_device('me')
        first = c.play('W')
        landed = c.app.payload()

        def change():
            if how == 'reopened':
                assert c.page.evaluate(REOPEN, [DIV, first['node']]) == {'ok': True}
            else:
                c.page.evaluate("()=>{KSMTest.prepareCourt('A');for(let i=0;i<3;i++)KSMTest.app.undo()}")
        server = c.server(landed, change)
        find = lambda st: next(m for m in rows(st, DIV) if (m['white'], m['red']) == (first['white'], first['red']))
        assert not find(server['state'])['done'], find(server['state'])
        for _ in range(40):
            c.play('W')
        state, _toast = c.merge(c.app.payload(), server, slim(base) if small else base)
        c.check(find(state) == find(server['state']), f'the match taken back there is finished again: {find(state)}')
        return c
    return run


def in_progress(kind):
    """A match with a point when the court went offline is finished, then ages out of the Undo list: it comes along too."""
    def run(browser, problems):
        c = Case(browser, [*long_entries(kind), {'name': 'Kid', 'format': 'Single Elimination', 'court': 'B', 'entrants': people(4, 'K')}], problems)
        c.as_device('me')
        c.play('W', finish=0)
        base = c.app.payload()
        server = c.server(base, lambda: c.play('W', finish=0, court='B'))
        c.page.evaluate("()=>{KSMTest.prepareCourt('A');KSMTest.app.point('W','K');KSMTest.app.nextMatch()}")
        for _ in range(45):
            c.play('W')
        mine = c.state()
        state, toast = c.run(server, slim(base))
        for div in (DIV, 'Sr'):
            lost = [(m['white'], m['red']) for m, g in zip(rows(mine, div), rows(state, div)) if m != g]
            c.check(not lost, f'{div}: lost {lost}')
        c.quiet(toast)
        return c
    return run


def pools_redrawn(browser, problems):
    """The pools were drawn again there without a player: no result aged out here is put on the new draw."""
    c = Case(browser, long_entries('Round Robin'), problems)
    c.as_device('me')
    base = c.app.payload()
    server = c.server(base, lambda: c.page.evaluate(POOL_REDRAW, ['O2']))
    for _ in range(60):
        c.play('W')
    mine = c.state()
    pair = lambda m: tuple(sorted((m['white'], m['red'])))
    listed = {pair(mine['allMatches'][DIV][p['path'][2]]) for e in mine['courtActionHistory']['A'] for p in e['patches']
              if p['path'][0] == 'allMatches' and p['path'][1] == DIV and p['path'][3] in RESULT}
    state, _toast = c.merge(c.app.payload(), server, base)
    there = {pair(m) for m in server['state']['allMatches'][DIV]}
    done = {pair(m) for m in state['allMatches'][DIV] if m['done']}
    c.check(done <= listed, f'results without an action came along: {sorted(done - listed)}')
    extra = {pair(m) for m in state['allMatches'][DIV] if m.get('pool') != 'Championship'} - there
    c.check(extra <= listed, f'old pairings came back: {sorted(extra - listed)}')
    return c


# ---- The later match was started there first ---------------------------------------------------

def started_text(div, m):
    return (f"{div}: {m['white']} vs {m['red']} has started on another device, "
            "so this court's change to an earlier match was not saved.")


def later_started(how, finished=False, known=False):
    """Both semifinals are saved. The other device scores the Final while this one changes a semifinal."""
    def run(browser, problems):
        c = Case(browser, bracket(4), problems)
        c.as_device('me')
        first = c.play('W')
        c.play('W')
        base = c.app.payload()
        final = {}
        server = c.server(base, lambda: final.update(c.play('W', finish=2 if finished else 0)))
        if known:
            base = server
            c.page.evaluate(APPLY, base)
        if how == 'undo':
            c.page.evaluate('()=>KSMTest.app.undo()')
        else:
            assert c.page.evaluate(REOPEN, [DIV, first['node']]) == {'ok': True}
            c.play('R')
            if how == 'edit and Final':
                mine_final = c.play('R')
        state, toast = c.run(server, base)
        if known:
            got = node(state, DIV, first['node'])
            c.check((got['completedResult'] or {}).get('winner') == first['red'], f'a change made knowingly is lost: {row(got)}')
            c.quiet(toast)
            return c
        c.as_server(state, server)
        c.told(toast, started_text(DIV, final), *([changed_text(DIV, mine_final)] if how == 'edit and Final' else []))
        return c
    return run


def reopened(how, there):
    """#319: both semifinals (and, unless `there` is 'started', a Final with one point) were loaded here. This device reopens a
    semifinal (Reopen is on no Undo list). `there`: 'started' the Final there; 'untouched'; 'undone' that point; 'more' points on it;
    'taken': another device took it over, without a point."""
    def run(browser, problems):
        c = Case(browser, bracket(4), problems)
        c.as_device('me')
        c.play('W')
        second = c.play('W')
        final = {}
        if there != 'started':
            final = c.play('W', finish=0)
        base = c.app.payload()
        change = {'started': lambda: final.update(c.play('W', finish=0)), 'untouched': None,
                  'undone': lambda: c.page.evaluate("()=>{KSMTest.prepareCourt('A');KSMTest.app.undo()}"),
                  'more': lambda: c.page.evaluate("()=>{KSMTest.prepareCourt('A');KSMTest.app.point('W','K')}"), 'taken': None}[there]
        server = c.server(base, change)
        if there == 'taken':
            claim(node(server['state'], DIV, 'F'))
        assert c.page.evaluate(REOPEN, [DIV, second['node']]) == {'ok': True}
        labels = own(c.state())
        c.check(len(labels) == 3, f'the reopened matches are still on the Undo list: {labels}')
        if how == 'undo':
            c.page.evaluate("()=>KSMTest.app.undo()")
        mine = c.state()
        state, toast = c.run(server, base)
        if there in ('untouched', 'undone'):
            c.check(rows(state, DIV) == rows(mine, DIV), f'not as here: {[(a, b) for a, b in zip(rows(state, DIV), rows(mine, DIV)) if a != b]}')
            c.quiet(toast)
        else:
            c.as_server(state, server)
            c.told(toast, started_text(DIV, final))
        return c
    return run


def reopen_lost(why):
    """#338: a Reopen that cannot be brought along is told. 'landed': a save of this device landed and its reply was lost;
    'name': a player's name was corrected there."""
    def run(browser, problems):
        c = Case(browser, bracket(4), problems)
        c.as_device('me')
        first = c.play('W')
        base = c.app.payload()
        if why == 'landed':
            c.play('W')
            server = c.app.payload()
        else:
            server = c.server(base, lambda: c.play('W', finish=0))
            server = json.loads(json.dumps(server).replace(f'"{first["red"]}"', '"Corrected"'))
        assert c.page.evaluate(REOPEN, [DIV, first['node']]) == {'ok': True}
        state, toast = c.run(server, base)
        c.as_server(state, server)
        c.told(toast, 'was not reopened. Please reopen it again.')
        c.check(first['white'] in toast, f'the match is not named: {toast!r}')
        return c
    return run


def redraw_cancelled(browser, problems):
    """A division drawn again here empties its matches, as a Reopen does. "Re-apply your change?" is answered no: every result there
    stays, also the ones whose actions are no longer on the Undo list."""
    c = Case(browser, long_entries(), problems)
    for _ in range(29):  # four actions each: the first matches are off the list of 100
        c.page.evaluate("()=>{KSMTest.prepareCourt('A');KSMTest.play([['R','M'],['W','M'],['W','K']])}")
    base = c.app.payload()
    server = c.server(base, lambda: c.play('W'))
    c.page.evaluate("()=>{window.confirm=()=>true;KSMTest.app.generatePools({validated:true});window.confirm=()=>false}")
    assert not any(r['done'] for r in rows(c.state(), DIV)), 'the draw was not made again'
    state, _toast = c.merge(c.app.payload(), server, slim(base))
    c.as_server(state, server)
    return c


def taken_over(scored_on, finish):
    """#320: this device took the match over from the other one (confirmed) and scored on. The other device's save on the other
    court makes the conflict; with `scored_on` it also scored once more on the match, unknown here."""
    def run(browser, problems):
        c = Case(browser, bracket(4), problems)
        c.page.evaluate("()=>{KSMTest.app.cloudSession.tournamentId='t';window.confirm=()=>true}")
        first = c.play('R', finish=0)
        base = c.app.payload()

        def change():
            if scored_on:
                c.page.evaluate("()=>{KSMTest.prepareCourt('A');KSMTest.app.point('R','K')}")
            c.play('W', finish=0, court='B')
        server = c.server(base, change)
        c.page.evaluate("()=>{KSMTest.prepareCourt('A');KSMTest.app.takeOverMatch();for(const l of ['M','K'])KSMTest.app.point('W',l)}")
        if finish:
            c.page.evaluate('KSMTest.app.nextMatch()')
        mine = c.state()
        state, toast = c.run(server, base)
        got = node(state, DIV, first['node'])
        if scored_on:
            c.as_server(state, server)
            c.told(toast, held_text(DIV, first))
            return c
        c.check(rows(state, DIV) == rows(mine, DIV), f'the score after the take over is lost: {row(got)}')
        c.check(finish or got['scoredBy']['clientId'] == 'me', f"the match is held by {got.get('scoredBy')}")
        c.check(any(m['wp'] for m in rows(state, 'Kid')), "the other court's point is lost")
        c.quiet(toast)
        return c
    return run


def later_started_championship(browser, problems):
    """The last pool match is undone and won by the other player here, after the championship was started there."""
    c = pools(browser, problems)
    c.as_device('me')
    play_pools(c)
    base = c.app.payload()
    semi = {}
    server = c.server(base, lambda: semi.update(c.play('W', finish=0)))
    for _ in range(40):
        c.page.evaluate('()=>KSMTest.app.undo()')
    while c.page.evaluate("()=>KSMTest.prepareCourt('A').pool") != 'Championship':
        c.play('R', finish=1)
    state, toast = c.run(server, base)
    c.check(row(node(state, DIV, semi['node'])) == row(node(server['state'], DIV, semi['node'])), f"the started match: {row(node(state, DIV, semi['node']))}")
    c.told(toast, started_text(DIV, semi))
    return c


def later_started_team(browser, problems):
    """This court undoes the last bout of a pairing whose winner has started the Final on the other device."""
    c = Case(browser, team_entries(), problems)
    c.div = TEAM
    c.as_device('me')
    for _ in range(3):
        c.play('W', finish=1)
    base = c.app.payload()
    final = {}
    server = c.server(base, lambda: final.update(c.play('W', finish=0)))
    c.page.evaluate('()=>KSMTest.app.undo()')
    state, toast = c.run(server, base)
    c.as_server(state, server)
    c.told(toast, started_text(TEAM, final))
    return c


CASES = {
    'reply lost, then Edit result and the Final': lost_reply,
    'kachinuki, a draw after a refused bout': kachinuki_next,
    'more than 100 actions offline': many_offline(None),
    'more than 100 actions offline, first match finished there': many_offline('finished'),
    'more than 100 actions offline, pools': many_offline(None, 'Round Robin'),
    'reply lost, reopened there, then more than 100 actions': landed_then_open('reopened'),
    'reply lost, reopened there, the base as the app keeps it': landed_then_open('reopened', small=True),
    'reply lost, undone there, then more than 100 actions': landed_then_open('undone'),
    'in progress when it went offline, bracket': in_progress('Single Elimination'),
    'in progress when it went offline, pools': in_progress('Round Robin'),
    'pools drawn again there, then more than 100 actions': pools_redrawn,
    'later match started there, result edited here': later_started('edit'),
    'later match started there, result edited and Final scored here': later_started('edit and Final'),
    'later match finished there, result edited here': later_started('edit', finished=True),
    'later match finished there, undone here': later_started('undo', finished=True),
    'later match started there, the pools changed here': later_started_championship,
    'later match started there, team bout undone here': later_started_team,
    'control: the later match was known, result edited': later_started('edit', known=True),
    **{f'reopened here{", then Undo" if how == "undo" else ""}, the Final {there} there': reopened(how, there)
       for how in ('only', 'undo') for there in ('started', 'untouched', 'undone', 'more', 'taken')},
    'reopened here, an own save landed unseen': reopen_lost('landed'),
    'reopened here, a name corrected there': reopen_lost('name'),
    'drawn again here, then their version kept': redraw_cancelled,
    'taken over here, a point': taken_over(False, False),
    'taken over here, finished': taken_over(False, True),
    'taken over here, scored on there': taken_over(True, True),
    'bracket 305, first match held': issue_case('held', 'left'),
    'bracket 305, first match finished with another winner': issue_case('finished', 'left'),
    'bracket 305, Final point undone, first match held': issue_case('held', 'undone'),
    'bracket two later rounds, held': chain_case('held'),
    'bracket two later rounds, finished': chain_case('finished'),
    'control: same winner on both': same_winner,
    'control: a loaded result reopened and scored again': rescored(True),
    'control: own unsaved result reopened and scored again': rescored(False),
    'no show, a point offline': no_show_case('point'),
    'no show, a match offline': no_show_case('match'),
    'no show, the bracket offline': no_show_case('all'),
    'championship, semifinal held': championship_case('held'),
    'championship, semifinal finished': championship_case('finished'),
    'control: championship after the last pool match': championship_kept('decided'),
    'control: championship with an undecided pool': championship_kept('undecided'),
    'team, first bout held': team_case('held'),
    'team, pairing finished with another winner': team_case('finished'),
    'control: team same winner': team_case('same'),
    'grand champion, semifinalist corrected': gc_case('corrected'),
    'grand champion, semifinalist corrected, Final only started': gc_case('corrected', final_finished=False),
    'grand champion, semifinalist withdrawn, runner-up': gc_case('runner-up'),
    'grand champion, semifinalist withdrawn, fusen-sho': gc_case('fusen-sho'),
    'control: grand champion, source only reopened': gc_case('reopened'),
    'grand champion, semifinal held': gc_case('held'),
    'grand champion, semifinal finished': gc_case('finished'),
    'grand champion without places, semifinal held': gc_case('held', plain=True),
    'grand champion without places, semifinal finished': gc_case('finished', plain=True),
    'control: grand champion': gc_case('kept'),
}


def main():
    wanted = sys.argv[1:]
    failed = []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        for name, case in CASES.items():
            if wanted and not any(w in name for w in wanted):
                continue
            problems = []
            try:
                c = case(browser, problems)
                fails = c.fails + problems
                c.page.close()
            except Exception as e:  # a case that cannot run is reported with the others
                fails = [f'ERROR {type(e).__name__}: {e}']
            print(f"{'FAIL' if fails else 'ok  '} {name}")
            for f in fails:
                print(f'       {f}')
            if fails:
                failed.append(name)
        browser.close()
    assert not failed, f'{len(failed)} cases failed: {failed}'
    print('PASS no score stays on players it was not scored for after a save conflict, and each loss is told (#305)')


if __name__ == '__main__':
    main()
