"""A pool match of an old draw never comes back next to the new draw's (#344).

The save conflict's merge (rebaseLocalPayloadOnRecord), on the built app without a server. A pool match is found on the
other copy by its pool, place in the order and players, so after a new draw it could be missing there: it was added, and the pair was in
the division twice. As for a bracket (bracket-redrawn-score-test.py), such a score is dropped whole and the scorekeeper is told.
  1. Another device added a player who sorts first and drew the division again: each pair is there once, for a round
     robin, pools and teams, with matches finished, half scored or only opened here.
  2. Drawn again here and then scored here: the draw, the scores and the Undo list are kept.
  4. The other draw has other teams in the same places: a team's score never lands on them.
  5. A last bout whose Next Match made tiebreaks, or the next kachinuki bout, is dropped whole and told too.
  6. Daihyosen between level teams are no part of the draw: kept, also once they are off the Undo list.
  3. Not drawn again there: every score is kept, also when the other device scored another match.

    .venv/bin/python tests/pool-redrawn-score-test.py
"""
from collections import Counter

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp
from ksm_browser import launch_chromium

DIV = 'Op'
MERGE = """([local,server,base])=>{window.confirm=()=>true;return KSMTest.app.rebaseLocalPayloadOnRecord(local,{payload:server,revision:1},0,base).state}"""
APPLY = "p=>KSMTest.app.applyTournamentPayload(p,false,{source:'test'})"
LOST = 'was not saved: the draw was changed on another device'


def people(prefix, names):
    return [{'name': f'{prefix}{n}', 'dojo': f'{prefix} Dojo {n}', 'seed': '', 'status': 'Checked'} for n in names]


def pairs(matches):
    """How often each pair (of players, or of teams and position) is in the division."""
    return Counter((frozenset((m['teamWhite'], m['teamRed'])), m['position']) if m.get('teamPair') else frozenset((m['white'], m['red'])) for m in matches)


def main():
    problems = []
    with sync_playwright() as p:
        browser = launch_chromium(p)

        def device(division):
            page = browser.new_page(viewport={'width': 1280, 'height': 1000})
            app = KsmApp.local(page, 'D', problems=problems)
            app.answers['Create Staff password'] = ''
            app.configure([division, {'name': 'Kid', 'format': 'Round Robin', 'court': 'B', 'entrants': people('K', [1, 2, 3])}])
            page.evaluate("()=>{const c=KSMTest.app.cloudSession;c.clientId='me';c.court='A'}")
            return app, app.payload()

        def draw_again(app, add):
            app.page.evaluate("""([div,add])=>{const p=KSMTest.app.tournamentPayload(),s=p.state,k=s.teams.length&&!s.divisions.includes(div)?'teams':'competitors';
              const like=k==='teams'?s.teams[0]:s.competitors.find(c=>c.division===div);
              s[k].unshift(k==='teams'?{...like,id:undefined,team:add,senpo:'A1',chuken:'A2',taisho:'A3'}:{...like,id:undefined,name:add,dojo:'New Dojo'});
              KSMTest.app.applyTournamentPayload(p,false,{source:'test'});KSMTest.app.regenerateSingleDivision(div)}""", [app.division, add])

        def first_team_out(app):
            app.page.evaluate("""()=>{const p=KSMTest.app.tournamentPayload();p.state.teams.shift();
              KSMTest.app.applyTournamentPayload(p,false,{source:'test'});KSMTest.app.regenerateSingleDivision('Team Tournament')}""")

        def server_copy(app, base, change):
            change(app)
            saved = app.payload()
            app.page.evaluate(APPLY, base)
            return saved

        def merge(app, server, base):
            app.page.evaluate("()=>document.querySelectorAll('[id*=oast]').forEach(x=>{x.textContent=''})")
            return app.page.evaluate(MERGE, [app.payload(), server, base]), app.toast()

        def play(app, kind):
            app.page.evaluate("""kind=>{KSMTest.prepareCourt('A');if(kind==='done')KSMTest.play([['W','M']]);else if(kind==='half')KSMTest.app.point('W','M')}""", kind)

        rr = {'name': DIV, 'format': 'Round Robin', 'court': 'A', 'entrants': people('P', [1, 2, 3, 4])}
        pools = {'name': DIV, 'format': 'Pools', 'court': 'A', 'entrants': people('P', range(1, 7))}
        team = {'team': True, 'format': '3-Person Team', 'tournament': 'Round Robin', 'teams': 3, 'court': 'A'}
        for division in (rr, pools, team):
            for played, last in ((1, 'done'), (2, 'done'), (3, 'done'), (0, 'half'), (1, 'half'), (1, 'opened')):
                app, base = device(division)
                app.division = next(d for d in base['state']['allMatches'] if d != 'Kid')
                where = f'{division.get("name", "teams")} {division["format"]}, {played} scored, then {last}'
                drawn = server_copy(app, base, lambda a: draw_again(a, 'A new one'))
                want = pairs(drawn['state']['allMatches'][app.division])
                assert want != pairs(base['state']['allMatches'][app.division]), f'{where}: not drawn again, so this test shows nothing'
                for _ in range(played):
                    play(app, 'done')
                if last != 'done':
                    play(app, last)
                state, toast = merge(app, drawn, base)
                got = state['allMatches'][app.division]
                assert pairs(got) == want, f'{where}: {len(got)} matches, {sum(want.values())} drawn: {pairs(got) - want}'
                kept, scored = sum(bool(m['done'] or m['wp']) for m in got), played + (last == 'half')
                labels = [e['label'] for k in ('courtActionHistory', 'courtRedoHistory') for e in state[k]['A']]
                assert kept == scored or LOST in toast, f'{where}: {kept} kept and the scorekeeper is not told: {toast!r}'
                assert kept or not labels, f'{where}: a dropped action can still be undone: {labels}'
                app.page.close()

        # 2. Drawn again here, then scored
        app, base = device(rr)
        app.division = DIV
        other = server_copy(app, base, lambda a: a.page.evaluate("()=>{KSMTest.prepareCourt('B');KSMTest.play([['W','M']])}"))
        draw_again(app, 'A new one')
        want = pairs(app.payload()['state']['allMatches'][DIV])
        play(app, 'done')
        state, toast = merge(app, other, base)
        assert pairs(state['allMatches'][DIV]) == want and sum(m['done'] for m in state['allMatches'][DIV]) == 1, state['allMatches'][DIV]
        assert LOST not in toast, toast
        app.page.close()

        # 3. Not drawn again
        app, base = device(rr)
        app.division = DIV
        other = server_copy(app, base, lambda a: a.page.evaluate("()=>{KSMTest.prepareCourt('B');KSMTest.play([['W','M']])}"))
        play(app, 'done'); play(app, 'done')
        state, toast = merge(app, other, base)
        assert sum(m['done'] for m in state['allMatches'][DIV]) == 2 and LOST not in toast, toast
        assert sum(m['done'] for m in state['allMatches']['Kid']) == 1
        app.page.close()

        # 4. Other teams in the same places
        for fmt in ('3-Person Team', 'Kachinuki'):
            app, base = device({**team, 'format': fmt, 'teams': 4})
            app.division = 'Team Tournament'
            other = server_copy(app, base, first_team_out)
            assert not any('Team A' in (m['teamWhite'], m['teamRed']) for m in other['state']['allMatches'][app.division])
            play(app, 'done')
            assert any(m['done'] and 'Team A' in (m['teamWhite'], m['teamRed']) for m in app.payload()['state']['allMatches'][app.division])
            state, toast = merge(app, other, base)
            got = state['allMatches'][app.division]
            assert not any(m['done'] or m['wp'] or m['rp'] for m in got), f'{fmt}: a score is on other teams: {got}'
            assert LOST in toast and not state['courtActionHistory']['A'], (fmt, toast)
            app.page.close()

        # 5. The last bout makes other bouts
        for division, scores in (({**rr, 'entrants': people('P', [1, 2, 3])}, [[], [], []]), ({**team, 'format': 'Kachinuki', 'teams': 4}, [[['W', 'M']]])):
            app, base = device(division)
            app.division = next(d for d in base['state']['allMatches'] if d != 'Kid')
            drawn = server_copy(app, base, first_team_out if division.get('team') else lambda a: draw_again(a, 'A new one'))
            app.page.evaluate("s=>{for(const x of s){KSMTest.prepareCourt('A');KSMTest.play(x)}}", scores)
            here = app.payload()['state']
            assert any(app.division in (e.get('matchOps') or {}) for e in here['courtActionHistory']['A']), 'no bout was made, so this test shows nothing'
            state, toast = merge(app, drawn, base)
            want, got = pairs(drawn['state']['allMatches'][app.division]), state['allMatches'][app.division]
            assert pairs(got) == want and LOST in toast, f'{app.division}: {pairs(got) - want}, {toast!r}'
            assert any(m['done'] for m in got) or not state['courtActionHistory']['A'], [e['label'] for e in state['courtActionHistory']['A']]
            app.page.close()

        # 6. Daihyosen
        for aged in (False, True):
            app, base = device(team)
            app.division = 'Team Tournament'
            app.page.evaluate("""()=>{const beats={'Team A':'Team B','Team B':'Team C','Team C':'Team A'};for(let i=0;i<9;i++){const m=KSMTest.prepareCourt('A');KSMTest.play([[beats[m.teamWhite]===m.teamRed?'W':'R','M']])}}""")
            base = app.payload()
            made = [m for m in base['state']['allMatches'][app.division] if m.get('roundRobinTiebreak')]
            assert made, 'no daihyosen, so this test shows nothing'
            other = server_copy(app, base, lambda a: a.page.evaluate("()=>{KSMTest.prepareCourt('B');KSMTest.play([['W','M']])}"))
            other['state']['allMatches'][app.division] = [m for m in other['state']['allMatches'][app.division] if not m.get('roundRobinTiebreak')]
            play(app, 'done')
            if aged:
                app.page.evaluate("()=>{const p=KSMTest.app.tournamentPayload();p.state.courtActionHistory.A=[];KSMTest.app.applyTournamentPayload(p,false,{source:'test'})}")
            state, toast = merge(app, other, base)
            assert 'the draw was changed' not in toast, f'aged {aged}: {toast}'
            app.page.close()
        assert not problems, '\n'.join(problems)
        browser.close()
    print('PASS after a new draw on another device each pool pair is there once, and a score that is not kept is told (#344)')


if __name__ == '__main__':
    main()
