"""A corrected result leaves the division as if the match had been played that way (#13, 1.8).

Random divisions of every kind are played part of the way, one finished match gets another score, and the same division is
played again from its draw with that score from the start. Both must have the same matches, players, results and winners. A
refused correction must be one that a started match really depends on: played again, that match is not reached or has others.

    .venv/bin/python tests/edit-result-rules-test.py [first seed] [last seed] [kind]
"""
import json
import random
import sys

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp
from ksm_browser import launch_chromium

def team_format(n):
    return ('3-Person Team', 'Kachinuki')[n(0, 1)]


# team2: one team match, so the corrected bout is often its last one.
KINDS = {
    'elim': lambda n: {'name': 'Op', 'format': 'Single Elimination', 'court': 'A', 'entrants': people(n(4, 9))},
    'pool': lambda n: {'name': 'Op', 'format': 'Round Robin', 'court': 'A', 'entrants': people(n(3, 5))},
    'champ': lambda n: {'name': 'Op', 'format': 'Round Robin', 'court': 'A', 'entrants': people(n(6, 9))},
    'team3': lambda n: {'team': True, 'format': '3-Person Team', 'tournament': 'Single Elimination', 'teams': n(3, 5), 'court': 'A'},
    'kachi': lambda n: {'team': True, 'format': 'Kachinuki', 'tournament': 'Single Elimination', 'teams': n(3, 5), 'court': 'A'},
    'team2': lambda n: {'team': True, 'format': team_format(n), 'tournament': 'Single Elimination', 'teams': 2, 'court': 'A'},
    'teamrr': lambda n: {'team': True, 'format': '3-Person Team', 'tournament': 'Round Robin', 'teams': n(3, 4), 'court': 'A'},
    'kachirr': lambda n: {'team': True, 'format': 'Kachinuki', 'tournament': 'Round Robin', 'teams': 3, 'court': 'A'},
}
JS = r"""()=>{
const A=KSMTest.app,clone=x=>JSON.parse(JSON.stringify(x));
const id=m=>A.matchSyncIdentity(m),won=m=>!m.done?'':(m.wp||[]).length>(m.rp||[]).length?'W':(m.rp||[]).length>(m.wp||[]).length?'R':'-';
window.ED={
  div:()=>Object.keys(A.state.allMatches).find(d=>A.state.allMatches[d].length),
  // Plays up to `n` matches; `pick(m, i)` gives the points, or null to stop there.
  play(n,pick){let i=0;for(;i<n;i++){const m=KSMTest.prepareCourt('A');if(!m)break;const pts=pick(m,i);if(!pts)break;KSMTest.play(pts)}return i},
  random(n,scores,partly){const k=ED.play(n,(m,i)=>{let s=scores[i];return !s.length&&KSMTest.mustWin(m)?[['W','M']]:s});
    if(partly){const m=KSMTest.prepareCourt('A');if(m)A.point('R','K')}return k},
  // The results by match, and whether each was played.
  results(){const out={};for(const m of A.state.allMatches[ED.div()])if(m.done||m.wp.length||m.rp.length)out[id(m)]={wp:m.wp,rp:m.rp,done:m.done,who:ED.who(m)};return out},
  // Its players, and for a tiebreak how many are level: another group plays another series.
  who(m){return [m.white,m.red,m.tiebreak&&(!m.teamPair||m.roundRobinTiebreak)?A.state.allMatches[ED.div()].filter(x=>x.tiebreak&&x.pool===m.pool&&x.tiebreakSeries===m.tiebreakSeries).length:0].join()},
  again(draw,results){A.applyTournamentPayload(clone(draw),false,{source:'test'});
    const left={...results};
    // Any match that can be played now and has a result: a correction can open a match before the ones played after it.
    for(let i=0;i<200;i++){KSMTest.prepareCourt('A');const d=ED.div(),index=A.state.allMatches[d].findIndex(m=>left[id(m)]&&ED.who(m)===left[id(m)].who&&A.individualMatchReady(m));
      if(index<0)break;A.applyCourtState('A',{division:d,index},true);
      const m=A.state.allMatches[d][index],r=left[id(m)];delete left[id(m)];
      const pts=[...r.wp.map(p=>['W',p]),...r.rp.map(p=>['R',p])];if(!r.done){pts.forEach(([s,p])=>A.point(s,p));continue}
      if(!pts.length&&KSMTest.mustWin(m)){left.tie=1;break}KSMTest.play(pts)}
    return Object.keys(left)},
  look(){const st=A.state,d=ED.div();return {
    matches:st.allMatches[d].map(m=>[id(m),m.white,m.red,!!m.done,m.wp,m.rp,m.templateNode?!!m.ready:null]).sort((a,b)=>a[0]<b[0]?-1:1),
    order:st.allMatches[d].filter(m=>!m.done).map(id),
    nodes:['singleElimNodes','teamBracketNodes'].map(k=>(st[k]?.[d]||[]).map(n=>[n.id,n.winner?.name??(n.winner||null)]))}},
  open(){const m=KSMTest.prepareCourt('A');return m?id(m):null},
  list:()=>A.KSMCommands.editableResults(ED.div()),
  preview:(i,s)=>A.KSMCommands.previewResultEdit(ED.div(),i,s),
  save:(i,s,seen)=>A.KSMCommands.saveResultEdit(ED.div(),i,s,seen),
};}"""


def people(n):
    return [{'name': f'P{i}', 'dojo': f'D{i}', 'seed': '', 'status': 'Checked'} for i in range(1, n + 1)]


def main():
    args = sys.argv[1:]
    first, last = (int(args[0]), int(args[1])) if len(args) > 1 else (0, 88)
    kinds = args[2].split(',') if len(args) > 2 else list(KINDS)
    problems, wrong, count = [], [], {'saved': 0, 'refused': 0}
    with sync_playwright() as p:
        browser = launch_chromium(p)
        app = KsmApp.local(browser.new_page(), 'D', problems=problems)
        page = app.page
        page.evaluate('()=>{window.confirm=()=>true;window.alert=()=>{};window.prompt=()=>null}')
        page.evaluate(JS)
        scores = [[['W', 'M']], [['R', 'K']], [['W', 'M'], ['W', 'D']], [['R', 'M'], ['W', 'K'], ['R', 'T']], [], [['W', 'K'], ['R', 'M']]]
        edits = [(['M'], []), ([], ['K']), (['M', 'K'], []), (['M'], ['K', 'D']), ([], []), (['M'], ['K'])]
        for seed in range(first, last):
            rng = random.Random(seed)
            kind = kinds[seed % len(kinds)]
            page.evaluate("()=>KSMTest.app.setDraw({generated:false,managementRevision:0})")
            app.configure([KINDS[kind](rng.randint)])
            draw = app.payload()
            for key in ('courtActionHistory', 'courtRedoHistory', 'courtUndoLog'):  # not the last division's
                draw['state'][key] = {'A': [], 'B': []}
            page.evaluate("p=>KSMTest.app.applyTournamentPayload(p,false,{source:'test'})", draw)
            page.evaluate('([n,s,p])=>ED.random(n,s,p)', [rng.randint(1, 30), [rng.choice(scores) for _ in range(40)], rng.random() < .3])
            # Half of the time some of it is undone first, and the correction is followed by Undo and Redo.
            turns = rng.random() < .5
            if turns:
                page.evaluate('n=>{for(;n>0;n--)KSMTest.app.undo()}', rng.randint(0, 5))
            done = page.evaluate('()=>ED.list()')
            if not done:
                continue
            match, (wp, rp) = rng.choice(done), rng.choice(edits)
            score = {'wp': wp, 'rp': rp, 'wt': 0, 'rt': 0}
            preview = page.evaluate('([i,s])=>ED.preview(i,s)', [match['id'], score])
            if not preview['ok'] and 'has started' not in preview['text']:
                continue
            results = page.evaluate('()=>ED.results()')
            before, saved = page.evaluate('()=>ED.look()'), page.evaluate('([i,s,e])=>ED.save(i,s,e)', [match['id'], score, match['seen']])
            if turns and saved['ok']:
                for step in rng.choices(['undo', 'redo', 'redo'], k=rng.randint(1, 7)):
                    page.evaluate('s=>{KSMTest.app[s]()}', step)
                results = page.evaluate('()=>ED.results()')
                if results.get(match['id'], {}).get('wp') != wp or results[match['id']]['rp'] != rp:
                    wrong.append(f"seed {seed} {kind}: Undo or Redo took the correction back")
                    continue
            got, opened = page.evaluate('()=>ED.look()'), page.evaluate('()=>ED.open()')
            if not (turns and saved['ok']):
                results[match['id']].update(wp=wp, rp=rp)
            left = page.evaluate('([d,r])=>ED.again(d,r)', [draw, results])
            want = page.evaluate('()=>ED.look()')
            tag = f"seed {seed} {kind}: {match['label']} {match['white']} vs {match['red']} -> {wp} {rp}"
            if saved['ok']:
                count['saved'] += 1
                if 'tie' in left:  # a draw the test's own player does not enter
                    continue
                if left:
                    wrong.append(f'{tag}: saved, but played again these are not reached: {left}')
                elif got != want:
                    diff = [(a, b) for a, b in zip(got['matches'], want['matches']) if a != b][:2] if len(got['matches']) == len(want['matches']) else \
                        [[m for m in got['matches'] if m not in want['matches']][:3], [m for m in want['matches'] if m not in got['matches']][:3]]
                    wrong.append(f"{tag}: not as played again {json.dumps(diff)} nodes {got['nodes'] == want['nodes']} order {got['order'] == want['order']}")
                elif not turns and opened != page.evaluate('()=>ED.open()'):
                    wrong.append(f'{tag}: the court is on {opened}')
            else:
                count['refused'] += 1
                if got != before:
                    wrong.append(f'{tag}: refused, but something changed')
                if not left:
                    wrong.append(f"{tag}: refused for nothing: {preview['text']}")
        browser.close()
    for line in wrong[:12]:
        print(line[:900])
    assert not wrong, f'{len(wrong)} of {count}'
    assert not problems, problems[:5]
    assert args or (count['saved'] > 25 and count['refused'] > 5), count
    print(f'PASS a corrected result is as if played that way: {count}')


if __name__ == '__main__':
    main()
