"""A corrected result and a save conflict (#13, 1.8): kept with everything that follows from it, or told.

A random division is played part of the way on both devices. Then one plays on, or corrects a result, and saves; this one
corrects a result, perhaps plays on, and its save is refused and merged. The merged division must be the one its own results
make when it is played from the draw, and every correction and score of either device that is not in it must be named.

    .venv/bin/python tests/edit-result-conflict-test.py [first seed] [last seed] [kind]
"""
import importlib.util
import json
import random
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp
from ksm_browser import launch_chromium

spec = importlib.util.spec_from_file_location('edit_rules', Path(__file__).with_name('edit-result-rules-test.py'))
rules = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rules)

MERGE = """async([local,server,base])=>{const A=KSMTest.app;A.showKsmToast('-');await new Promise(r=>setTimeout(r));const n=KSMTest.toasts().length,c=x=>JSON.parse(JSON.stringify(x));
  A.cloudSession.tournamentId='T';let out;try{out=A.rebaseLocalPayloadOnRecord(c(local),{payload:c(server),revision:2},1,c(base))}finally{A.cloudSession.tournamentId=''}
  return new Promise(r=>setTimeout(()=>r([out,KSMTest.toasts().slice(n).join(' | ')])))}"""
AS = "([p,id])=>{const A=KSMTest.app;A.cloudSession.clientId=id;A.applyTournamentPayload(JSON.parse(JSON.stringify(p)),false,{source:'test'})}"


def main():
    args = sys.argv[1:]
    first, last = (int(args[0]), int(args[1])) if len(args) > 1 else (0, 80)
    kinds = args[2].split(',') if len(args) > 2 else list(rules.KINDS)
    problems, wrong, count = [], [], {'kept': 0, 'told': 0, 'other': 0}
    with sync_playwright() as p:
        browser = launch_chromium(p)
        app = KsmApp.local(browser.new_page(), 'D', problems=problems)
        page = app.page
        page.evaluate('()=>{window.confirm=()=>true;window.alert=()=>{};window.prompt=()=>null}')
        page.evaluate(rules.JS)
        scores = [[['W', 'M']], [['R', 'K']], [['W', 'M'], ['W', 'D']], [['R', 'M'], ['W', 'K'], ['R', 'T']], [], [['W', 'K'], ['R', 'M']]]
        edits = [(['M'], []), ([], ['K']), (['M', 'K'], []), (['M'], ['K', 'D']), ([], [])]
        look = lambda: (page.evaluate('()=>ED.look()'), page.evaluate('()=>ED.results()'))
        same = lambda a, b: bool(a and b) and [a['wp'], a['rp'], a['done']] == [b['wp'], b['rp'], b['done']]
        for seed in range(first, last):
            rng = random.Random(seed)
            kind = kinds[seed % len(kinds)]

            def play(most):
                page.evaluate('([n,s])=>ED.random(n,s,false)', [rng.randint(0, most), [rng.choice(scores) for _ in range(40)]])

            def correct():
                for _ in range(6):
                    done = page.evaluate('()=>ED.list()')
                    if not done:
                        return None
                    m, (wp, rp) = rng.choice(done), rng.choice(edits)
                    if page.evaluate('([i,s,e])=>ED.save(i,s,e)', [m['id'], {'wp': wp, 'rp': rp, 'wt': 0, 'rt': 0}, m['seen']])['ok']:
                        return m['id']
                return None

            page.evaluate("()=>{KSMTest.app.cloudSession.tournamentId='';KSMTest.app.setDraw({generated:false,managementRevision:0})}")
            app.configure([rules.KINDS[kind](rng.randint)])
            draw = app.payload()
            for key in ('courtActionHistory', 'courtRedoHistory', 'courtUndoLog'):  # not the last division's
                draw['state'][key] = {'A': [], 'B': []}
            page.evaluate(AS, [draw, 'other'])
            play(25)
            # 'here': corrected on this device; 'there': only on the other one; 'before': already saved, then Undo and Redo here.
            mode = rng.choice(['here', 'here', 'there', 'before', 'undone'])
            if mode == 'before' and not correct():
                continue
            base = app.payload()
            page.evaluate(AS, [base, 'other'])
            _, was = look()
            if mode == 'there' and not correct() or mode == 'here' and rng.random() < .3 and not correct():
                continue
            if mode == 'undone':  # the other device takes results back, this one plays on: the tiebreaks it plays can be for nothing
                for _ in range(rng.randint(1, 3)):
                    page.evaluate('()=>{KSMTest.app.undo()}')
                play(rng.choice([0, 0, 2]))
            else:
                play(4)
            server, (_, theirs) = app.payload(), look()
            page.evaluate(AS, [base, 'here'])
            play(3 if rng.random() < .6 else 0)  # so the corrected one can be a match only this device has
            mine = correct() if mode == 'here' else None
            if mode == 'here' and not mine:
                continue
            if mode == 'here':
                play(3 if rng.random() < .5 else 0)
            elif mode == 'undone':
                play(4)
            else:
                for step in rng.choice([[], ['undo', 'redo'], ['undo', 'undo', 'redo'], ['undo', 'undo', 'redo', 'redo'], ['undo']]):
                    page.evaluate('s=>{KSMTest.app[s]()}', step)
            local, (_, ours) = app.payload(), look()
            # Outside brackets a match both devices finished keeps this device's result: not what is checked here.
            both = [i for i in ours if not same(ours[i], was.get(i)) and not same(theirs.get(i), was.get(i)) and not same(ours[i], theirs.get(i)) and i in theirs and i != mine]
            if both:
                continue
            merged, told = page.evaluate(MERGE, [local, server, base])
            page.evaluate(AS, [merged, 'here'])
            got, results = look()
            left = page.evaluate('([d,r])=>ED.again(d,r)', [draw, results])
            if 'tie' in left:  # a draw the test's own player does not enter
                continue
            want = page.evaluate('()=>ED.look()')
            tag = f'seed {seed} {kind}: ' + (f'corrected {mine}: {ours[mine]["wp"]} {ours[mine]["rp"]}' if mine else f'corrected {mode}')
            kept = not mine or same(results.get(mine), ours[mine])
            count['other' if not mine else 'kept' if kept else 'told'] += 1
            if not kept and not told:
                wrong.append(f'{tag}: lost without a word')
            if left:
                wrong.append(f'{tag}: played again these are not reached: {left} ({told})')
            elif got['matches'] != want['matches'] or got['nodes'] != want['nodes']:
                diff = [[m for m in got['matches'] if m not in want['matches']][:3], [m for m in want['matches'] if m not in got['matches']][:3]]
                wrong.append(f"{tag}: not as played again {json.dumps(diff)} nodes {got['nodes'] == want['nodes']} ({told})")
            if mode == 'undone' and not told and any(not same(r, was.get(i)) and not same(r, results.get(i)) for i, r in ours.items()):
                wrong.append(f'{tag}: a score of this device is gone without a word')
            for i, r in theirs.items():
                if not same(r, was.get(i)) and not same(r, results.get(i)) and not same(ours.get(i), results.get(i)):
                    wrong.append(f'{tag}: {i} of the other device is gone ({told})')
        browser.close()
    for line in wrong[:12]:
        print(line[:900])
    assert not wrong, f'{len(wrong)} of {count}'
    assert not problems, problems[:5]
    assert args or (count['kept'] > 15 and count['told'] and count['other'] > 15), count
    print(f'PASS a corrected result comes through a save conflict or is told: {count}')


main()
