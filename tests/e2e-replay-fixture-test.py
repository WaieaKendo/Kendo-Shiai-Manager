"""End-to-end replay of a real (anonymized) tournament day, against a real backend (issue #182).

For each fixture in tests/fixtures/replay/*.json (made by `npm run fixture`, docs/TESTING.md):
  * Director: creates a tournament in the cloud, then the fixture's setup, registration and draw are
    saved to it exactly as generated (a random draw can not change what is played).
  * Court A and Court B scorekeepers: join from the tournament link, log in as staff, open their court
    and score every match the court screen offers the way the real day went (points, hansoku,
    fusen), looked up in the fixture by division and names. When a division is finished (or waits for
    the other court) they pick the division of their next real match in the court's selector.
  * At the end the server record and every device's copy are compared with what really happened:
    each played match's points, hansoku and winner; no unplayed match left with names; the Results
    placements and awards.

Not covered (phase 2, #184): real timing, undos, edits made mid-day, the real interleaving of the courts.

    .venv/bin/python tests/e2e-replay-fixture-test.py                  every fixture
    .venv/bin/python tests/e2e-replay-fixture-test.py path/to/x.json   one fixture
    .venv/bin/python tests/e2e-replay-fixture-test.py --record x.json  play it and write the placements it
                                                                       shows into the fixture (check them
                                                                       against the real event first!)
"""
import json
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, fetch_record, put_record, app_path
from ksm_browser import launch_chromium, watch_mode
from ksm_server import local_worker

FIXTURE_FORMAT = 'ksm-replay-fixture/1'
FIXTURE_DIR = Path(__file__).resolve().parent / 'fixtures' / 'replay'
STEP_TIMEOUT = 30


def match_key(m):
    """The same identity as matchKey() in scripts/replay-fixture.mjs."""
    tiebreak = f'tb{m.get("tiebreakSeries", "")}.{m.get("tiebreakIndex", "")}' if m.get('tiebreak') else ''
    return '|'.join([m.get('division', ''), m.get('pool') or '', m.get('position') or '', m.get('teamPair') or '',
                     m.get('white') or '', m.get('red') or '', tiebreak])


def interleave(white, red):
    """Points in an order that never ends a match early: W, R, W, R, ... (the real order is not recorded)."""
    out = []
    for i in range(max(len(white), len(red))):
        if i < len(white):
            out.append(('W', white[i]))
        if i < len(red):
            out.append(('R', red[i]))
    return out


class Scorekeeper:
    """Plays one court from its court screen, following the fixture's plays for that court."""

    def __init__(self, app, court, plays, log):
        self.app, self.court, self.log = app, court, log
        self.todo = list(plays)
        self.division = None
        self.done = not self.todo

    def find(self, screen):
        """The unplayed fixture entry for what the court screen shows, or None."""
        # A representative bout's sides are shown as "<team> Representative" followed by the team's lineup.
        named = lambda real, shown: shown == real or (real.endswith(' Representative') and shown.startswith(real))
        same = [p for p in self.todo if p['division'] == screen['division'] and named(p['white'], screen['white']) and named(p['red'], screen['red'])]
        if len(same) > 1:  # a rematch (pool, then bracket): the screen's match line says which
            narrowed = [p for p in same if (p['position'] and p['position'] in screen['meta']) or (p['pool'] and p['pool'] in screen['meta'])]
            same = narrowed or same
        return same[0] if same else None

    def score(self, play):
        app = self.app
        if 'F' in play['wp'] or 'F' in play['rp']:
            app.fusen_sho('W' if 'F' in play['wp'] else 'R')
        else:
            for side, count in (('W', play['wt']), ('R', play['rt'])):
                for _ in range(count):
                    app.hansoku(side)  # the second one gives the other side its H point
            for side, letter in interleave([x for x in play['wp'] if x != 'H'], [x for x in play['rp'] if x != 'H']):
                app.score_point(side, letter)
        app.next_match(settle=True)
        self.todo.remove(play)
        self.log.append(play)

    def step(self):
        """Score one match or switch division. Returns True if anything happened."""
        if self.done:
            return False
        app = self.app
        screen = app.court_screen()
        match = app.current_match()
        if match:
            play = self.find(match)
            if play is None:
                raise AssertionError(f'Court {self.court} shows {match["division"]} {match["meta"]}: {match["white"]} vs {match["red"]}, '
                                     f'which the real day did not play on this court (next real: {self.todo[0]["key"] if self.todo else "none"})')
            self.score(play)
            return True
        if not self.todo:
            self.done = True
            return True
        want = self.todo[0]['division']
        if screen['selected'] != want or screen['division'] != want:
            if want in screen['options']:
                self.division = want
                app.switch_division(want)
                return True
        return False  # waiting for the other court or for sync


def expected_by_key(fixture):
    return {e['key']: e for e in fixture['expected']['matches']}


def check_server(fixture, server, problems):
    """Every real match played again with the same result; nothing else with names left over."""
    want = expected_by_key(fixture)
    got = {}
    placeholders = []
    for division, matches in server.items():
        for m in matches:
            if not isinstance(m, dict):
                continue
            if m.get('done'):
                got[match_key({**m, 'division': m.get('division') or division})] = m
            elif m.get('white') or m.get('red'):
                problems.append(f'{division}: unplayed match with names on the server: {m.get("white")} vs {m.get("red")} ({m.get("pool")} {m.get("position")})')
            else:
                placeholders.append((division, m))
    for key in sorted(set(want) - set(got)):
        problems.append(f'not played again: {key}')
    for key in sorted(set(got) - set(want)):
        problems.append(f'played but not in the real day: {key}')
    for key in sorted(set(want) & set(got)):
        m, e = got[key], want[key]
        shown = {'wp': sorted(m.get('wp') or []), 'rp': sorted(m.get('rp') or []), 'wt': m.get('wt') or 0, 'rt': m.get('rt') or 0,
                 'winner': (m.get('completedResult') or {}).get('winner')}
        real = {'wp': sorted(e['wp']), 'rp': sorted(e['rp']), 'wt': e['wt'], 'rt': e['rt'], 'winner': e['winner']}
        if shown != real:
            problems.append(f'{key}: replay {shown}, real {real}')
    return len(placeholders)


def match_summary(all_matches):
    return {d: sorted((m.get('white') or '', m.get('red') or '', m.get('pool') or '', m.get('position') or '', bool(m.get('tiebreak')),
                       bool(m.get('done')), tuple(m.get('wp') or []), tuple(m.get('rp') or []))
                      for m in matches if isinstance(m, dict))
            for d, matches in all_matches.items()}


def play_fixture(path, record_placements=False):
    fixture = json.loads(path.read_text(encoding='utf-8'))
    assert fixture.get('format') == FIXTURE_FORMAT, f'{path.name}: not a replay fixture (format {fixture.get("format")!r})'
    problems = []
    started = time.time()
    courts_used = [c for c in 'AB' if fixture['plays'].get(c)]
    with local_worker() as base, sync_playwright() as p:
        browser = launch_chromium(p)

        # --- Director: the real setup, registration and draw, saved as generated ----------------
        director = KsmApp.open_device(browser, base, 'Director', problems, tournament_name=fixture['name'])
        tid = director.create_tournament()
        record = fetch_record(base, tid)
        put_record(base, tid, fixture['payload'], record['revision'])
        director.wait_revision(record['revision'] + 1)
        director.wait_generated()
        director.wait_idle()
        drawn = director.all_matches()
        for division, matches in fixture['payload']['state']['allMatches'].items():
            assert len(drawn.get(division, [])) == len(matches), f'{division}: loaded {len(drawn.get(division, []))} matches, fixture has {len(matches)}'
            assert not any(m.get('done') for m in drawn.get(division, [])), f'{division}: the loaded draw has played matches'

        # --- Scorekeepers join from the tournament link ----------------------------------------------
        log, keepers = [], {}
        for court in courts_used:
            app = KsmApp.open_device(browser, base, f'Court {court}', problems, app_path(tid, 'court', court))
            app.wait_generated()
            app.staff_login()
            app.open_court(court)
            keepers[court] = Scorekeeper(app, court, fixture['plays'][court], log)

        # --- Both courts play, interleaved ------------------------------------------------------------
        idle_since = None
        while not all(k.done for k in keepers.values()):
            progressed = [k.step() for k in keepers.values()]
            if any(progressed):
                idle_since = None
            else:
                idle_since = idle_since or time.time()
                assert time.time() - idle_since < STEP_TIMEOUT, 'courts stuck: ' + '; '.join(
                    f'Court {c} ({len(k.todo)} real matches to go, next {k.todo[0]["key"] if k.todo else "-"}): {k.app.court_screen()}' for c, k in keepers.items())
                time.sleep(0.2)

        # --- Everything saved and synced -------------------------------------------------------------
        for _ in range(2):
            for keeper in keepers.values():
                keeper.app.wait_idle(timeout=45)
            time.sleep(1)
        record = fetch_record(base, tid)
        server = record['payload']['state']['allMatches']
        placeholders = check_server(fixture, server, problems)

        placements = {div: [list(r) for r in rows] for div, rows in director.placements().items()}
        awards = [list(a) for a in director.awards()]
        expected = fixture['expected']
        if record_placements:
            expected['placements'] = placements
            path.write_text(json.dumps(fixture, indent=1, ensure_ascii=False) + '\n', encoding='utf-8')
            print(f'recorded placements into {path.name}: check them against the real event:')
            for div, rows in placements.items():
                print(f'  {div}: {rows}')
        else:
            assert expected.get('placements'), f'{path.name}: no expected placements; run with --record and check them against the real event'
            for device in [director] + [k.app for k in keepers.values()]:
                shown = {div: [list(r) for r in rows] for div, rows in device.placements().items()}
                for div, rows in expected['placements'].items():
                    if sorted(shown.get(div, [])) != sorted(rows):
                        problems.append(f'{device.name} Results {div}: shows {shown.get(div)}, real {rows}')
                if set(shown) != set(expected['placements']):
                    problems.append(f'{device.name} Results divisions {sorted(shown)} != {sorted(expected["placements"])}')
        if sorted(map(tuple, awards)) != sorted(tuple(a[k] for k in ('award', 'name', 'dojo')) for a in expected.get('awards', [])):
            problems.append(f'awards on the Results page {awards} differ from the real {expected.get("awards")}')

        # Every device converges on the server copy.
        want = match_summary(server)
        for device in [director] + [k.app for k in keepers.values()]:
            try:
                device.wait_revision(record['revision'])
            except Exception:
                problems.append(f"{device.name} stuck at revision {device.revision()} (server {record['revision']})")
                continue
            if match_summary(device.all_matches()) != want:
                problems.append(f'{device.name} diverged from the server copy')

        if watch_mode():
            time.sleep(3)
        browser.close()
    assert not problems, f'{path.name}:\n' + '\n'.join(problems[:30]) + (f'\n... and {len(problems) - 30} more' if len(problems) > 30 else '')
    print(f'PASS replay {fixture["name"]}: {len(log)} real matches played again ({", ".join(f"{len([e for e in log if e.get("court") == c])} on {c}" for c in courts_used)}), '
          f'{placeholders} empty bracket slots, revision {record["revision"]}, {time.time() - started:.0f}s')


def main():
    args = sys.argv[1:]
    record = '--record' in args
    paths = [Path(a) for a in args if not a.startswith('-')]
    if not paths:
        paths = [p for p in sorted(FIXTURE_DIR.glob('*.json')) if json.loads(p.read_text(encoding='utf-8')).get('format') == FIXTURE_FORMAT]
    assert paths, f'no replay fixtures in {FIXTURE_DIR}'
    for path in paths:
        play_fixture(path, record_placements=record)


if __name__ == '__main__':
    main()
