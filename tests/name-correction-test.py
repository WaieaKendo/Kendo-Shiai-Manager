"""A player's name or dojo corrected in Registration after the draw follows everywhere (#15).

1. A division is played part of the way, a player is corrected, it is played on, with Undo and Redo: the saved tournament is
   the one that had the right name from the start.
2. Save conflict: both devices play on from the same copy and one of them, or both, correct a name. The merged copy is the
   one the same plays give without a correction, with the name corrected.
3. A name another player of the division has, or an empty one, is refused. Both devices correcting the same player: the
   first saved stands and the other is told.
4. The match clock of a corrected player's match goes on.
Random divisions of every individual format, and a grand champion between two of them.

    .venv/bin/python tests/name-correction-test.py [first seed] [last seed]
"""
import json
import random
import re
import sys

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel
from ksm_browser import launch_chromium

MERGE = """async([local,server,base])=>{const A=KSMTest.app;A.showKsmToast('-');await new Promise(r=>setTimeout(r));const n=KSMTest.toasts().length,c=x=>JSON.parse(JSON.stringify(x));
  A.cloudSession.tournamentId='T';let out;try{out=A.rebaseLocalPayloadOnRecord(c(local),{payload:c(server),revision:2},1,c(base))}finally{A.cloudSession.tournamentId=''}
  return new Promise(r=>setTimeout(()=>r([out,KSMTest.toasts().slice(n).join(' | ')])))}"""
AS = "([p,id])=>{const A=KSMTest.app;A.cloudSession.clientId=id;A.applyTournamentPayload(JSON.parse(JSON.stringify(p)),false,{source:'test'})}"
PLAY = """([court,scores])=>{for(const s of scores){const m=KSMTest.prepareCourt(court);if(!m)break;KSMTest.play(!s.length&&KSMTest.mustWin(m)?[['W','M']]:s)}}"""
CORRECT = "([i,key,value])=>KSMTest.app.ksmUpdateCompetitor({index:i},key,value)"
SCORES = [[['W', 'M']], [['R', 'K']], [['W', 'M'], ['W', 'D']], [['R', 'M'], ['W', 'K'], ['R', 'T']], []]
# One second passes at each look at the clock; a device's day, so the order of two devices' plays is the same in every run.
CLOCK = """()=>{const D=Date;window.KSM_DAY=d=>{window.KSM_NOW=D.UTC(2027,2,d)};KSM_DAY(1);
  window.Date=class extends D{constructor(...a){if(a.length)super(...a);else super(window.KSM_NOW+=1000)} static now(){return window.KSM_NOW+=1000}}}"""
KEYS = ['competitors', 'pools', 'allMatches', 'brackets', 'championshipNodes', 'singleElimNodes', 'singleElimComps', 'byeWinners', 'matchCourts', 'courtActionHistory', 'courtRedoHistory', 'courtUndoLog']
TIMES = {'when', 'recordedAt', 'at', 'savedAt', 'updatedAt', 'label', 'target', 'revision', 'since'}


def people(n, tag='K'):
    return [{'name': f'{tag}{i}', 'dojo': f'{tag}D{i}', 'seed': '', 'status': 'Checked'} for i in range(1, n + 1)]


def plain(v):
    """The saved parts without times and labels."""
    def walk(x, key=''):
        if isinstance(x, dict):
            return {walk(k): walk(y, k) for k, y in x.items() if k not in TIMES}
        if isinstance(x, list):
            return [walk(y, key) for y in x]
        return x
    return walk({k: v['state'].get(k) for k in KEYS})


def differs(a, b, path=''):
    if type(a) is not type(b):
        return f'{path}: {json.dumps(a)[:160]} / {json.dumps(b)[:160]}'
    if isinstance(a, dict):
        for k in sorted(set(a) | set(b)):
            if a.get(k) != b.get(k):
                return differs(a.get(k), b.get(k), f'{path}.{k}')
    if isinstance(a, list):
        if len(a) != len(b):
            return f'{path}: {len(a)} / {len(b)} entries'
        for i, (x, y) in enumerate(zip(a, b)):
            if x != y:
                return differs(x, y, f'{path}[{i}]')
    return '' if a == b else f'{path}: {a!r} / {b!r}'


def special_cases(browser, problems):
    """3 and 4 above, a grand champion, and the correction typed into Registration."""
    app = KsmApp.local(browser.new_page(viewport={'width': 1280, 'height': 900}), 'D', problems=problems)
    app.answers['Create Staff password'] = ''
    page = app.page
    fails = []
    check = lambda ok, what: None if ok else fails.append(what)
    fix = lambda i, key, value: page.evaluate(CORRECT, [i, key, value])
    toast = lambda: page.locator(sel('toast')).last.inner_text() if page.locator(sel('toast')).count() else ''
    state = lambda: app.payload()['state']
    names = lambda st, div='Op': {m[k] for m in st['allMatches'][div] for k in ('white', 'red')} - {''}
    row = lambda name: [c['name'] for c in state()['competitors']].index(name)

    app.configure([{'name': 'Op', 'format': 'Round Robin', 'court': 'A', 'entrants': people(4)}, {'name': 'We', 'format': 'Round Robin', 'court': 'B', 'entrants': people(3, 'W')}])
    # Typed in Registration.
    app.nav('registration')
    field = page.locator(sel('reg-name')).nth(0)
    field.fill('Kay One')
    field.press('Tab')
    page.wait_for_timeout(200)
    check(names(state()) == {'Kay One', 'K2', 'K3', 'K4'}, f'typed: {names(state())}')
    check('Kay One' in toast() and 'K1' in toast(), f'typed: not told: {toast()!r}')
    before = json.dumps(state()['allMatches'])
    # Refused, the row stays as it was: a name another player has, an empty one. A space more is no correction.
    logged = lambda: len(state().get('nameCorrections') or [])
    count = logged()
    for value, why in (('k3', 'already has a player'), ('', 'cannot be empty')):
        fix(1, 'name', value)
        page.wait_for_timeout(200)
        check(json.dumps(state()['allMatches']) == before and state()['competitors'][1]['name'] == 'K2', f'{value!r} changed something')
        check(why in toast(), f'{value!r} is not told: {toast()!r}')
        check(page.locator(sel('reg-name')).nth(1).input_value() == 'K2', f'{value!r} stays on the screen')
    fix(1, 'name', 'K2 ')
    check(logged() == count and state()['competitors'][1]['name'] == 'K2', 'a space counts as a correction')
    fix(1, 'name', 'Kay Two ')
    check(names(state()) == {'Kay One', 'Kay Two', 'K3', 'K4'}, f'after refused names: {names(state())}')
    fix(1, 'name', 'K2')
    check(json.dumps(state()['allMatches']) == before, f'given back: {names(state())}')
    # A row typed after the draw is another person, also with a drawn player's name.
    page.evaluate("()=>KSMTest.app.addRow()")
    new = len(state()['competitors']) - 1
    fix(new, 'division', 'Op')
    fix(new, 'name', 'K3')
    fix(new, 'name', 'Newcomer')
    check(json.dumps(state()['allMatches']) == before and state()['competitors'][2]['name'] == 'K3', f'a new row changed the draw: {names(state())}')

    # Both devices correct the same player: the first saved stands on every copy, the other one is told.
    base = app.payload()
    page.evaluate(AS, [base, 'me'])
    fix(2, 'name', 'Mine')
    page.evaluate(PLAY, ['A', [[['W', 'M']]] * 2])
    local = app.payload()
    page.evaluate(AS, [base, 'other'])
    fix(2, 'name', 'Theirs')
    server = app.payload()
    page.evaluate(AS, [base, 'me'])
    for known in (base, None):
        merged, told = page.evaluate(MERGE, [local, server, known])
        st = merged['state']
        check(names(st) == {'Kay One', 'K2', 'Theirs', 'K4'} and st['competitors'][2]['name'] == 'Theirs', f'both: {names(st)} {st["competitors"][2]}')
        check(sum(m['done'] for m in st['allMatches']['Op']) == 2, 'both: a score is lost')
        check('Mine' in told and 'another device' in told, f'both: not told: {told!r}')
    page.evaluate(AS, [base, 'me'])

    # The clock of the match goes on.
    page.evaluate("()=>KSMTest.prepareCourt('A')")
    clock = "()=>{const i=KSMTest.app.ksmMatchTimerInput();return [i.matchKey,localStorage.getItem(`ksm:match-timer:${JSON.stringify([i.tournamentId,i.court,i.matchKey])}`)]}"
    key, _ = page.evaluate(clock)
    kept = {'matchKey': key, 'phase': 'regulation', 'durationMs': 180000, 'elapsedBeforeMs': 42000, 'runningSince': None, 'hasStarted': True}
    page.evaluate("s=>{const i=KSMTest.app.ksmMatchTimerInput();localStorage.setItem(`ksm:match-timer:${JSON.stringify([i.tournamentId,i.court,i.matchKey])}`,JSON.stringify(s))}", kept)
    m = page.evaluate("()=>{const A=KSMTest.app;return A.state.matches[A.state.current]}")
    fix(row(m['white']), 'name', 'Clock')
    now, stored = page.evaluate(clock)
    check(now != key and stored and json.loads(stored) == {**kept, 'matchKey': now}, f'the clock is lost: {key} {now} {stored}')

    # A grand champion that has started, between the winners: its match and the source follow.
    app.configure([{'name': 'Op', 'format': 'Round Robin', 'court': 'A', 'entrants': people(3)}, {'name': 'We', 'format': 'Round Robin', 'court': 'B', 'entrants': people(3, 'W')}])
    gc = page.evaluate("()=>KSMTest.addGrandChampion(['Op','We'],{court:'A',name:'Champions'})")
    page.evaluate("()=>KSMTest.app.generatePools({validated:true})")
    for court in 'AB':
        page.evaluate("""c=>{const n=x=>Number(x.slice(1));for(let i=0;i<9;i++){const m=KSMTest.prepareCourt(c);if(!m||String(m.division).startsWith('gc:'))break;KSMTest.play([[n(m.white)<n(m.red)?'W':'R','M']])}}""", court)
    m = state()['allMatches'][gc][0]
    check({m['white'], m['red']} == {'K1', 'W1'}, f'the grand champion is not drawn: {m["white"]} {m["red"]}')
    page.evaluate("()=>{KSMTest.prepareCourt('A');KSMTest.app.point('W','M')}")
    fix(row('K1'), 'name', 'Champ')
    page.wait_for_timeout(400)
    m = state()['allMatches'][gc][0]
    check({m['white'], m['red']} == {'Champ', 'W1'} and m['wp'] == ['M'], f'the grand champion: {m["white"]} {m["red"]} {m["wp"]}')
    app.nav('overview')
    page.wait_for_timeout(300)
    check('corrected' not in page.locator('#overview').inner_text().lower() if page.locator('#overview').count() else True, 'the grand champion asks what to do')
    page.close()
    return fails


def main():
    args = sys.argv[1:]
    first, last = (int(args[0]), int(args[1])) if len(args) > 1 else (0, 30)
    problems, wrong, count = [], [], {'one copy': 0, 'conflict': 0}
    with sync_playwright() as p:
        browser = launch_chromium(p)
        app = KsmApp.local(browser.new_page(viewport={'width': 1280, 'height': 900}), 'D', problems=problems)
        page = app.page
        page.evaluate('()=>{window.confirm=()=>true;window.alert=()=>{};window.prompt=()=>null}')
        page.evaluate(CLOCK)
        load = lambda payload, who='me': page.evaluate(AS, [payload, who])
        for seed in range(first, last):
            rng = random.Random(seed)
            fmt, n = [('Round Robin', rng.randint(3, 5)), ('Round Robin', rng.randint(6, 9)), ('Single Elimination', rng.randint(4, 9))][seed % 3]
            tag = f'seed {seed} {fmt} {n}'
            # The right name sorts where the wrong one did: players level on everything are listed by name.
            who, court = rng.randint(1, n), 'A'
            old, new = (f'K{who}', f'KD{who}'), (f'K{who}b', f'KD{who}b')
            steps = lambda k: [rng.choice(SCORES) for _ in range(rng.randint(0, k))]
            turns = lambda: [rng.choice(['undo', 'undo', 'redo']) for _ in range(rng.choice([0, 0, 1, 2, 3]))]

            def do(script, correct_at=None):
                for i, (kind, value) in enumerate(script):
                    if i == correct_at:
                        correct()
                    page.evaluate(PLAY, [court, value]) if kind == 'play' else [page.evaluate('s=>{KSMTest.app[s]()}', s) for s in value]
                if correct_at is not None and correct_at >= len(script):
                    correct()

            def correct(to=new):
                page.evaluate(CORRECT, [who - 1, 'name', to[0]])
                page.evaluate(CORRECT, [who - 1, 'dojo', to[1]])

            page.evaluate("()=>{KSMTest.app.cloudSession.tournamentId='';KSMTest.app.setDraw({generated:false,managementRevision:0})}")
            app.configure([{'name': 'Op', 'format': fmt, 'court': 'A', 'entrants': people(n)}])
            draw = app.payload()
            for key in ('courtActionHistory', 'courtRedoHistory', 'courtUndoLog'):
                draw['state'][key] = {'A': [], 'B': []}

            def right(payload):
                text = json.dumps(plain(payload))
                for a, b in zip(old, new):
                    text = re.sub(rf'(?<![A-Za-z0-9]){a}(?![0-9b])', b, text)
                return json.loads(text)

            script = [('play', steps(12)), ('turns', turns()), ('play', steps(8)), ('turns', turns()), ('play', steps(12))]
            load(draw)
            do(script)
            want = right(app.payload())
            for at in range(len(script) + 1):
                load(draw)
                do(script, at)
                got = plain(app.payload())
                count['one copy'] += 1
                if got != want:
                    wrong.append(f'{tag}: corrected before step {at}: {differs(got, want)}')
                    break

            # A conflict: the base is played part of the way.
            load(draw)
            page.evaluate('()=>KSM_DAY(1)')
            do([('play', steps(12))])
            base = app.payload()
            one, two = ([('play', steps(3)), ('turns', turns()), ('play', steps(3))] for _ in range(2))
            sides = {}
            for name, moves, fix in (('local', one, None), ('server', two, None), ('local fixed', one, rng.randint(0, 3)), ('server fixed', two, rng.randint(0, 3))):
                load(base, 'me' if name.startswith('local') else 'other')
                page.evaluate('d=>KSM_DAY(d)', 2 if name.startswith('local') else 3)
                do(moves, fix)
                sides[name] = app.payload()
            load(base)
            merged, _ = page.evaluate(MERGE, [sides['local'], sides['server'], base])
            want = right(merged)
            for local, server in (('local fixed', 'server'), ('local', 'server fixed'), ('local fixed', 'server fixed')):
                for known in (base, None):
                    if known is None:
                        load(base)
                        want_now = right(page.evaluate(MERGE, [sides['local'], sides['server'], None])[0])
                        if local != 'local':
                            want_now['competitors'] = None
                    else:
                        want_now = want
                    load(base)
                    got, told = page.evaluate(MERGE, [sides[local], sides[server], known])
                    got = plain(got)
                    if want_now['competitors'] is None:
                        got['competitors'] = None
                    count['conflict'] += 1
                    if got != want_now:
                        wrong.append(f'{tag}: {local} on {server}, base {known is not None}: {differs(got, want_now)} ({told})')
        wrong += special_cases(browser, problems) if not args else []
        browser.close()
    for line in wrong[:14]:
        print(line[:700])
    assert not wrong, f'{len(wrong)} of {count}'
    assert not problems, problems[:5]
    print(f'PASS a name corrected after the draw follows everywhere, also through a save conflict: {count}')


if __name__ == '__main__':
    main()
