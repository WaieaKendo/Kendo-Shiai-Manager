"""Undo of a finished match never takes its winner out of a later match that has started on the other court (#337).

Court A plays a division up to its last match before the Final, the Final is moved to Court B. Then:
  - Court B has scored a point: Undo on Court A is refused and says why, nothing changes, the entry stays;
  - Court B takes the point back: the same Undo works;
  - the Final has not started: Undo works as before.
Single elimination, a championship after a pool, a team bracket, and a pool's tiebreak, which that Undo would take out.

    .venv/bin/python tests/undo-started-later-test.py
"""
import importlib.util
import json
import os

from playwright.sync_api import sync_playwright
from ksm_browser import launch_chromium

_spec = importlib.util.spec_from_file_location('dropped', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'dropped-score-rebase-test.py'))
d = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(d)

MOVE = "([div,keys])=>KSMTest.app.KSMCommands.moveMatches(div,keys,'B')"
ENTRIES = {
    'bracket': (d.bracket(4)[:1], d.DIV, 2),
    'team bracket': ([{'team': True, 'format': '3-Person Team', 'tournament': 'Single Elimination', 'teams': 4, 'court': 'A'}], d.TEAM, 6),
    'championship after pools': ([{'name': d.DIV, 'format': 'Round Robin', 'court': 'A', 'entrants': d.people(6)}], d.DIV, None),
    'pool tiebreak': ([{'name': d.DIV, 'format': 'Round Robin', 'court': 'A', 'entrants': d.people(3)}], d.DIV, None),
}
# Every pool match won by the player the circle P1 > P2 > P3 > P1 names, so the last one makes the tiebreak.
CIRCLE = "()=>{const m=KSMTest.prepareCourt('A');const n=x=>Number(x.slice(1));KSMTest.play([[n(m.red)===n(m.white)%3+1?'W':'R','M']])}"

# matchCourtKey() (app/engine/match-courts.ts) of a pool match and a pool tiebreak.
KEY = """([div,i])=>{const KEY=m=>m.tiebreak?`tiebreak:${m.pool}:${m.tiebreakSeries||1}:`+JSON.stringify([`${m.white}|${m.wdojo}`,`${m.red}|${m.rdojo}`].sort())
  :`pool:${m.pool}:${[String(m.whitePoolSlot),String(m.redPoolSlot)].sort().join('-')}`;"""


MERGE = """async([local,server,base])=>{const A=KSMTest.app;A.showKsmToast('-');const n=KSMTest.toasts().length,c=x=>JSON.parse(JSON.stringify(x));
  A.cloudSession.tournamentId='T';let out;try{out=A.rebaseLocalPayloadOnRecord(c(local),{payload:c(server),revision:2},1,c(base))}finally{A.cloudSession.tournamentId=''}
  return new Promise(r=>setTimeout(()=>r([out,KSMTest.toasts().slice(n).join(' | ')])))}"""
AS = "([p,id])=>{const A=KSMTest.app;A.cloudSession.clientId=id;A.applyTournamentPayload(JSON.parse(JSON.stringify(p)),false,{source:'test'})}"


def case(browser, name, problems):
    entries, div, count = ENTRIES[name]
    c = d.Case(browser, entries, problems)
    c.div = div
    c.as_device('me')
    page = c.page
    if name == 'pool tiebreak':
        for _ in range(3):
            page.evaluate(CIRCLE)
        final = next(m for m in c.state()['allMatches'][div] if m.get('tiebreak'))
    elif count is None:
        d.play_pools(c)
        final = next(m for m in c.state()['allMatches'][div] if m.get('champNodeId') and m['white'] and m['red'])
    else:
        for _ in range(count):
            c.play('W', finish=1)
        final = [m for m in c.state()['allMatches'][div] if 'F' in (m.get('elimNodeId'), m.get('teamNodeId'))][0]
    node = final.get('champNodeId') or final.get('elimNodeId') or final.get('teamNodeId')
    keys = [f"{'champ' if final.get('champNodeId') else 'elim' if final.get('elimNodeId') else 'team'}:{node}"]
    if name == 'pool tiebreak':
        sides = sorted([f"{final['white']}|{final['wdojo']}", f"{final['red']}|{final['rdojo']}"])  # matchCourtKey()
        keys = [f"tiebreak:{final['pool']}:{final.get('tiebreakSeries') or 1}:{json.dumps(sides, separators=(',', ':'))}"]
    moved = page.evaluate(MOVE, [div, keys])
    assert moved == {'ok': True}, (keys, moved)
    later = lambda: final if not node else [m for m in c.state()['allMatches'][div] if node in (m.get('champNodeId'), m.get('elimNodeId'), m.get('teamNodeId'))][0]
    before = d.rows(c.state(), div)
    undo = lambda court: page.evaluate("court=>{KSMTest.prepareCourt(court);return KSMTest.app.undo()}", court)

    c.play('W', finish=0, court='B')
    scored = d.rows(c.state(), div)
    c.check(undo('A') is False, 'Undo is not refused')
    c.check(d.rows(c.state(), div) == scored, 'the refused Undo changed a match')
    m = later()
    names = (m['teamWhite'], m['teamRed']) if m.get('teamNodeId') else (m['white'], m['red'])
    c.check(f'Undo stops here: {names[0]} vs {names[1]}' in c.app.toast() and 'has started' in c.app.toast(), f'not told why: {c.app.toast()!r}')
    c.check(len(c.state()['courtActionHistory']['A']) > 0 and not c.state()['courtRedoHistory'].get('A'), 'the entry left the Undo list')

    assert undo('B') is True
    c.check(d.rows(c.state(), div) == before, 'the point on Court B is not taken back')
    c.check(undo('A') is True, 'Undo is still refused though the Final is empty again')
    c.check(sum(r['done'] for r in d.rows(c.state(), div)) == sum(r['done'] for r in before) - 1, 'the match is not open again')
    return c


def split_pool(browser, problems):
    """The pool's first match on Court A, the others and their tiebreak on Court B: Undo on Court A stops too (#340)."""
    c = d.Case(browser, ENTRIES['pool tiebreak'][0], problems)
    c.div = d.DIV
    c.as_device('me')
    page = c.page
    first, *rest = c.state()['allMatches'][d.DIV]
    circle = lambda court: page.evaluate(CIRCLE.replace("'A'", f"'{court}'"))
    circle('A')
    keys = page.evaluate(KEY + "return KSMTest.app.state.allMatches[div].filter(m=>!m.done).map(m=>KEY(m))}", [d.DIV])
    assert page.evaluate(MOVE, [d.DIV, keys]) == {'ok': True}, keys
    for _ in rest:
        circle('B')
    tie = next(m for m in c.state()['allMatches'][d.DIV] if m.get('tiebreak'))
    tie_key = page.evaluate(KEY + "return KEY(KSMTest.app.state.allMatches[div][i])}", [d.DIV, c.state()['allMatches'][d.DIV].index(tie)])
    page.evaluate(MOVE, [d.DIV, [tie_key]])
    c.play('W', finish=0, court='B')
    scored = d.rows(c.state(), d.DIV)
    c.check(sum(1 for m in c.state()['allMatches'][d.DIV] if m.get('tiebreak') and (m['wp'] or m['rp'])) == 1, 'no tiebreak has started: nothing is checked')
    c.check(page.evaluate("()=>{KSMTest.prepareCourt('A');return KSMTest.app.undo()}") is False, 'Undo is not refused')
    c.check(d.rows(c.state(), d.DIV) == scored, 'the refused Undo changed a match')
    c.check('Undo stops here' in c.app.toast(), f'not told why: {c.app.toast()!r}')
    # The point taken back there first, then the match here: both stay undone after a save conflict, as this device knew the tiebreak.
    base = c.app.payload()
    c.check(page.evaluate("()=>{KSMTest.prepareCourt('B');return KSMTest.app.undo()}") is True, 'the tiebreak point is not taken back')
    c.check(page.evaluate("()=>{KSMTest.prepareCourt('A');return KSMTest.app.undo()}") is True, 'Undo is still refused')
    local = c.app.payload()
    for known in (base, None):
        merged, told = page.evaluate(MERGE, [local, base, known])
        after = merged['state']['allMatches'][d.DIV]
        c.check(not next(m for m in after if [m['white'], m['red']] == [first['white'], first['red']])['done'], f'the Undo is reversed (base {known is not None}): {told}')
        c.check(not any(m.get('tiebreak') for m in after), f'a tiebreak of an open pool is left (base {known is not None})')
    return c


def two_courts(browser, problems):
    """The pool's last two matches finished on two devices at once: the merge makes the tiebreak neither could make."""
    c = d.Case(browser, ENTRIES['pool tiebreak'][0], problems)
    c.div = d.DIV
    c.as_device('me')
    page = c.page
    page.evaluate(CIRCLE)
    base = c.app.payload()
    last = base['state']['allMatches'][d.DIV][2]
    keys = [page.evaluate(KEY + "return KEY(KSMTest.app.state.allMatches[div][i])}", [d.DIV, 2])]
    assert page.evaluate(MOVE, [d.DIV, keys]) == {'ok': True}, keys
    base = c.app.payload()
    page.evaluate(AS, [base, 'other'])
    page.evaluate(CIRCLE.replace("'A'", "'B'"))
    server = c.app.payload()
    page.evaluate(AS, [base, 'me'])
    page.evaluate(CIRCLE)
    merged, told = page.evaluate(MERGE, [c.app.payload(), server, base])
    after = merged['state']['allMatches'][d.DIV]
    c.check(sum(1 for m in after if m['done']) == 3, f'a result is lost: {told}')
    c.check(sum(1 for m in after if m.get('tiebreak')) > 0, f'no tiebreak for {last["pool"]}')
    return c


def main():
    failed = []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        for name in [*ENTRIES, 'split pool', 'two courts']:
            problems = []
            try:
                c = {'split pool': split_pool, 'two courts': two_courts}[name](browser, problems) if name not in ENTRIES else case(browser, name, problems)
                fails = c.fails + problems
                c.page.close()
            except Exception as e:
                fails = [f'ERROR {type(e).__name__}: {e}']
            print(f"{'FAIL' if fails else 'ok  '} {name}")
            for f in fails:
                print(f'       {f}')
            failed += [name] if fails else []
        browser.close()
    assert not failed, f'{len(failed)} cases failed: {failed}'
    print('PASS Undo stops at a result whose winner is in a started match (#337, #340)')


if __name__ == '__main__':
    main()
