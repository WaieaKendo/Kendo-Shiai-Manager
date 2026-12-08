"""Scenario (not a test: prints what happens, never fails on behaviour): the 11/21 undo burst.

On 11/21 a scorekeeper's Court A device logged nine Undos about 150 ms apart (23:51), after Grand
Champion had been drawn from finished divisions and its first match scored. The court's Undo list spans
every division, so the burst reopened source divisions (the 4 Dan+ Final, semifinal and quarterfinal)
one after another while Grand Champion kept its entrants. (Reconstructed from the record's Undo log:
docs/TESTING.md, "Replay of a real tournament".)

This plays the same shape on a small tournament, offline in one device, and prints after each Undo:
which source divisions are open again, what Grand Champion holds, the toast and the director's question.
It exists for #215 / #184: decide what Undo should do here, then turn the printed expectations into asserts.

    .venv/bin/python tests/scenarios/undo-burst-grand-champion.py [number of undos, default 6] [--started]

Without --started the burst comes while Grand Champion is drawn but no bout is scored (the 11/21 case); with it, after
the first Grand Champion bout (the other case the app handles: the director is asked in Setup).
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, sel
from ksm_browser import launch_chromium


def entrants(*names):
    return [{'name': n, 'dojo': n + ' Dojo', 'seed': '', 'status': 'Checked'} for n in names]


DIVISIONS = [
    {'name': 'Open', 'format': 'Single Elimination', 'court': 'A', 'entrants': entrants('Aki', 'Ben')},
    {'name': 'Women', 'format': 'Single Elimination', 'court': 'B', 'entrants': entrants('Cora', 'Dee')},
    {'name': 'Masters', 'format': 'Single Elimination', 'court': 'A', 'entrants': entrants('Eli', 'Fay')},
]


def play(page, court, points):
    division = page.evaluate("([court,points])=>{const m=KSMTest.prepareCourt(court);if(!m)return null;const d=m.division;KSMTest.play(points);return d;}", [court, points])
    assert division, f'nothing to play on Court {court}'
    return division


def snapshot(page, gc):
    return page.evaluate("""(gc) => {
      const all = KSMTest.app.state.allMatches, row = id => (all[id] || []).map(m => m.done ? 'done' : (m.wp.length + m.rp.length ? 'scored' : 'open'));
      const g = (all[gc] || []);
      return {sources: Object.fromEntries(['Open', 'Women', 'Masters'].map(d => [d, row(d).join(',')])),
              grandChampion: g.map(m => `${m.white || '?'} v ${m.red || '?'}: ${m.done ? 'done' : m.wp.length + m.rp.length ? 'scored' : 'open'}`),
              question: !!KSMTest.grandChampionQuestion()};
    }""", gc)


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    count = int(args[0]) if args else 6
    started = '--started' in sys.argv
    problems = []
    with sync_playwright() as p:
        browser = launch_chromium(p)
        page = browser.new_page(viewport={'width': 1280, 'height': 900})
        app = KsmApp.local(page, problems=problems, query='?court=A')
        app.expect_dialog('Create Staff password')
        app.configure(DIVISIONS)
        page.evaluate('KSMTest.app.setDraw({generated:false});KSMTest.app.renderAll()')
        app.nav('setup')
        page.select_option(sel('grand-champion-enabled'), 'Enabled')
        page.wait_for_selector(sel('grand-champion-row'))
        for division in ('Open', 'Women', 'Masters'):
            page.select_option(sel('grand-champion-source-add'), division)
        page.wait_for_function("KSMTest.grandChampions()[0]?.sources.length===3")
        page.select_option(sel('grand-champion-court'), 'A')
        gc = page.evaluate('KSMTest.grandChampions()[0].id')
        page.evaluate('KSMTest.app.generatePools({validated:true})')
        for court in 'ABA':  # Open (A), Women (B), Masters (A): each source decided
            play(page, court, [['W', 'M']])
        page.wait_for_function('id => (KSMTest.app.state.allMatches[id] || []).length > 0', arg=gc)
        print('1. Grand Champion drawn from the three winners:', snapshot(page, gc)['grandChampion'])

        app.open_court('A')
        if started:
            app.switch_division(app.division_options()[-1])  # Grand Champion, last in the court's list
            app.score_point('W', 'M')
            page.wait_for_function('id => KSMTest.app.state.allMatches[id].some(m => m.wp.length)', arg=gc)
            print('2. First Grand Champion bout scored on Court A (the draw has started):', snapshot(page, gc))
        else:
            print('2. Grand Champion drawn, not started (as at 23:51:05 on 11/21: its first bout was scored 50 s after the burst)')
        print(f'3. {count} Undos on Court A back to back, no pause to look (the Undo list covers every division):')
        presses = 0
        for _ in range(count):
            if app.page.is_disabled(sel('undo')):
                break
            app.undo()
            presses += 1
        app.page.wait_for_timeout(1500)  # let the saves, the redraw and the Grand Champion fill-in settle
        state = snapshot(page, gc)
        print(f'   pressed Undo {presses} times')
        print(f'   source divisions now: {state["sources"]}')
        print(f'   Grand Champion now:   {state["grandChampion"]}')
        print(f'   director question open: {state["question"]}; toasts: {page.evaluate("KSMTest.toasts()")}')
        print('4. Page errors:', problems or 'none')
        browser.close()


if __name__ == '__main__':
    main()
