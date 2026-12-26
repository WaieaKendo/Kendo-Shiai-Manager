"""A recorded tournament day is played again without the idle time (#184, part 2).

A made-up day is played first on three devices (Court A, Court B and a director) while the app's recorder runs: points,
hansoku, fusen, Undo and Redo, a lineup, a corrected name, a player added and the division drawn again, a new draw of everything undone, a
match moved to the other court, an award, a court offline for a while, a page load. The devices' files are merged into one day and played again at two speeds with random network delays: the same
results and placements must come out, and the server and every device must agree at the end.

    .venv/bin/python tests/e2e-replay-recorded-day-test.py                     the made-up day, and every day in tests/fixtures/recorded-days/
    .venv/bin/python tests/e2e-replay-recorded-day-test.py path/to/day.json [--speed 1] [--delay 300] [--seed 1]
A difference from a real day is something to look at, not always a mistake: a bug may have hit the day itself.
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, app_path, fetch_record, sel
from ksm_browser import launch_chromium
from ksm_server import local_worker
from recorded_day import check_placements, differences, other_differences, play_day

ROOT = Path(__file__).resolve().parent.parent
DAYS = ROOT / 'tests' / 'fixtures' / 'recorded-days'
# (speed, longest delay of a request in ms, seed)
RUNS = [(1, 0, 1), (3, 400, 2)]


def recording(app, folder):
    app.nav('setup')
    app.page.evaluate("document.querySelector('[data-testid=setup-download-recording]').closest('details').open = true")
    with app.page.expect_download() as got:
        app.page.get_by_test_id('setup-download-recording').click()
    path = Path(folder) / f'{app.name}.json'
    got.value.save_as(path)
    return str(path)


def win(app, side='W', letters='MK'):
    for letter in letters:
        app.score_point(side, letter)
    app.next_match(settle=True)


def merged(base, tid, apps, folder, problems):
    """The devices' files as one day (scripts/recording-to-fixture.ts), and its text."""
    files = [recording(app, folder) for app in apps]
    record = fetch_record(base, tid)['payload']
    for app in apps:
        app.close()
    assert not problems, '\n'.join(problems)
    out = Path(folder) / 'day.json'
    made = subprocess.run(['node', str(ROOT / 'scripts' / 'recording-to-fixture.ts'), *files, '--out', str(out)], capture_output=True, text=True, cwd=ROOT)
    assert made.returncode == 0, made.stderr
    print(made.stdout.strip().split(': ', 1)[-1])
    text = out.read_text()
    day, count = json.loads(text), lambda payload: sum(1 for matches in payload['state']['allMatches'].values() for m in matches if m.get('done'))
    assert count(day['expected']) == count(record) > 0, 'the day does not end as the tournament did'
    return day, text


def made_up_day(browser, base, folder):
    problems = []
    a = KsmApp.open_device(browser, base, 'Court A', problems, tournament_name='Made-up day')
    tid = a.create_tournament()
    people = lambda club, n: [{'name': f'{club}{i}', 'dojo': f'{club} Kendo Club {i}', 'seed': '', 'status': 'Checked'} for i in range(1, n + 1)]
    teams = [{'team': f'Club {t}', 'senpo': f'{t} One', 'chuken': f'{t} Two', 'taisho': f'{t} Three', 'status': 'Checked'} for t in ('Hilo', 'Kona', 'Maui')]
    a.configure([{'name': 'Open', 'format': 'Round Robin', 'court': 'A', 'entrants': people('Aki', 4)},
                 {'name': 'Youth', 'format': 'Single Elimination', 'court': 'B', 'entrants': people('Beni', 3)},
                 {'team': True, 'format': '3-Person Team', 'tournament': 'Round Robin', 'court': 'B', 'teams': teams}])
    a.save_now()
    a.wait_idle()
    a.open_court('A')
    b, d = [KsmApp.open_device(browser, base, name, problems, app_path(tid, 'court', court)) for name, court in (('Court B', 'B'), ('Director', 'A'))]
    for app, court in ((b, 'B'), (d, 'A')):
        app.wait_generated()
        app.staff_login()
        app.open_court(court)
    settle = lambda *apps: [app.wait_idle() for app in apps] and [app.wait_revision(fetch_record(base, tid)['revision']) for app in (a, b, d)]
    settle(a, b, d)
    # The director corrects a name and adds a player to a division that has not begun, and draws it again.
    d.set_competitor_field('Aki2', 'name', 'Akiko')
    d.register('Beni9', 'Beni Kendo Club 9', 'Youth')
    settle(d)
    d.regenerate_division('Youth')
    settle(d)
    win(a)
    a.hansoku('W')
    a.hansoku('W')
    a.score_point('R', 'D')
    a.undo()
    a.redo()
    a.next_match(settle=True)
    b.switch_division('Youth')
    b.fusen_sho('W')
    b.next_match(settle=True)
    settle(a, b)
    # Court B is offline for a while; Court A goes on.
    b.page.context.set_offline(True)
    win(b, 'R', 'DT')
    win(a, 'R', 'M')
    b.page.context.set_offline(False)
    settle(a, b)
    a.reload()
    a.open_court('A')
    win(a)
    # Everything is drawn again by mistake, and that is undone.
    settle(a, b, d)
    d.show_screen('setup')
    advanced = d.page.locator('#setup-tournament-actions details')
    advanced.evaluate('el => { el.open = true; }')
    d.click('setup-regenerate-tournament')
    d.page.wait_for_selector(f'{sel("validation-modal")}:not(.hidden)')
    d.click('generate-confirm')
    d.page.locator(sel('regenerate-warning-input')).fill('REGENERATE')
    with d.page.expect_download():
        d.click('regenerate-warning-confirm')
    d.wait_for(lambda: d.page.locator(sel('regenerate-warning')).count() == 0, message='warning closed')
    settle(d)
    assert not any(m.get('done') for ms in fetch_record(base, tid)['payload']['state']['allMatches'].values() for m in ms), 'not drawn again'
    d.show_screen('setup')
    advanced.evaluate('el => { el.open = true; }')
    d.expect_dialog('Undo regenerate?', accept=True)
    d.click('setup-undo-regenerate')
    d.wait_toast('✓ Regenerate undone')
    settle(a, b, d)
    # A match goes to the other court, and an award is given.
    left = next(m for m in d.all_matches()['Open'] if not m.get('done'))
    reason = d.page.evaluate("key => KSMTest.app.ksmSetMatchCourts('Open', [key], 'B')", d.page.evaluate('m => KSMEngine.matchCourtKey(m)', left))
    assert not reason, reason
    d.add_award('Beautiful kata by Aki', 'Aki1', 'Aki Kendo Club 1')
    settle(d)
    b.open_court('B')
    b.switch_division('Youth')
    while b.current_match() and b.court_screen()['division'] == 'Youth':
        win(b)
    b.switch_division('Team Tournament')
    b.click('court-lineup')
    b.page.wait_for_selector(sel('lineup-dialog'), state='visible')
    for slot in ('senpo', 'chuken'):
        b.page.fill(sel(f'lineup-input-W-{slot}'), {'senpo': 'Substitute', 'chuken': ''}[slot])
    b.click('lineup-save')
    b.page.wait_for_selector(sel('lineup-dialog'), state='hidden')
    for side in 'WRWWRW':
        win(b, side)
    settle(a, b, d)
    day, text = merged(base, tid, (a, b, d), folder, problems)
    for name in ('Aki', 'Beni', 'Hilo', 'Substitute', 'Kendo Club', 'Made-up'):
        assert name not in text, f'{name!r} is still in the anonymized day'
    kinds = {op['do'] for op in day['ops']}
    assert any(op.get('label') == 'Undo regenerate' for op in day['ops']), 'Undo regenerate is not in the day'
    assert kinds >= {'point', 'hansoku', 'fusen', 'next', 'undo', 'redo', 'lineup', 'player', 'edit', 'offline', 'online', 'reload'}, sorted(kinds)
    return day


def level_team_day(browser, base, folder):
    """On the third court: a team match ends level, two representatives are named, one by one; a player is called White."""
    problems = []
    app = KsmApp.open_device(browser, base, 'Center', problems, tournament_name='Level day')
    tid = app.create_tournament()
    app.nav('setup')
    app.page.locator('#centerCourt').select_option('Enabled')
    teams = [{'team': f'Club {t}', 'senpo': one, 'chuken': f'{t} Two', 'taisho': f'{t} Three', 'status': 'Checked'} for t, one in (('Hilo', 'White'), ('Kona', 'Ken'))]
    app.configure([{'team': True, 'format': '3-Person Team', 'tournament': 'Single Elimination', 'court': 'C', 'teams': teams}])
    app.save_now()
    app.wait_idle()
    app.click('nav-courts')
    app.click('nav-court-c')
    app.page.wait_for_function("KSMTest.app.state.currentCourt === 'C'")
    win(app, 'W')
    win(app, 'R')
    app.score_point('W', 'M')
    app.score_point('R', 'M')
    app.next_match()
    app.page.wait_for_function(f"document.querySelectorAll('{sel('representative-select')}').length === 2")
    for side in ('white', 'red'):
        choice = app.page.locator(f'#score {sel(f"court-{side}-name")} {sel("representative-select")}')
        choice.select_option(index=2)
        app.page.wait_for_timeout(200)
    app.score_point('R', 'K')
    app.next_match()
    app.wait_idle()
    day, text = merged(base, tid, (app,), folder, problems)
    assert {'representative'} <= {op['do'] for op in day['ops']} and any(op.get('court') == 'C' for op in day['ops'])
    for name in ('Hilo', 'Kona', 'Ken', '"White"'):
        assert name not in text, f'{name} is still in the anonymized day'
    return {**day, 'name': 'level day'}


def placements(browser, payload):
    page = browser.new_page()
    app = KsmApp.local(page, 'Results')
    app.apply_live_update(payload)
    got = app.placements()
    page.close()
    return got


def check_day(browser, base, day, speed, delay, seed):
    problems = []
    got, notes = play_day(browser, base, day, problems, speed, delay, seed)
    off = differences(got, day['expected']) + other_differences(got, day['expected'])
    mine, real = placements(browser, got), placements(browser, day['expected'])
    check_placements(mine)
    off += [f'{div}: placements on the day {real.get(div)}, in the replay {mine.get(div)}' for div in {*mine, *real} if mine.get(div) != real.get(div)]
    where = f"{day['name']} (speed {speed}, delay {delay} ms, seed {seed})"
    assert not problems and not notes and not off, f'{where}:\n' + '\n'.join([*problems, *notes, *off][:20])
    print(f"  {where}: {len(day['ops'])} actions of {len(day['devices'])} devices, same results")


def main():
    args = sys.argv[1:]
    flag = lambda name, value: type(value)(args.pop(args.index(name) + 1)) if name in args else value
    one = (flag('--speed', 1.0), flag('--delay', 0), flag('--seed', 1))
    files = [Path(x) for x in args if not x.startswith('--')]
    with local_worker() as base, sync_playwright() as p, tempfile.TemporaryDirectory() as folder:
        browser = launch_chromium(p)
        days = [(json.loads(f.read_text()), [one]) for f in files] or [
            (made_up_day(browser, base, folder), RUNS), (level_team_day(browser, base, folder), RUNS[1:]), *((json.loads(f.read_text()), RUNS) for f in sorted(DAYS.glob('*.json')))]
        for day, runs in days:
            for run in runs:
                check_day(browser, base, day, *run)
        browser.close()
    print('PASS a recorded day played again ends as the day did')


if __name__ == '__main__':
    main()
