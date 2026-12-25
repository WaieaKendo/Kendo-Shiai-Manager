"""#119: an optional third court ("Center Court"): off it changes nothing; on, it is a court like A and B.

One device: Setup, menus, moving to a chosen court and back, scoring, names, and switching it off while it is used.
Several devices: three tablets score at once (one offline), and two devices move the same match to different courts.
"""
import importlib.util
from pathlib import Path

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, fetch_record
from ksm_browser import launch_chromium
from ksm_move import key_of, run
from ksm_server import local_worker

_spec = importlib.util.spec_from_file_location('grand_champion', Path(__file__).resolve().parent / 'grand-champion-test.py')
gc = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gc)

DIVISIONS = [gc.division('Open', 'A', 'Aki', 'Ben', 'Cy', 'Di'), gc.division('Women', 'B', 'Cora', 'Dee'), gc.division('Masters', 'A', 'Eli', 'Fay')]


def switch(app, on=True, name=None):
    app.nav('setup')
    app.page.locator('#centerCourt').select_option('Enabled' if on else 'Disabled')
    if name:
        app.page.locator('#court3Name').fill(name); app.page.locator('#court3Name').blur()


def saved(app):
    return app.page.evaluate('KSMTest.payload().state')


def options(app, selector):
    """The texts a user can pick (a hidden option is not offered)."""
    return app.page.evaluate('s=>[...document.querySelector(s).options].filter(o=>!o.hidden).map(o=>o.textContent.trim())', selector)


def menu(app):
    return app.page.evaluate("[...document.querySelectorAll('#courtsMenu [data-testid],#tvMenu [data-testid]')].map(e=>e.textContent)")


def titles(app):
    return app.page.evaluate("[...document.querySelectorAll('.director-court-grid h2')].map(e=>e.textContent)")


def card(app, court):
    return app.page.locator('.director-court-grid > *').nth('ABC'.index(court))


def move(app, court, to, choice='Next match'):
    """Overview: the card's panel, the court picked, then what is moved."""
    app.nav('overview')
    box = card(app, court)
    box.locator('.director-move-open').click()
    assert box.locator('.director-move-choice').count() == 0, 'nothing to move is offered before a court is picked'
    box.get_by_test_id(f'overview-move-to-{to.lower()}').click()
    box.locator('.director-move-choice', has_text=choice).click()


def courts_of(state, div):
    return {m['elimNodeId']: m['court'] for m in state['allMatches'][div]}


def off_case(browser):
    problems = []
    app = gc.local_app(browser, DIVISIONS, problems)
    app.page.evaluate('KSMTest.app.generatePools({validated:true})')
    app.nav('setup')
    assert options(app, '[data-testid=setup-division-court]') == ['Court A', 'Court B', 'Split Between Courts']
    assert options(app, '#teamCourt') == ['A', 'B', 'Both']
    assert options(app, '#customDivCourt') == ['Court A', 'Court B', 'Split Between Courts']
    assert not [x for x in menu(app) if 'Center' in x or 'Court C' in x], menu(app)
    app.nav('overview')
    assert titles(app) == ['Court A', 'Court B']
    state = saved(app)
    for key in ('courtState', 'courtActiveDivision', 'courtActionHistory'):
        assert list(state[key]) == ['A', 'B'], (key, state[key])
    app.close(); assert not problems, problems
    print('PASS off, nothing is offered or saved for a third court')


def one_device_case(browser):
    problems = []
    app = gc.local_app(browser, DIVISIONS, problems)
    page = app.page
    page.evaluate('KSMTest.app.generatePools({validated:true})')
    switch(app)
    assert options(app, '[data-testid=setup-division-court]') == ['Court A', 'Court B', 'Center Court', 'Split Between Courts'], 'its default name'
    switch(app, name='Main Hall')
    assert options(app, '[data-testid=setup-division-court]') == ['Court A', 'Court B', 'Main Hall', 'Split Between Courts']
    assert options(app, '#teamCourt') == ['A', 'B', 'Main Hall', 'Both']
    assert options(app, '#customDivCourt') == ['Court A', 'Court B', 'Main Hall', 'Split Between Courts']
    assert {'Main Hall', 'Main Hall TV', 'Copy Main Hall overlay link'} <= set(menu(app)), menu(app)
    app.setup_team_event()
    switch(app, on=False)
    assert options(app, '[data-testid=team-division-court]') == ['A', 'B', 'Both']
    switch(app)
    assert options(app, '[data-testid=team-division-court]') == ['A', 'B', 'Main Hall', 'Both'], 'a team list follows the switch at once'
    move(app, 'A', 'C')
    app.wait_for(lambda: courts_of(saved(app), 'Open') == {'SF1': 'A', 'SF2': 'C', 'F': 'A'}, message='SF2 on the third court')
    assert titles(app) == ['Court A', 'Court B', 'Main Hall']
    # Still used: it cannot be switched off under the match.
    switch(app, on=False)
    app.wait_for(lambda: page.locator('#centerCourt').input_value() == 'Enabled', message='the third court stays on while a match is on it')
    # "Move back" goes to the court the match was drawn on, though two other courts exist.
    app.nav('overview')
    card(app, 'C').locator('.director-move-open').click()
    card(app, 'C').get_by_role('button', name='Move back').click()
    app.wait_for(lambda: courts_of(saved(app), 'Open')['SF2'] == 'A', message='back on Court A')
    # Played there, with its name, Undo and Redo of its own.
    move(app, 'A', 'C')
    page.evaluate("KSMTest.app.chooseCourt('C')")
    assert page.locator('#courtTitle').inner_text() == 'Main Hall'
    app.score_point('W', 'M')
    state = saved(app)
    assert len(state['courtActionHistory']['C']) and not state['courtActionHistory']['A'], state['courtActionHistory']
    match = [m for m in state['allMatches']['Open'] if m['elimNodeId'] == 'SF2'][0]
    assert match['wp'] == ['M'], match
    app.undo()
    app.wait_for(lambda: [m for m in saved(app)['allMatches']['Open'] if m['elimNodeId'] == 'SF2'][0]['wp'] == [], message='Undo on the third court')
    # A whole division on it.
    app.nav('setup')
    row = page.locator('[data-testid=setup-division-row]').filter(has=page.locator('[aria-label="Enabled — Women"]'))
    row.locator('[data-testid=setup-division-court]').select_option('C')
    app.wait_for(lambda: courts_of(saved(app), 'Women') == {'F': 'C'}, message='Women on the third court')
    app.close(); assert not problems, problems
    print('PASS one device: menus, choices, moves there and back, scoring, undo, and not switched off while used')


def grand_champion_case(browser):
    """A grand champion on the third court is drawn there, and is still there after the file is loaded again."""
    problems = []
    app = gc.local_app(browser, DIVISIONS, problems)
    switch(app)
    app.page.evaluate('KSMTest.app.generatePools({validated:true})')
    row = gc.bracket_gc(app, ['Open', 'Women'], court='C')
    app.nav('setup')
    assert options(app, '[data-testid=grand-champion-court]') == ['Court A', 'Court B', 'Center Court'], options(app, '[data-testid=grand-champion-court]')
    before = saved(app)
    assert [g['court'] for g in before['grandChampions']] == ['C'], before['grandChampions']
    app.page.evaluate('()=>KSMTest.app.applyTournamentPayload(JSON.parse(JSON.stringify(KSMTest.payload())),false)')
    after = saved(app)
    assert [g['court'] for g in after['grandChampions']] == ['C'], after['grandChampions']
    assert app.page.evaluate('KSMTest.payload().setup')['centerCourt'] == 'Enabled'
    switch(app, on=False)
    app.wait_for(lambda: app.page.locator('#centerCourt').input_value() == 'Enabled', message='it stays on while the grand champion uses it')
    app.close(); assert not problems, problems
    print('PASS a grand champion on the third court keeps it through a load')


def no_show_case(browser):
    """A No Show in another pool leaves the third court on the match it has open (#302, for this court too)."""
    problems = []
    app = gc.local_app(browser, [{**gc.division('Big', 'A', *[f'P{i}' for i in range(1, 9)]), 'format': 'Round Robin'}], problems)
    page = app.page
    switch(app)
    page.evaluate('KSMTest.app.generatePools({validated:true})')
    # The third match, then the second: the court opens on the third and stays there, with an earlier one ready too.
    pool = [m for m in saved(app)['allMatches']['Big'] if m['pool'] == 'A']
    for m in (pool[2], pool[1]):
        assert run(app, 'moveMatches', 'Big', [key_of(app, m)], 'C')['ok']
        page.evaluate("KSMTest.app.chooseCourt('C')")
    open_match = "()=>{const s=KSMTest.payload().state,c=s.courtState.C,m=s.allMatches[c.division][c.index];return {names:[m.white,m.red],pool:m.pool,index:c.index}}"
    before = page.evaluate(open_match)
    assert before['names'] == [pool[2]['white'], pool[2]['red']], before
    other = page.evaluate("p=>KSMTest.payload().state.pools.Big.find(x=>x.label!==p).players[0].name", before['pool'])
    assert page.evaluate("n=>KSMTest.app.applyIndividualNoShow('Big',n)", other)
    after = page.evaluate(open_match)
    assert after['names'] == before['names'], (before, after)
    app.close(); assert not problems, problems
    print('PASS a No Show in another pool leaves the third court on its open match')


def cloud(browser, base, name, problems, tablets='BC'):
    a = KsmApp.open_device(browser, base, 'A', problems, tournament_name=name)
    tid = a.create_tournament(); a.wait_idle()
    a.page.evaluate('entries=>KSMTest.configure(entries)', DIVISIONS)
    a.page.evaluate('KSMTest.app.generatePools({validated:true})')
    switch(a, name='Main Hall')
    a.nav('setup')
    row = a.page.locator('[data-testid=setup-division-row]').filter(has=a.page.locator('[aria-label="Enabled — Masters"]'))
    row.locator('[data-testid=setup-division-court]').select_option('C')
    a.save_now(); a.wait_idle()
    others = []
    for t in tablets:
        d = KsmApp.open_device(browser, base, t, problems, f'?tournament={tid}')
        d.staff_login(); d.wait_idle(); others.append(d)
    return a, others, tid


def settle(base, tid, *apps):
    for app in apps:
        app.wait_idle()
    apps[0].page.wait_for_timeout(4000)  # an edit's own delayed save (3 s) is done
    record = fetch_record(base, tid)
    apps[0].page.wait_for_timeout(4000)
    assert fetch_record(base, tid)['revision'] == record['revision'], 'the devices keep saving'
    for app in apps:
        app.wait_revision(record['revision']); app.wait_idle()
    return record['payload']['state']


def three_tablets_case(browser, base):
    problems = []
    a, (b, c), tid = cloud(browser, base, 'Three courts', problems)
    c.click('nav-courts'); c.click('nav-court-c')
    b.nav('setup')
    b.wait_for(lambda: options(b, '[data-testid=setup-division-court]')[2] == 'Main Hall', message='its choice on Court B too')
    overlay = c.page.context.new_page(); overlay.goto(f'{base}/t/{tid}/overlay/c')
    overlay.wait_for_function("document.querySelector('[data-testid=overlay-court]')?.textContent === 'Main Hall'", timeout=15000)
    overlay.close()
    c.wait_for(lambda: c.page.locator('#courtTitle').inner_text() == 'Main Hall', message='the name reaches the other devices')
    a.open_court('A'); b.open_court('B')
    c.page.context.set_offline(True)
    c.score_point('W', 'M'); c.next_match(settle=False)
    a.score_point('W', 'K'); a.next_match(settle=False)
    b.score_point('R', 'D'); b.next_match(settle=False)
    a.save_now(); a.wait_idle(); b.save_now(); b.wait_idle()
    c.page.context.set_offline(False); c.save_now()
    state = settle(base, tid, a, b, c)
    done = {d: [(m['court'], m['wp'], m['rp']) for m in state['allMatches'][d] if m['done']] for d in ('Open', 'Women', 'Masters')}
    assert done == {'Open': [('A', ['K'], [])], 'Women': [('B', [], ['D'])], 'Masters': [('C', ['M'], [])]}, done
    assert all(state['courtActionHistory'][x] for x in 'ABC'), {k: len(v) for k, v in state['courtActionHistory'].items()}
    for d in (a, b, c):
        d.close()
    assert not problems, problems
    print('PASS three tablets score at once, one offline: every result, court and history is kept')


def move_conflict_case(browser, base):
    problems = []
    a, (b,), tid = cloud(browser, base, 'Move conflict', problems, tablets='B')
    b.page.context.set_offline(True)
    move(a, 'A', 'C'); a.save_now(); a.wait_idle()
    move(b, 'A', 'B')
    b.page.context.set_offline(False); b.save_now()
    state = settle(base, tid, a, b)
    at = courts_of(state, 'Open')['SF2']
    assert at in 'BC' and state['matchCourts']['Open'] == {'elim:SF2': at}, (at, state['matchCourts'])
    for d in (a, b):
        assert courts_of(saved(d), 'Open')['SF2'] == at, 'both devices agree on one court'
    a.close(); b.close()
    assert not problems, problems
    print('PASS a match moved to two courts at once ends on one, the same on every device')


def switched_off_meanwhile_case(browser, base):
    """One device switches the court off while another, offline, moves a match to it: whoever saves last, it stays on."""
    for late in ('move', 'off'):
        problems = []
        a, (b,), tid = cloud(browser, base, f'Off meanwhile {late}', problems, tablets='B')
        a.nav('setup')
        a.page.locator('[data-testid=setup-division-row]').filter(has=a.page.locator('[aria-label="Enabled — Masters"]')).locator('[data-testid=setup-division-court]').select_option('A')
        a.save_now(); a.wait_idle(); settle(base, tid, a, b)
        first, second = (a, b) if late == 'move' else (b, a)
        second.page.context.set_offline(True)
        switch(a, on=False); move(b, 'A', 'C')
        assert a.page.evaluate('KSMTest.payload().setup')['centerCourt'] == 'Disabled', 'nothing on it here: it can be switched off'
        first.save_now(); first.wait_idle()
        second.page.context.set_offline(False); second.save_now()
        state = settle(base, tid, a, b)
        assert 'C' in courts_of(state, 'Open').values(), (late, courts_of(state, 'Open'))
        assert fetch_record(base, tid)['payload']['setup']['centerCourt'] == 'Enabled', late
        for d in (a, b):
            d.nav('overview'); d.wait_for(lambda: titles(d) == ['Court A', 'Court B', 'Main Hall'], message=f'{late}: its card is shown')
            d.close()
        assert not problems, problems
    print('PASS switched off on one device while another moves a match to it: it stays on')


if __name__ == '__main__':
    with sync_playwright() as p, local_worker() as base:
        browser = launch_chromium(p)
        off_case(browser)
        one_device_case(browser)
        grand_champion_case(browser)
        no_show_case(browser)
        three_tablets_case(browser, base)
        move_conflict_case(browser, base)
        switched_off_meanwhile_case(browser, base)
        browser.close()
