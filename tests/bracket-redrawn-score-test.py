"""A score never lands on other players than it was made for when a single elimination bracket changes around it (#118).

The save conflict's merge (rebaseLocalPayloadOnRecord) and Redo, on the built app without a server:
  1. The bracket grew on the other device (9 to 10 players), so P1 is another match: the score made here is dropped, the
     scorekeeper is told, and the action leaves the Undo list. The same for a score made on the other court by this tab.
     Also when a late entry made a play-in of a player's direct place, with one match or the whole bracket scored here.
  2. The bracket was swapped here and then scored, the other device changed something else: swap, score and Undo are kept.
  3. The same, but the other device changed this bracket too and its version is kept: the score goes, with the notice.
  4. Undo, then the bracket is swapped (here, or on the other device): Redo is refused with a notice; without a swap it works.

    .venv/bin/python tests/bracket-redrawn-score-test.py
"""
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel
from ksm_browser import launch_chromium

DIV = 'Op'
PLAY = """court=>{const m=KSMTest.prepareCourt(court);const r=[m.division,m.elimNodeId,m.red,m.white];KSMTest.play([['W','M']]);return r}"""
MERGE = """([local,server,base,ok])=>{window.confirm=()=>ok;return KSMTest.app.rebaseLocalPayloadOnRecord(local,{payload:server,revision:1},0,base).state}"""
APPLY = "p=>KSMTest.app.applyTournamentPayload(p,false,{source:'test'})"
LOST = f'Your score in {DIV} was not saved'
REDO = f'Redo not applied: the match in {DIV} has other players now'


def people(prefix, n):
    return [{'name': f'{prefix}{i}', 'dojo': f'{prefix} Dojo {i}', 'seed': '', 'status': 'Checked'} for i in range(1, n + 1)]


def swap(app, a, b):
    app.pools(DIV)
    app.click('bracket-edit')
    for n in (a, b):
        app.page.locator(f'{sel("bracket-edit-slot")}[data-place="{n}"]').click()
    app.click('bracket-edit-save')


def late_entry(app, total):
    app.page.evaluate("""div=>{const p=KSMTest.app.tournamentPayload();
      p.state.competitors.push({...p.state.competitors[0],id:undefined,name:'New',dojo:'New Dojo',seed:'',status:'Checked',division:div});
      KSMTest.app.applyTournamentPayload(p,false,{source:'test'})}""", DIV)
    app.pools(DIV)
    app.click('pools-regenerate')
    app.click('regenerate-continue')
    app.page.locator('#regenerateModal button', has_text='Update').last.click(timeout=5000)
    app.wait_for(lambda: len(app.payload()['state']['singleElimComps'][DIV]) == total, message='the late entry is in the bracket')


def main():
    problems = []
    with sync_playwright() as p:
        browser = launch_chromium(p)

        def device(n):
            page = browser.new_page(viewport={'width': 1280, 'height': 1000})
            app = KsmApp.local(page, 'D', problems=problems)
            app.answers['Create Staff password'] = ''
            app.configure([{'name': DIV, 'format': 'Single Elimination', 'court': 'A', 'entrants': people('P', n)},
                           {'name': 'Kid', 'format': 'Single Elimination', 'court': 'B', 'entrants': people('K', 4)}])
            page.evaluate("()=>{const c=KSMTest.app.cloudSession;c.clientId='me';c.court='A'}")
            return app, app.payload()

        bouts = lambda state: {m['elimNodeId']: m for m in state['allMatches'][DIV]}
        places = lambda state: [c and c['name'] for c in state['singleElimComps'][DIV]]
        history = lambda state, court='A': [e['label'] for k in ('courtActionHistory', 'courtRedoHistory') for e in state[k][court]]

        def merge(app, server, base, ok=True):
            app.page.evaluate("()=>document.querySelectorAll('[id*=oast]').forEach(x=>{x.textContent=''})")
            return app.page.evaluate(MERGE, [app.payload(), server, base, ok]), app.toast()

        def server_copy(app, base, change):
            """What the other device saved: `change` made on `base`; this device is back on `base` after it."""
            change(app)
            saved = app.payload()
            app.page.evaluate(APPLY, base)
            return saved

        # 1. The bracket grew there
        app, base = device(9)
        grown = server_copy(app, base, lambda a: late_entry(a, 10))
        assert app.page.evaluate(PLAY, 'A')[:2] == [DIV, 'P1']
        assert history(app.payload()['state']), 'the score is not on the Undo list'
        state, toast = merge(app, grown, base)
        got = bouts(state)
        old = bouts(base['state'])['P1']
        assert [got['P1']['red'], got['P1']['white']] != [old['red'], old['white']], 'P1 is the same match, so this test shows nothing'
        assert not any(m['done'] or m['wp'] or m['rp'] for m in got.values()), f'a score is on other players: {got}'
        assert LOST in toast, f'the scorekeeper is not told: {toast!r}'
        assert history(state) == [], f'the dropped action can still be undone or redone: {history(state)}'
        app.page.close()

        # 1a. It grew there and a match scored here waits for a play-in now (8 to 9), or the whole bracket was scored (7 to 8)
        for n, played in ((8, 4), (7, 6)):
            app, base = device(n)
            grown = server_copy(app, base, lambda a: late_entry(a, n + 1))
            pairs = {node: (red, white) for _, node, red, white in (app.page.evaluate(PLAY, 'A') for _ in range(played))}
            state, toast = merge(app, grown, base)
            got = bouts(state)
            kept = {node for node, m in got.items() if m['done']}
            assert all((got[k]['red'], got[k]['white']) == pairs[k] for k in kept), f'{n}: a score is on other players: {got}'
            assert len(kept) < played and 'F' not in kept, f'{n}: nothing was dropped, or the final is finished before its feeders: {kept}'
            assert LOST in toast, f'{n}: a score is lost and the scorekeeper is not told: {toast!r}'
            app.page.close()

        # 1b. The same, scored by this tab on the court it is not pinned to
        app, base = device(4)
        swapped = server_copy(app, base, lambda a: swap(a, 1, 3))
        app.page.evaluate(PLAY, 'A')
        app.page.evaluate("()=>{KSMTest.app.cloudSession.court='B'}")
        state, toast = merge(app, swapped, base)
        assert places(state) == places(swapped['state']) and not any(m['done'] or m['wp'] for m in bouts(state).values())
        assert LOST in toast and history(state) == [], (toast, history(state))
        app.page.close()

        # 2. Swapped and scored here, something else changed there
        app, base = device(4)
        other = server_copy(app, base, lambda a: a.page.evaluate(PLAY, 'B'))
        swap(app, 1, 3)
        want = places(app.payload()['state'])
        _, node, red, white = app.page.evaluate(PLAY, 'A')
        mine = history(app.payload()['state'])
        state, toast = merge(app, other, base)
        got = bouts(state)[node]
        assert places(state) == want, f'the swap is lost: {places(state)}'
        assert [got['red'], got['white'], got['done']] == [red, white, True] and got['wp'], f'the score is lost: {got}'
        assert LOST not in toast, f'the scorekeeper is told a kept score is lost: {toast!r}'
        assert history(state) == mine, f'the Undo list changed: {history(state)}, {mine}'
        app.page.close()

        # 3. This bracket changed there too, and its version is kept
        app, base = device(4)
        theirs = server_copy(app, base, lambda a: swap(a, 2, 4))
        swap(app, 1, 3)
        app.page.evaluate(PLAY, 'A')
        state, toast = merge(app, theirs, base, ok=False)
        assert places(state) == places(theirs['state'])
        assert not any(m['done'] or m['wp'] for m in bouts(state).values()), f'a score is on other players: {bouts(state)}'
        assert LOST in toast and history(state) == [], (toast, history(state))
        app.page.close()

        # 4. Redo
        def undone(app):
            app.page.evaluate(PLAY, 'A')
            for _ in range(9):
                if not app.payload()['state']['courtActionHistory']['A']:
                    break
                app.page.evaluate('()=>KSMTest.app.undo()')
            state = app.payload()['state']
            assert state['courtRedoHistory']['A'] and not any(m['done'] or m['wp'] for m in bouts(state).values()), 'the score is not undone'

        app, base = device(4)
        undone(app)
        app.page.evaluate('()=>KSMTest.app.redo()')
        assert any(m['wp'] for m in bouts(app.payload()['state']).values()), 'Redo of an unchanged match does not work'
        app.page.close()
        for where in ('here', 'there'):
            app, base = device(4)
            undone(app)
            if where == 'here':
                swap(app, 1, 3)
            else:
                payload = app.payload()
                changed = server_copy(app, payload, lambda a: swap(a, 1, 3))
                app.page.evaluate(APPLY, changed)
            before = app.payload()['state']
            assert before['courtRedoHistory']['A'], 'the Redo list is empty, so this test shows nothing'
            app.page.evaluate("()=>{KSMTest.prepareCourt('A');KSMTest.app.redo()}")
            assert not any(m['done'] or m['wp'] or m['rp'] for m in bouts(app.payload()['state']).values()), f'{where}: Redo scored other players'
            assert REDO in app.toast(), f'{where}: the scorekeeper is not told: {app.toast()!r}'
            app.page.close()
        assert not problems, '\n'.join(problems)
        browser.close()
    print('PASS a score never lands on other players when its bracket changes; one that still fits is kept (#118)')


if __name__ == '__main__':
    main()
