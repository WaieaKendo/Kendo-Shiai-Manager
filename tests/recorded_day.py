"""Plays a recorded tournament day (#184) again: every device's actions in the order of the day, without the idle time.

The day comes from the court devices' recordings (`npm run recorded-day`, scripts/merge-recordings.ts). Court actions are
the buttons of the court screen, a player's or team's field is typed in; any other edit (Setup, a draw, a match moved)
is put into that device's tournament as recorded, since a random draw must be the day's own, and saved by the app.
Before each action its device has what it had on the day; between them the real gap, at most 1.5 s, and the devices'
clocks jump over the rest. A seeded random delay is on every device's requests."""
import json
import random
import re
import time

from ksm_app import KsmApp, app_path, fetch_record, put_record, sel

# Makes recorded changes in this device's tournament. A list row is found by what it was, not by its place; a value that is
# there already (the app did it by itself) is left. Returns what could not be placed.
EDIT = """changes => {
  const A = KSMTest.app, p = A.tournamentPayload(), root = {...p.state, settings: p.setup}, lost = [];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const find = (list, id, at) => { const fits = x => x && Object.entries(id).every(([k, v]) => same(x[k], v)); return fits(list[at]) ? at : list.findIndex(fits); };
  let edited = false;
  for (const c of changes) {
    const path = [...c.p]; let at = root, ok = true;
    for (let i = 0; i < path.length && ok; i++) {
      if (Array.isArray(at) && c.rows?.[i]) path[i] = find(at, c.rows[i], path[i]);
      if (path[i] === -1 || at == null) ok = false;
      else if (i < path.length - 1) at = at[path[i]];
    }
    // (An edit that follows from the one before it, as a corrected name in the matches, is the app's own work: there already.)
    if (!ok && same(c.p.reduce((x, k) => x?.[k], root), c.v)) continue;
    if (!ok || at == null) { lost.push(c.p.join('/')); continue; }
    const key = path.at(-1);
    if (key === 'managementRevision') { at[key] = Math.max(at[key] || 0, c.v); continue; }
    if (c.s) { const list = at[key] ||= [], [from, gone, rows] = c.s; if (same(list.slice(from, from + rows.length), rows) && !gone && rows.length) continue; list.splice(from, gone, ...rows); }
    else if (c.d) { if (!(key in at)) continue; delete at[key]; }
    else { if (same(at[key], c.v)) continue; at[key] = c.v; }
    edited = true;
  }
  if (edited) {
    const { settings, ...state } = root;
    A.applyTournamentPayload({...p, setup: settings, state}, false, {source: 'recorded day'});
    KSMTest.saveNow('Recorded edit');
  }
  return lost;
}"""


class Device:
    """One device of the day: its page, and how many of its actions are done."""

    def __init__(self, browser, base, tid, name, problems, delay, rng):
        self.name, self.delay, self.rng, self.done, self.offline, self.synced = name, delay, rng, 0, False, {}
        self.app = KsmApp.open_device(browser, base, name, problems, app_path(tid, 'court', 'A'), clock=True)
        self.app.answers['Take over'] = ''
        self.app.wait_generated() if self.app.page.evaluate('KSMTest.generated()') else None
        self.app.staff_login()
        self.court = 'A'
        self.app.open_court('A')
        self.net = self.app.page.context.new_cdp_session(self.app.page)
        self.net.send('Network.enable')
        self.network()

    def network(self):
        self.net.send('Network.emulateNetworkConditions', {'offline': self.offline, 'latency': self.rng.uniform(0, self.delay),
                                                          'downloadThroughput': -1, 'uploadThroughput': -1})


def shown(app):
    s = app.court_screen()
    # A representative bout has a list of the team's members in place of a name.
    picked = app.page.evaluate("""() => Object.fromEntries(['white', 'red'].flatMap(side => {
      const list = document.querySelector(`#score [data-testid="court-${side}-name"] select`);
      return list ? [[side, list.selectedOptions[0]?.textContent.trim() || '']] : []; }))""")
    return {'division': s['division'], 'white': s['white'], 'red': s['red'], **picked}


def open_court(d, court):
    """Courts menu -> `court` (the third court has a name of its own)."""
    d.court = court
    d.app.click('nav-courts')
    d.app.click(f'nav-court-{court.lower()}')
    d.app.page.wait_for_function('court => KSMTest.app.state.currentCourt === court', arg=court)
    d.app.page.wait_for_selector(f'#score {sel("court-title")}')


def fits(screen, want):
    names = lambda s: (s['white'].strip().lower(), s['red'].strip().lower())
    return screen['division'] == want['division'] and names(screen) == names(want)


def press(d, op, notes):
    app, kind = d.app, op['do']
    if kind in ('offline', 'online'):
        d.offline = kind == 'offline'
        d.network()
        return
    if kind == 'reload':
        app.reload()
        open_court(d, d.court)
        return
    if kind == 'open':
        open_court(d, op['court'])
        kind = 'division'
    if kind == 'division':
        if not app.page.is_visible(f'#score {sel("court-title")}'):
            open_court(d, op['court'])
        # (Not to be chosen yet, before the draw: the court's first press says which division it is on.)
        if not app.page.is_visible(f'#score {sel("court-division-select")}'):
            return
        if op.get('division') and op['division'] in app.division_options() and app.court_screen()['division'] != op['division']:
            app.switch_division(op['division'])
        return
    if kind == 'edit':
        lost = app.page.evaluate(EDIT, op['changes'])
        if lost:
            notes.append(f"{d.name}: the edit {op['label']!r} found no place for {lost[:3]}")
        return
    if kind == 'player':
        row = next((c for i, c in enumerate(app.payload()['state']['competitors']) if (c.get('id') == op['row']['id'] if 'id' in op['row'] else i == op['row']['index'])), None)
        if row is None:
            notes.append(f"{d.name}: no player {op['row']}")
            return
        app.set_competitor_field(row['name'], op['field'], op['to'])
        return
    if kind == 'team':
        teams = app.payload()['state']['teams']
        i = next((i for i, t in enumerate(teams) if (t.get('id') == op['row']['id'] if 'id' in op['row'] else i == op['row']['index'])), None)
        if i is None:
            notes.append(f"{d.name}: no team {op['row']}")
            return
        app.page.evaluate('([i, k, v]) => KSMTest.app.ksmSetTeamField({index: i}, k, v)', [i, op['field'], op['to']])
        return
    # A button of the court screen.
    if op.get('court') and (op['court'] != d.court or not app.page.is_visible(sel('court-title'))):
        open_court(d, op['court'])
    if op.get('shown'):
        end = time.time() + 6
        while not fits(shown(app), op['shown']) and time.time() < end:
            if app.court_screen()['division'] != op['shown']['division'] and op['shown']['division'] in app.division_options():
                app.switch_division(op['shown']['division'])
            app.page.wait_for_timeout(100)
        assert fits(shown(app), op['shown']), f"{d.name}: {kind} on the day was on {op['shown']}, the court shows {shown(app)}"
    if kind == 'point':
        app.score_point(op['side'], op['letter'])
    elif kind == 'hansoku':
        app.hansoku(op['side'])
    elif kind == 'fusen':
        app.fusen_gachi(op['side'])
    elif kind == 'next':
        app.next_match()
    elif kind == 'undo':
        app.undo()
    elif kind == 'redo':
        app.redo()
    elif kind == 'takeOver':
        app.take_over()
    elif kind == 'lineup':
        app.page.evaluate('changes => KSMTest.app.applyLineup(changes)', op['lineup'])
    elif kind == 'representative':
        app.page.evaluate("([side, to]) => KSMTest.app.setRepresentative(side, to)", [op['side'], op['to']])
    else:
        raise AssertionError(f'an action this cannot play: {kind}')


def play_day(browser, base, day, problems, speed=1.0, delay=0, seed=1):
    """Plays the day. `speed`: 2 halves the gaps; `delay`: the longest random delay of a request (ms).
    Returns (the server's tournament at the end, notes: what to look at)."""
    rng, notes = random.Random(seed), []
    director = KsmApp.open_device(browser, base, 'Setup', problems, tournament_name=f'Recorded day {random.randrange(10**6)}')  # (its address must be free)
    tid = director.create_tournament()
    director.wait_idle()
    director.close()
    put_record(base, tid, day['payload'], fetch_record(base, tid)['revision'])
    devices = {name: Device(browser, base, tid, name, problems, delay, rng) for name in day['devices']}
    before = 0
    for n, op in enumerate(day['ops']):
        d = devices[op['device']]
        # What it had seen of the others on the day, it has now too.
        for other, count in op.get('needs', {}).items():
            if count <= d.synced.get(other, 0) or d.offline:
                continue
            o = devices[other]
            assert o.done >= count, f'action {n}: {d.name} had action {count} of {other}, which comes later'
            if not o.offline:
                o.app.wait_idle()
                d.app.wait_revision(fetch_record(base, tid)['revision'], timeout=30)
                d.synced[other] = o.done
        gap = op['gap'] / speed
        if gap:
            d.app.page.wait_for_timeout(gap)
        # The rest of the real time passes on every device's clock only.
        skipped = op['at'] - before - op['gap']
        before = op['at']
        if skipped > 1000:
            for x in devices.values():
                x.app.page.clock.fast_forward(int(skipped))
        if delay and not d.offline:
            d.network()
        try:
            press(d, op, notes)
        except Exception as error:
            raise AssertionError(f"action {n + 1} of {len(day['ops'])} ({op['device']}, {op['do']}): {error}") from error
        d.done += 1
    for d in devices.values():
        if d.offline:
            d.offline = False
            d.network()
    for d in devices.values():
        d.app.wait_idle()
    record = fetch_record(base, tid)
    for d in devices.values():
        d.app.wait_revision(record['revision'], timeout=30)
        d.app.wait_idle()
    record = fetch_record(base, tid)
    check_rules(record['payload'], {d.name: d.app.payload() for d in devices.values()})
    for d in devices.values():
        d.app.close()
    return record['payload'], notes


def results(payload):
    """Every match of a tournament and how it stands, in order, per division."""
    out = {}
    for div, matches in payload['state']['allMatches'].items():
        for i, m in enumerate(matches):
            out[f'{div} #{i + 1}'] = {k: m.get(k) or ('' if k in ('white', 'red') else [] if k in ('wp', 'rp') else 0) for k in ('white', 'red', 'wp', 'rp', 'wt', 'rt')} | {
                'done': bool(m.get('done')), 'winner': (m.get('completedResult') or {}).get('winner') or ''}
    return out


def differences(got, want):
    """What the replay ended with that the day did not, match by match."""
    got, want = results(got), results(want)
    return [f'{key}: the day {json.dumps(want.get(key))}, the replay {json.dumps(got.get(key))}' for key in sorted({*got, *want}) if got.get(key) != want.get(key)]


# What a replay cannot have as on the day: who scores, when, and the app's own counters and ids. (Matches: see results().)
OWN = re.compile(r'[cC]laim|scoredBy|At$|^when$|^id$|Revision$|^rev$|^court(State|ActiveDivision|ActionHistory|RedoHistory|UndoLog)$|^currentByDivision$|^(history|contextMode|teamBracketState|sliceVersion|legacyKeys)$')

# This device's own screen in its saved copy (the recording has none).
SCREEN = {'current', 'currentCourt', 'currentDivision', 'localCourtDivision', 'currentMatchIndex', 'matches', 'score',
          'poolViewDivision', 'publicCourt', 'regMode', 'teamAwardMode'}  # (the last follows Setup)


def rest(payload):
    """Everything else of a tournament (Setup, players, teams, awards, courts, the draw), by its path; an empty value is none."""
    out = {}

    def walk(node, path):
        if isinstance(node, dict):
            for key, value in node.items():
                if not OWN.search(str(key)):
                    walk(value, f'{path}/{key}')
        elif isinstance(node, list):
            for i, value in enumerate(node):
                walk(value, f'{path}/{i + 1}')
        elif node not in (None, '', False, 0):
            out[path] = node
    walk(payload['setup'], 'Setup')
    walk({key: value for key, value in payload['state'].items() if key not in SCREEN}, '')
    return out


def other_differences(got, want):
    got, want = rest(got), rest(want)
    return [f'{path}: the day {want.get(path)!r}, the replay {got.get(path)!r}' for path in sorted({*got, *want}) if got.get(path) != want.get(path)]


def check_rules(server, copies):
    """What is true of any day: the devices and the server agree, a finished match has one winner or is a draw."""
    for name, copy in copies.items():
        off = differences(copy, server)
        assert not off, f'{name} and the server differ at the end: ' + '; '.join(off[:3])
    for key, m in results(server).items():
        if m['done']:
            assert m['winner'] in ('', 'Hikiwake', m['white'], m['red']), f'{key}: the winner is neither player: {m}'
            assert len(m['wp']) <= 2 and len(m['rp']) <= 2 and not (len(m['wp']) == 2 and len(m['rp']) == 2), f'{key}: points for two winners: {m}'


def check_placements(placements):
    """No one has two places in a division, and 1st and 2nd place are one each."""
    for div, rows in placements.items():
        names = [name for _, name in rows if name and name != '—']
        assert len(names) == len(set(names)), f'{div}: one name in two places: {rows}'
        for place in ('1st', '2nd'):
            assert sum(1 for p, _ in rows if p.startswith(place)) <= 1, f'{div}: more than one {place}: {rows}'
