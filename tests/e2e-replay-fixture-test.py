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

A fixture may list `edits`: a roster edit made in Registration right after a given play (`afterKey`), as the real day's
substitute was (#216); every court has it before play goes on, and the later bouts must show the new member.

Not covered (phase 2, #184): real timing, undos, other mid-day edits, the real interleaving of the courts.

    .venv/bin/python tests/e2e-replay-fixture-test.py                  every fixture
    .venv/bin/python tests/e2e-replay-fixture-test.py path/to/x.json   one fixture
    .venv/bin/python tests/e2e-replay-fixture-test.py x.json --report out.json [--source raw-record.json]
                                                                       no pass/fail: writes every difference per division and
                                                                       per match, and the tie-break bouts (real vs replay);
                                                                       --source: the unanonymized final record, for its placements
    .venv/bin/python tests/e2e-replay-fixture-test.py --record x.json  play it and write the placements it
                                                                       shows into the fixture (check them
                                                                       against the real event first!)
"""
import json
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright
from ksm_app import KsmApp, fetch_record, put_record, app_path, sel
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

    def __init__(self, app, court, plays, log, labels=None, peers=None):
        self.app, self.court, self.log = app, court, log
        self.peers = peers if peers is not None else []  # every keeper, this one included: a match the app offers on the other court than the real one is still played, and noted
        self.court_moves = []
        self.label = lambda division: (labels or {}).get(division, division)  # the court screen shows a team or grand champion division by its name
        self.todo = list(plays)
        self.division = None
        self.done = not self.todo

    def find(self, screen):
        """The unplayed fixture entry for what the court screen shows, or None."""
        # A representative bout's sides are shown as "<team> Representative" followed by the team's lineup.
        tidy = lambda text: ' '.join(str(text).split())  # a name typed with a trailing space is shown trimmed
        named = lambda real, shown: tidy(shown) == tidy(real) or (tidy(real).endswith(' Representative') and tidy(shown).startswith(tidy(real)))
        same = [p for k in self.peers for p in k.todo if self.label(p['division']) == screen['division'] and named(p['white'], screen['white']) and named(p['red'], screen['red'])]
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
        if play.get('court') != self.court:
            self.court_moves.append(f'{play["key"]}: real Court {play.get("court")}, replay Court {self.court}')
        for keeper in self.peers:
            if play in keeper.todo:
                keeper.todo.remove(play)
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
        want = self.label(self.todo[0]['division'])
        if screen['selected'] != want or screen['division'] != want:
            if want in screen['options']:
                self.division = want
                app.switch_division(want)
                return True
        return False  # waiting for the other court or for sync


def apply_roster_edit(director, courts, edit):
    """A roster edit made mid-day in Registration (#216 substitute, #184): the team's `field` becomes `to`, then every
    court device has it before it plays on (a bout made after this must show the new member)."""
    state = lambda app: app.page.evaluate('KSMTest.app.state.teams.map(t => [t.team, t.%s])' % edit['field'])
    director.nav('registration')
    director.click('reg-tab-team')
    index = [t for t in state(director)].index([edit['team'], edit['from']])  # a team name can repeat across team divisions: the old member names the row
    field = director.page.locator(sel('team-card')).nth(index).locator(sel(f'team-member-{edit["field"]}'))
    field.fill(edit['to'])
    field.press('Tab')
    assert [edit['team'], edit['to']] in state(director), 'the edit did not reach the director'
    director.wait_idle()
    for app in courts:
        app.wait_for(lambda app=app: [edit['team'], edit['to']] in state(app), timeout=60, message=f'{app.name} has the roster edit')


def division_labels(fixture):
    """Team divisions and grand champion rows are keyed by id in the record and shown by name."""
    state = fixture['payload']['state']
    labels = {d['id']: d['name'] for d in state.get('teamDivisions', []) if d.get('id') and d.get('name')}
    labels.update({g['id']: g['name'] for g in state.get('grandChampions', []) if g.get('id') and g.get('name')})
    return labels


def expected_by_key(fixture):
    return {e['key']: e for e in fixture['expected']['matches']}


def note(problems, findings, division, where, kind, detail):
    """One mismatch, kept per division and per match (the report) and as a line (the failure message)."""
    findings.append({'division': division, 'match': where, 'kind': kind, 'detail': detail})
    problems.append(f'{division}: {where}: {detail}')


def tiebreak_row(m):
    return {'division': m.get('division'), 'pool': m.get('pool') or '', 'position': m.get('position') or '', 'white': m.get('white'), 'red': m.get('red'),
            'winner': (m.get('completedResult') or {}).get('winner') if 'completedResult' in m else m.get('winner'),
            'wp': sorted(m.get('wp') or []), 'rp': sorted(m.get('rp') or [])}


def check_tiebreaks(fixture, server, problems, findings):
    """Tie-break and playoff bouts: the same ones, between the same people, in the same order, with the same outcome."""
    real = [tiebreak_row(e) for e in fixture['expected'].get('tiebreaks', [])]
    dynamic = [m for ms in server.values() for m in ms if isinstance(m, dict) and m.get('origin') != 'TEMPLATE_CONTINUATION' and (m.get('tiebreak') or m.get('dynamicType') or m.get('type') == 'teamPlayoff')]
    dynamic.sort(key=lambda m: (m.get('completedResult') or {}).get('recordedAt', ''))
    got = [tiebreak_row(m) for m in dynamic]
    for i in range(max(len(real), len(got))):
        r, g = (real[i] if i < len(real) else None), (got[i] if i < len(got) else None)
        if r == g:
            continue
        kind = 'tiebreak-missing' if g is None else 'tiebreak-extra' if r is None else 'tiebreak-differs'
        note(problems, findings, (r or g)['division'], f'tie-break #{i + 1}', kind, f'replay {g}, real {r}')
    return real, got


def check_server(fixture, server, problems, findings):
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
                note(problems, findings, division, f'{m.get("pool")} {m.get("position")}: {m.get("white")} vs {m.get("red")}', 'unplayed-with-names', 'unplayed match with names on the server')
            else:
                placeholders.append((division, m))
    for key in sorted(set(want) - set(got)):
        note(problems, findings, key.split('|')[0], key, 'not-played-again', 'real match was not played again')
    for key in sorted(set(got) - set(want)):
        note(problems, findings, key.split('|')[0], key, 'not-in-real-day', 'replay played a match the real day did not')
    for key in sorted(set(want) & set(got)):
        m, e = got[key], want[key]
        shown = {'wp': sorted(m.get('wp') or []), 'rp': sorted(m.get('rp') or []), 'wt': m.get('wt') or 0, 'rt': m.get('rt') or 0,
                 'winner': (m.get('completedResult') or {}).get('winner')}
        real = {'wp': sorted(e['wp']), 'rp': sorted(e['rp']), 'wt': e['wt'], 'rt': e['rt'], 'winner': e['winner']}
        if shown != real:
            note(problems, findings, key.split('|')[0], key, 'result-differs', f'replay {shown}, real {real}')
    return len(placeholders)


def match_summary(all_matches):
    return {d: sorted((m.get('white') or '', m.get('red') or '', m.get('pool') or '', m.get('position') or '', bool(m.get('tiebreak')),
                       bool(m.get('done')), tuple(m.get('wp') or []), tuple(m.get('rp') or []))
                      for m in matches if isinstance(m, dict))
            for d, matches in all_matches.items()}


def play_fixture(path, record_placements=False, report_path=None, source_path=None):
    fixture = json.loads(path.read_text(encoding='utf-8'))
    assert fixture.get('format') == FIXTURE_FORMAT, f'{path.name}: not a replay fixture (format {fixture.get("format")!r})'
    problems, findings = [], []
    started = time.time()
    report = report_path is not None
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
        log, keepers, peers = [], {}, []
        for court in courts_used:
            app = KsmApp.open_device(browser, base, f'Court {court}', problems, app_path(tid, 'court', court))
            app.wait_generated()
            app.staff_login()
            app.open_court(court)
            keepers[court] = Scorekeeper(app, court, fixture['plays'][court], log, division_labels(fixture), peers)
            peers.append(keepers[court])

        # --- Both courts play, interleaved ------------------------------------------------------------
        idle_since = None
        try:
            edits = list(fixture.get('edits', []))
            while not all(k.done for k in keepers.values()):
                for edit in [e for e in edits if any(p['key'] == e['afterKey'] for p in log)]:
                    edits.remove(edit)
                    apply_roster_edit(director, [k.app for k in keepers.values()], edit)
                progressed = [k.step() for k in keepers.values()]
                if any(progressed):
                    idle_since = None
                else:
                    idle_since = idle_since or time.time()
                    assert time.time() - idle_since < STEP_TIMEOUT, 'courts stuck: ' + '; '.join(
                        f'Court {c} ({len(k.todo)} real matches to go, next {k.todo[0]["key"] if k.todo else "-"}): {k.app.court_screen()}' for c, k in keepers.items())
                    time.sleep(0.2)
        except AssertionError as error:
            if not report:
                raise
            note(problems, findings, '(replay)', 'the courts stopped', 'replay-stopped', str(error))

        # --- Everything saved and synced -------------------------------------------------------------
        for _ in range(2):
            for keeper in keepers.values():
                keeper.app.wait_idle(timeout=45)
            time.sleep(1)
        record = fetch_record(base, tid)
        server = record['payload']['state']['allMatches']
        placeholders = check_server(fixture, server, problems, findings)
        tb_real, tb_got = check_tiebreaks(fixture, server, problems, findings)

        placements = {div: [list(r) for r in rows] for div, rows in director.placements().items()}
        awards = [list(a) for a in director.awards()]
        expected = fixture['expected']
        if report and source_path:
            # The real record, loaded as it ended, shown by the app: what the Results page said on the real day.
            ref = KsmApp.open_device(browser, base, 'Reference', problems, tournament_name='Reference')
            ref_id = ref.create_tournament()
            ref_rec = fetch_record(base, ref_id)
            raw = json.loads(Path(source_path).read_text(encoding='utf-8'))
            put_record(base, ref_id, raw.get('payload') or raw, ref_rec['revision'])
            ref.wait_revision(ref_rec['revision'] + 1)
            ref.wait_generated()
            expected['placements'] = {div: [list(r) for r in rows] for div, rows in ref.placements().items()}
            expected['awards'] = expected.get('awards', [])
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
                        note(problems, findings, div, f'{device.name} Results', 'placements-differ', f'shows {shown.get(div)}, real {rows}')
                if set(shown) != set(expected['placements']):
                    note(problems, findings, '(all)', f'{device.name} Results', 'divisions-differ', f'{sorted(shown)} != {sorted(expected["placements"])}')
        if sorted(map(tuple, awards)) != sorted(tuple(a[k] for k in ('award', 'name', 'dojo')) for a in expected.get('awards', [])):
            note(problems, findings, '(all)', 'awards', 'awards-differ', f'Results page {awards}, real {expected.get("awards")}')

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
    if report:
        by_division = {}
        for division in sorted({e['division'] for e in fixture['expected']['matches']} | {f['division'] for f in findings}):
            by_division[division] = {'real_matches': sum(e['division'] == division for e in fixture['expected']['matches']),
                                     'differences': [f for f in findings if f['division'] == division]}
        out = {'fixture': fixture['name'], 'real_matches': len(fixture['expected']['matches']), 'replayed_matches': len(log),
               'differences': len(findings), 'by_division': by_division,
               'tiebreaks': {'real': tb_real, 'replay': tb_got, 'same': tb_real == tb_got},
               'placements_real': expected.get('placements'), 'awards_real': expected.get('awards'),
               'court_moves': [x for k in keepers.values() for x in k.court_moves],
               'seconds': round(time.time() - started)}
        Path(report_path).write_text(json.dumps(out, indent=1, ensure_ascii=False) + '\n', encoding='utf-8')
        print(f'report {report_path}: {len(log)}/{len(fixture["expected"]["matches"])} real matches replayed, {len(findings)} difference(s), tie-breaks {"same" if tb_real == tb_got else "DIFFER"}')
        return
    assert not problems, f'{path.name}:\n' + '\n'.join(problems[:30]) + (f'\n... and {len(problems) - 30} more' if len(problems) > 30 else '')
    moves = [x for k in keepers.values() for x in k.court_moves]
    if moves:
        print(f'note: {len(moves)} match(es) were offered on the other court than the real day played them (not a failure): {moves[:3]}')
    print(f'PASS replay {fixture["name"]}: {len(log)} real matches played again ({", ".join(f"{len([e for e in log if e.get("court") == c])} on {c}" for c in courts_used)}), '
          f'{placeholders} empty bracket slots, revision {record["revision"]}, {time.time() - started:.0f}s')


def main():
    args = sys.argv[1:]
    record = '--record' in args
    report_path = source_path = None
    for name in ('--report', '--source'):
        if name in args:
            i = args.index(name)
            value = args[i + 1]
            del args[i:i + 2]
            if name == '--report':
                report_path = value
            else:
                source_path = value
    paths = [Path(a) for a in args if not a.startswith('-')]
    if not paths:
        paths = [p for p in sorted(FIXTURE_DIR.glob('*.json')) if json.loads(p.read_text(encoding='utf-8')).get('format') == FIXTURE_FORMAT]
    assert paths, f'no replay fixtures in {FIXTURE_DIR}'
    for path in paths:
        play_fixture(path, record_placements=record, report_path=report_path, source_path=source_path)


if __name__ == '__main__':
    main()
