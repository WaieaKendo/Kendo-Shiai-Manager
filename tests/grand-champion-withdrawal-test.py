"""A grand champion's withdrawal by Fusen-sho: no score is lost over a save conflict (#304), and no Final stays
finished with an empty side (#307).

The draw: three divisions' winners, Open against Women in the semifinal (SF1), Masters waiting in the Final (F).
#304: two real devices (the issue's steps), then the merge alone (rebaseLocalPayloadOnRecord, as in
dropped-score-rebase-test.py) for the other shapes, and for a semifinal the server contradicts.
#307: the two ways to a finished Final with an empty side, a saved copy already in that state, and the Finals that
must not be touched.
Every case runs even when an earlier one fails.

    .venv/bin/python tests/grand-champion-withdrawal-test.py [part of a case name ...]
"""
import copy
import importlib.util
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright
from ksm_app import fetch_record, put_record
from ksm_browser import launch_chromium
from ksm_server import local_worker


def _load(name, file):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).resolve().parent / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


dev = _load('dropped_score_devices', 'dropped-score-devices-test.py')
reb = _load('dropped_score_rebase', 'dropped-score-rebase-test.py')
gct = dev.gct
SOURCES = ['Open', 'Women', 'Masters']
FF = ['F', 'F']


def gc_rows(state, gc):
    return {m.get('elimNodeId'): m for m in state['allMatches'][gc]}


def brief(state, gc):
    return [(m.get('elimNodeId') or m.get('pool'), m['white'], m['red'], ''.join(m.get('wp') or []),
             ''.join(m.get('rp') or []), bool(m.get('done'))) for m in state['allMatches'][gc]]


def withdraw(app, choose, source):
    """Setup: the director withdraws `source`'s winner by Fusen-sho."""
    app.nav('setup')
    app.click('grand-champion-withdraw')
    choose('source:' + source)
    choose('fusen-sho')


def source_of(state, gc, name):
    return next(p for p in state['singleElimComps'][gc] if p['name'] == name)['winnerOf']


# ---- #304: two devices ------------------------------------------------------------------------

def two_devices(browser, base, problems, fails):
    director, tid = dev.devices(browser, base, gct.ON_A, problems, '304')
    director.page.evaluate('KSMTest.app.setDraw({generated:false})')
    gc = gct.bracket_gc(director, SOURCES)
    for name in SOURCES:
        gct.decide(director, name)
    director.save_now(); director.wait_idle()
    court = dev.tablet(browser, base, tid, 'Court B', 'B', problems)
    court.page.context.set_offline(True)
    state = court.page.evaluate('KSMTest.payload().state')
    semi = gc_rows(state, gc)['SF1']
    withdraw(court, lambda c: gct.choose(court, c), source_of(state, gc, semi['white']))
    court.open_court('B')
    final = dev.win(court, 'W')
    mine = court.page.evaluate('KSMTest.payload().state')
    assert gc_rows(mine, gc)['F']['done'] and gc_rows(mine, gc)['SF1']['done'], brief(mine, gc)
    director.page.evaluate("id=>KSMTest.updateGrandChampion(id,{awardMode:'top1'})", gc)
    director.save_now(); director.wait_idle()
    dev.reconnect(court)
    state = dev.settled(base, tid, (director, court), problems, fails)
    if brief(state, gc) != brief(mine, gc):
        fails.append(f'the Final {final} lost its score: scored {brief(mine, gc)}, server {brief(state, gc)}')
    dev.check_copies(state, (director, court), gc, fails)
    for app in (director, court):
        app.page.context.close()


# ---- #304: the merge ----------------------------------------------------------------------------

def gc_start(browser, problems, pool=False, decided=True):
    """One app with the grand champion drawn on Court B; `decided`: its three divisions are won."""
    c = reb.Case(browser, reb.gc_entries(), problems)
    c.page.evaluate('KSMTest.app.setDraw({generated:false})')
    c.gc = c.div = c.page.evaluate("([s,format])=>KSMTest.addGrandChampion(s,{court:'B',name:'Champions',format})",
                                   [SOURCES, 'Round Robin' if pool else 'Single Elimination'])
    c.page.evaluate('KSMTest.app.generatePools({validated:true})')
    if decided:
        decide_all(c)
    c.court = 'B'
    c.as_device('other', 'B')
    return c


def decide_all(c):
    for name in SOURCES:
        c.page.evaluate("d=>{KSMTest.app.chooseCourt('A');KSMTest.app.selectScorekeeperDivision(d)}", name)
        assert c.play('W', court='A')['division'] == name


def case_withdraw(c, source):
    withdraw(c.app, lambda choice: reb.choose(c, choice), source)


def unrelated(c):
    """Another device saves something that has nothing to do with the grand champion."""
    return lambda: c.page.evaluate("()=>KSMTest.app.ksmSetSetting('tHost','Elsewhere')")


def kept(c, server, base):
    """Merge: every grand champion bout stays as this device has it."""
    mine = c.state()
    state, toast = c.run(server, base)
    c.check(reb.rows(state, c.gc) == reb.rows(mine, c.gc),
            f'a result was lost: this device {brief(mine, c.gc)}, merged {brief(state, c.gc)}')
    c.quiet(toast)


def semifinal_first(browser, problems):
    """The semifinal is scored here, then the player waiting in the Final is withdrawn: its F F stays."""
    c = gc_start(browser, problems)
    base = c.app.payload()
    server = c.server(base, unrelated(c))
    assert c.play('W')['node'] == 'SF1'
    case_withdraw(c, 'Masters')
    final = gc_rows(c.state(), c.gc)['F']
    assert final['done'] and FF in (final['wp'], final['rp']), brief(c.state(), c.gc)
    kept(c, server, base)
    return c


def pool(browser, problems):
    """A pool of winners: one withdraws here (two bouts F F), and the third bout is scored."""
    c = gc_start(browser, problems, pool=True)
    base = c.app.payload()
    server = c.server(base, unrelated(c))
    case_withdraw(c, 'Masters')
    c.play('W')
    assert len(c.state()['allMatches'][c.gc]) == 3 and all(m['done'] for m in c.state()['allMatches'][c.gc]), brief(c.state(), c.gc)
    kept(c, server, base)
    return c


def places_decided_offline(browser, problems):
    """"Winner of" places: the divisions are decided, one winner withdrawn and the Final scored, all offline."""
    c = gc_start(browser, problems, decided=False)
    base = c.app.payload()
    assert not any(p['name'] for p in base['state']['singleElimComps'][c.gc]), 'the places are not waiting'
    server = c.server(base, unrelated(c))
    decide_all(c)
    case_withdraw(c, 'Open')
    assert c.play('W')['node'] == 'F'
    kept(c, server, base)
    return c


def contradiction(how):
    """The server has something else for the semifinal the withdrawal recorded: the server's stands, the Final is told."""
    def run(browser, problems):
        c = gc_start(browser, problems)
        base = c.app.payload()
        semi = gc_rows(base['state'], c.gc)['SF1']
        source = source_of(base['state'], c.gc, semi['white'])  # White is withdrawn: Red wins by F F here
        if how == 'held':
            server = c.server(base)
            reb.claim(reb.node(server['state'], c.gc, 'SF1'))
        else:
            server = c.server(base, lambda: c.play('W', finish=2 if how == 'finished' else 0))
        case_withdraw(c, source)
        final = c.play('W')
        assert final['node'] == 'F', final
        state, toast = c.run(server, base)
        c.as_server(state, server)
        c.told(toast, reb.changed_text(reb.GC, final))
        c.check(reb.own(state) == [], f'the dropped actions are still on Undo/Redo: {reb.own(state)}')
        return c
    return run


# ---- #307 -------------------------------------------------------------------------------------

def open_gc(browser, base, problems, name):
    """A director with the three divisions won; returns it, the tournament, the grand champion and (finalist, semifinalists)."""
    director, tid = dev.devices(browser, base, gct.ON_A, problems, name)
    director.page.evaluate('KSMTest.app.setDraw({generated:false})')
    gc = gct.bracket_gc(director, SOURCES)
    for source in SOURCES:
        gct.decide(director, source)
    director.save_now(); director.wait_idle()
    return director, tid, gc


def state_of(app):
    return app.page.evaluate('KSMTest.payload().state')


def director_withdraws(app, source='Masters'):
    withdraw(app, lambda c: gct.choose(app, c), source)


def to_court(app):
    app.open_court('B')
    app.switch_division('Champions')


def stable(base, tid, app, gc, problems, fails):
    """Nothing more is saved, and the bouts are not written again (their times included)."""
    app.wait_idle()
    record = fetch_record(base, tid)
    app.page.wait_for_timeout(3500)  # a delayed save (3 s) is done
    if fetch_record(base, tid)['revision'] != record['revision']:
        fails.append('the device keeps saving')
    before = state_of(app)['allMatches'][gc]
    app.save_now(); app.wait_idle()
    if state_of(app)['allMatches'][gc] != before:
        fails.append('the grand champion bouts are written again with nothing to change')
    state = fetch_record(base, tid)['payload']['state']
    dev.check_copies(state, (app,), gc, fails)
    return state


def champion_named(app, state, gc, winner, fails):
    final = gc_rows(state, gc)['F']
    side = 'wp' if final['white'] == winner else 'rp'
    if not (final['done'] and final['white'] and final['red'] and final[side] == FF
            and (final.get('completedResult') or {}).get('winner') == winner):
        fails.append(f'the Final is not decided by Fusen-sho for {winner}: {brief(state, gc)}')
    got = app.placements().get('Champions')
    if not got or got[0] != ('Grand Champion', winner):
        fails.append(f'Results does not name {winner} Grand Champion: {got}')
    if any(place == 'Runner-up' for place, _ in got or []):
        fails.append(f'Results names a Runner-up, but the other finalist withdrew: {got}')


def open_while_a_side_is_empty(app, state, gc, fails):
    final = gc_rows(state, gc)['F']
    if not (final['white'] and final['red']) and (final['done'] or final['wp'] or final['rp']):
        fails.append(f'the Final is finished with an empty side: {brief(state, gc)}')
    got = app.placements().get('Champions') or []
    if any(place == 'Grand Champion' for place, _ in got):
        fails.append(f'Results has a Grand Champion {got} with the Final not played')


def route_a(browser, base, problems, fails):
    """The waiting player withdrawn, the semifinal played, undone, and won by the other player."""
    app, tid, gc = open_gc(browser, base, problems, '307 a')
    director_withdraws(app)
    to_court(app)
    first = dev.win(app, 'W')
    champion_named(app, state_of(app), gc, first[0], fails)
    to_court(app)
    app.undo(); app.undo()
    app.wait_for(lambda: not gc_rows(state_of(app), gc)['SF1']['done'], message='the semifinal open again')
    second = dev.win(app, 'R')
    assert second == first, (first, second)
    state = stable(base, tid, app, gc, problems, fails)
    champion_named(app, state, gc, second[1], fails)
    app.page.context.close()


def route_b(browser, base, problems, fails):
    """The semifinal won, the Final opponent withdrawn, the semifinal undone and then decided again."""
    app, tid, gc = open_gc(browser, base, problems, '307 b')
    to_court(app)
    first = dev.win(app, 'W')
    director_withdraws(app)
    champion_named(app, state_of(app), gc, first[0], fails)
    to_court(app)
    app.undo(); app.undo()
    app.wait_for(lambda: not gc_rows(state_of(app), gc)['SF1']['done'], message='the semifinal open again')
    app.wait_idle()
    open_while_a_side_is_empty(app, state_of(app), gc, fails)
    to_court(app)
    second = dev.win(app, 'R')
    assert second == first, (first, second)
    state = stable(base, tid, app, gc, problems, fails)
    champion_named(app, state, gc, second[1], fails)
    app.page.context.close()


def route_c(browser, base, problems, fails):
    """The semifinal's winner withdrawn, then the semifinal undone and won by the other player: that player has a Final to play.
    (Setup offers no withdrawal once the player has started, so it comes from a director who had not seen the semifinal: in the copy.)"""
    app, gc = local_gc(browser, problems)
    waiting = {gc_rows(state_of(app), gc)['F'][s] for s in ('white', 'red')} - {''}
    to_court(app)
    first = dev.win(app, 'W')
    payload = app.page.evaluate('KSMTest.payload()')
    row = next(g for g in payload['state']['grandChampions'] if g['id'] == gc)
    row['standIns'] = {source_of(payload['state'], gc, first[0]): {'winner': first[0], 'kind': 'fusen-sho'}}
    app.page.evaluate(reb.APPLY, payload)
    app.page.evaluate("KSMTest.app.criticalAutoSave('test')")
    champion_named(app, state_of(app), gc, next(iter(waiting)), fails)
    to_court(app)
    app.undo(); app.undo()
    app.wait_for(lambda: not gc_rows(state_of(app), gc)['SF1']['done'], message='the semifinal open again')
    open_while_a_side_is_empty(app, state_of(app), gc, fails)
    to_court(app)
    assert dev.win(app, 'R') == first
    final = gc_rows(state_of(app), gc)['F']
    if final['done'] or {final['white'], final['red']} != waiting | {first[1]}:
        fails.append(f'the Final should be open for {first[1]}: {brief(state_of(app), gc)}')
    app.page.close()


def undo_and_redo(plain):
    """The Final follows every Undo and Redo of the semifinal. `plain`: without "Winner of" places (an older save)."""
    def run(browser, base, problems, fails):
        app, gc = local_gc(browser, problems)
        if plain:
            payload = app.page.evaluate('KSMTest.payload()')
            for place in payload['state']['singleElimComps'][gc]:
                place.pop('winnerOf', None)
            app.page.evaluate(reb.APPLY, payload)
        director_withdraws(app)
        to_court(app)
        for side in ('W', 'R'):
            winner = dev.win(app, side)[0 if side == 'W' else 1]
            champion_named(app, state_of(app), gc, winner, fails)
            for _ in range(2):
                to_court(app)
                app.undo()
                open_while_a_side_is_empty(app, state_of(app), gc, fails)
                if gc_rows(state_of(app), gc)['F']['done']:
                    fails.append(f'the Final is finished after the Undo: {brief(state_of(app), gc)}')
                to_court(app)
                app.redo()
                champion_named(app, state_of(app), gc, winner, fails)
            to_court(app)
            app.undo(); app.undo()
        app.page.close()
    return run


def corrected(browser, base, problems, fails):
    """The semifinal's result is corrected (#13) after the Final was settled by the withdrawal: the Final follows."""
    app, gc = local_gc(browser, problems)
    director_withdraws(app)
    to_court(app)
    white, red = dev.win(app, 'W')[:2]
    champion_named(app, state_of(app), gc, white, fails)
    got = app.page.evaluate("""([gc,w])=>{const c=KSMTest.app.KSMCommands,m=c.editableResults(gc).find(m=>m.white===w);
      return c.saveResultEdit(gc,m.id,{wp:[],rp:['K'],wt:0,rt:0},m.seen)}""", [gc, white])
    if not got['ok']:
        fails.append(f'the correction was refused: {got}')
    app.page.wait_for_timeout(300)
    champion_named(app, state_of(app), gc, red, fails)
    app.page.close()


def broken_copy(payload, gc, semifinal):
    """The state the app saved before #307 was fixed: the Final F F and finished, with the semifinal's side empty.
    `payload`: the semifinal won by White and the Final decided. `semifinal`: 'open' (undone, one point) or 'won by the
    other player'."""
    out = copy.deepcopy(payload)
    state = out['state']
    bouts = gc_rows(state, gc)
    semi, final = bouts['SF1'], bouts['F']
    side = 'white' if final['white'] == semi['white'] else 'red'
    final[side], final['wdojo' if side == 'white' else 'rdojo'] = '', ''
    if semifinal == 'open':
        semi.update(done=False, wp=['M'], rp=[])
        semi.pop('completedResult', None)
    else:
        semi.update(wp=[], rp=['M', 'K'])
        semi['completedResult'].update(winner=semi['red'], wp=[], rp=['M', 'K'])
    by_name = {p['name']: p for p in state['singleElimComps'][gc]}
    for node in state['singleElimNodes'][gc]:
        node['winner'] = by_name[semi['red']] if node['id'] == 'SF1' and semifinal != 'open' else None
    return out


def reopened_by_staff(browser, base, tid, app, gc, payload, problems, fails):
    """`payload` is the saved copy; a new staff device opens it. Returns that device and the state once it is quiet."""
    app.page.context.close()
    record = fetch_record(base, tid)
    put_record(base, tid, payload, record['revision'])
    staff = dev.tablet(browser, base, tid, 'Staff', 'B', problems)
    staff.wait_idle()
    return staff, state_of(staff)


def old_copy(semifinal, plain):
    """`plain`: a grand champion without "Winner of" places (an older save)."""
    def run(browser, base, problems, fails):
        app, tid, gc = open_gc(browser, base, problems, f'307 old {semifinal} {plain}')
        if plain:
            app.wait_idle()
            payload = app.page.evaluate('KSMTest.payload()')
            for place in payload['state']['singleElimComps'][gc]:
                place.pop('winnerOf', None)
            app.page.evaluate(reb.APPLY, payload)
            app.save_now(); app.wait_idle()
        director_withdraws(app)
        to_court(app)
        first = dev.win(app, 'W')
        app.wait_idle()
        broken = broken_copy(app.page.evaluate('KSMTest.payload()'), gc, semifinal)
        staff, state = reopened_by_staff(browser, base, tid, app, gc, broken, problems, fails)
        if semifinal == 'open':
            open_while_a_side_is_empty(staff, state, gc, fails)
            to_court(staff)
            assert dev.win(staff, 'R') == first
        state = stable(base, tid, staff, gc, problems, fails)
        champion_named(staff, state, gc, first[1], fails)
        staff.page.context.close()
    return run


# ---- #307: controls -----------------------------------------------------------------------------

def local_gc(browser, problems):
    """One app without a server, the three divisions won."""
    app = gct.local_app(browser, gct.ON_A, problems)
    gc = gct.bracket_gc(app, SOURCES)
    for source in SOURCES:
        gct.decide(app, source)
    return app, gc


def ordinary_withdrawal(browser, base, problems, fails):
    app, gc = local_gc(browser, problems)
    director_withdraws(app)
    to_court(app)
    first = dev.win(app, 'W')
    champion_named(app, state_of(app), gc, first[0], fails)
    app.page.close()


def synced_with_a_side_empty(app, gc, change=None):
    """The app loads its copy with the Final's SF1 side empty (after `change` to it) and syncs the grand champion."""
    payload = app.page.evaluate('KSMTest.payload()')
    bouts = gc_rows(payload['state'], gc)
    side = 'white' if bouts['F']['white'] == bouts['SF1']['white'] else 'red'
    if change:
        change(payload['state'], bouts['F']['red' if side == 'white' else 'white'])
    bouts['F'][side] = bouts['F']['wdojo' if side == 'white' else 'rdojo'] = ''
    app.page.evaluate(reb.APPLY, payload)
    app.page.evaluate("KSMTest.app.criticalAutoSave('test')")
    return gc_rows(state_of(app), gc)['F']


def real_points(browser, base, problems, fails):
    """A Final scored with points, in a copy that says the waiting player withdrew and has a side empty: it stays.
    (Setup offers no withdrawal once the Final is played, so the copy is made by hand.)"""
    app, gc = local_gc(browser, problems)
    to_court(app)
    dev.win(app, 'W')
    dev.win(app, 'W')
    scored = gc_rows(state_of(app), gc)['F']

    def withdrawn(state, waiting):
        row = next(g for g in state['grandChampions'] if g['id'] == gc)
        row['standIns'] = {'Masters': {'winner': waiting, 'kind': 'fusen-sho'}}

    final = synced_with_a_side_empty(app, gc, withdrawn)
    if (final['wp'], final['rp'], final['done']) != (scored['wp'], scored['rp'], True):
        fails.append(f'a Final with real points was touched: {final}')
    app.page.close()


def hand_fusen(browser, base, problems, fails):
    """F F recorded by hand on the court, nobody withdrawn: it stays, also with its side empty in a saved copy."""
    app, gc = local_gc(browser, problems)
    to_court(app)
    dev.win(app, 'W')
    app.fusen_sho('W'); app.next_match(settle=True)
    final = gc_rows(state_of(app), gc)['F']
    assert final['done'] and FF in (final['wp'], final['rp']), brief(state_of(app), gc)
    got = synced_with_a_side_empty(app, gc)
    if (got['wp'], got['rp'], got['done']) != (final['wp'], final['rp'], True):
        fails.append(f'the hand-recorded F F was touched: {got}')
    app.page.close()


# Cases with a server or a whole screen flow, then the merge alone.
DEVICE_CASES = {
    '304, two devices, Fusen-sho and Final offline': two_devices,
    '307 a, waiting player withdrawn, semifinal won again': route_a,
    '307 b, Final opponent withdrawn, semifinal undone': route_b,
    '307 c, semifinal winner withdrawn, semifinal undone': route_c,
    '307 old copy, semifinal open': old_copy('open', False),
    '307 old copy, semifinal won by the other, no "Winner of" places': old_copy('other', True),
    '307 Undo and Redo of the semifinal': undo_and_redo(False),
    '13 semifinal corrected': corrected,
    '307 Undo and Redo, no "Winner of" places': undo_and_redo(True),
    'control: ordinary withdrawal': ordinary_withdrawal,
    'control: a Final with real points': real_points,
    'control: F F recorded by hand': hand_fusen,
}
MERGE_CASES = {
    '304 merge, semifinal scored first': semifinal_first,
    '304 merge, pool of winners': pool,
    '304 merge, "Winner of" places decided offline': places_decided_offline,
    'control: 304 merge, semifinal started there': contradiction('started'),
    'control: 304 merge, semifinal finished there': contradiction('finished'),
    'control: 304 merge, semifinal held there': contradiction('held'),
}


def main():
    wanted = sys.argv[1:]
    want = lambda name: not wanted or any(w in name for w in wanted)
    failed = []

    def report(name, fails):
        print(f"{'FAIL' if fails else 'ok  '} {name}", flush=True)
        for f in fails:
            print(f'       {f}', flush=True)
        if fails:
            failed.append(name)

    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)
        for name, case in DEVICE_CASES.items():
            if not want(name):
                continue
            problems, fails = [], []
            try:
                case(browser, base, problems, fails)
            except Exception as e:  # reported with the others
                fails.append(f'ERROR {type(e).__name__}: {e}')
            report(name, fails + problems)
            for context in browser.contexts:
                context.close()
        for name, case in MERGE_CASES.items():
            if not want(name):
                continue
            problems, fails, c = [], [], None
            try:
                c = case(browser, problems)
                fails = c.fails
            except Exception as e:
                fails = [f'ERROR {type(e).__name__}: {e}']
            report(name, fails + problems)
            if c:
                c.page.close()
        browser.close()
    assert not failed, f'{len(failed)} cases failed: {failed}'
    print('PASS grand champion withdrawal: no score lost over a save conflict, no Final finished with an empty side (#304, #307)')


if __name__ == '__main__':
    main()
