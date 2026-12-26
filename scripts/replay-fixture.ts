// The logic behind scripts/backup-to-fixture.ts (kept apart so tests can import it).
//
// A "replay fixture" turns one finished tournament record (a file from `npm run backup`, or a
// .ksm file) into three things, so tests/e2e-replay-fixture-test.py can play the day again through
// the app's own controls and check that the same result comes out:
//   payload   the tournament just after the draw: setup, registration, the real pools and brackets,
//             every match still to play (scores, advanced bracket slots, tiebreaks, playoffs and
//             Next Match positions undone)
//   plays     per court, every match that was scored, in the order it was finished: the points of
//             each side, hansoku counts, fusen, the winner
//   expected  what the replay must end with: every played match's result, and (once reviewed and
//             recorded) the placements and awards
// All names are replaced by stable aliases first (anonymize()), so the fixture can be committed.
//
// Pure functions only; no file or network access here. Never mutates its input.

export const FIXTURE_FORMAT = 'ksm-replay-fixture/1';

const clone = value => JSON.parse(JSON.stringify(value));
const normalize = value => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
const POSITIONS = ['senpo', 'jiho', 'chuken', 'fukusho', 'taisho'];

// ---------------------------------------------------------------- anonymization

// Which fields hold which kind of name. A value found under one of these keys is collected;
// afterwards every string equal to a collected value is replaced, wherever it sits (a team's name is
// also the "dojo" of its bouts, a winner is written into completedResult, ...).
const PERSON_KEYS = new Set(['white', 'red', ...POSITIONS]);
const DOJO_KEYS = new Set(['dojo', 'wdojo', 'rdojo']);
const TEAM_KEYS = new Set(['team', 'teamWhite', 'teamRed']);
const KEPT = new Set(['hikiwake', '']); // results that are not names
// A representative bout's sides are written "<team> Representative" by the app: they follow the team's alias.
const isSynthetic = value => / representative$/i.test(String(value).trim());

function collectNames(root, protectedNames = new Set()) {
  const found = { person: new Set(), dojo: new Set(), team: new Set(), award: new Set() };
  // As they are written: a short name inside a longer text is only looked for as it was typed.
  const typed = new Set();
  const add = (kind, value) => {
    if (typeof value === 'string' && !KEPT.has(normalize(value)) && !isSynthetic(value) && !protectedNames.has(normalize(value))) { found[kind].add(normalize(value)); typed.add(value.trim()); }
  };
  const walk = (node, parentKey) => {
    if (Array.isArray(node)) {
      node.forEach(item => (typeof item === 'string' && (parentKey === 'lineupW' || parentKey === 'lineupR')) ? add('person', item) : walk(item, parentKey));
      return;
    }
    if (!isObject(node)) return;
    for (const [key, value] of Object.entries(node)) {
      if (typeof value === 'string') {
        if (key === 'name') add(typeof node.team === 'boolean' && node.team ? 'team' : 'person', value);
        else if (PERSON_KEYS.has(key)) add('person', value);
        else if (DOJO_KEYS.has(key)) add('dojo', value);
        else if (TEAM_KEYS.has(key)) add('team', value);
        else if (key === 'award') add('award', value);
      } else walk(value, key);
    }
  };
  walk(root, '');
  // Team names often equal a dojo's name, and a person's name can be typed twice differently:
  // a value in several classes takes the strongest (team, then dojo, then person).
  for (const value of found.team) { found.dojo.delete(value); found.person.delete(value); }
  for (const value of found.dojo) found.person.delete(value);
  for (const value of [...found.team, ...found.dojo, ...found.person]) found.award.delete(value);
  return { found, typed };
}

/** Aliases that keep the sort order of the originals (the app falls back to names when it breaks ties). */
function buildAliases(found) {
  const aliases = new Map();
  for (const [kind, label] of [['person', 'Player'], ['team', 'Team'], ['dojo', 'Dojo'], ['award', 'Award']]) {
    const sorted = [...found[kind]].sort();
    const width = Math.max(2, String(sorted.length).length);
    sorted.forEach((value, i) => aliases.set(value, `${label} ${String(i + 1).padStart(width, '0')}`));
  }
  return aliases;
}

/**
 * Replace every person, team and dojo name in a record or payload by a stable alias:
 * the same person gets the same alias in every division and team, the same dojo the same alias.
 * Aliases keep the sort order of the originals. Free text that can name people (tournament name,
 * host, location, referees) is cleared, and the undo history (which names people in its labels) is dropped.
 * Returns { value, aliases } (aliases: normalized original -> alias; keep it OUT of anything committed),
 * and throws if any original name is still readable in the result.
 * `others`: further states whose division names stay as they are (divisions made later in the day).
 */
export function anonymize(input, others: any[] = []) {
  const value = clone(input);
  const payload = value.payload || value;
  const state = payload.state || {};
  if (payload.setup) {
    Object.assign(payload.setup, { tName: 'Replay fixture', tHost: '', tLocation: '', court1Refs: '', court2Refs: '' });
    if ('court3Refs' in payload.setup) payload.setup.court3Refs = '';
    if ('court3Name' in payload.setup) payload.setup.court3Name = '';
  }
  for (const key of ['courtActionHistory', 'courtRedoHistory', 'courtUndoLog']) {
    if (state[key]) state[key] = Object.fromEntries(Object.keys(state[key]).map(court => [court, []]));
  }
  // Division names are not personal and are keys all over the state: they stay as they are.
  const divisionNames = s => [...(s.divisions || []), ...Object.keys(s.allMatches || {}), ...(s.teamDivisions || []).flatMap(d => [d.id, d.name]), ...(s.grandChampions || []).flatMap(g => [g.id, g.name])];
  const protectedNames = new Set([state, ...others].flatMap(divisionNames).filter(Boolean).map(normalize));
  const { found, typed } = collectNames(payload, protectedNames);
  const aliases = buildAliases(found);
  // One pass per string with every name in one pattern, longest first, so "Team Lihue Representative" is not half-replaced by a
  // shorter name (names x strings in separate patterns is far slower on a real record). A division's name is matched too, and stays.
  // A name can stand in a longer text (a playoff's side, a grand champion's signature, the key of a moved match), there also as
  // JSON writes it or in small letters.
  const escape = k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
  const forms = new Map();
  for (const k of [...protectedNames as Set<string>, ...aliases.keys()]) if (k.length >= 2) for (const form of [k, JSON.stringify(k).slice(1, -1)]) forms.set(form, k);
  const inside = [...forms.keys()].sort((a, b) => b.length - a.length);
  const insidePattern = inside.length ? new RegExp(`(^|\\\\u0000|[^\\p{L}\\p{N}])(${inside.map(escape).join('|')})(?![\\p{L}\\p{N}])`, 'giu') : null;
  const isComposite = text => /[|:[]/.test(text);
  const replaceInside = text => (insidePattern ? text.replace(insidePattern, (whole, lead, name) => {
    const alias = aliases.get(forms.get(normalize(name)));
    if (!alias || (!name.includes(' ') && !typed.has(name) && !isComposite(text))) return whole;
    return lead + (name === name.toLowerCase() && !typed.has(name) && !typed.has(name.replace(/\\(.)/g, '$1')) ? alias.toLowerCase() : alias);
  }) : text);
  // A team of an old save has an id made of its name (app/engine/team-divisions.ts).
  const inId = text => text.replace(/legacy-team:([^:]*):/g, (whole, name) => { const alias = aliases.get(normalize(decodeURIComponent(name))); return alias ? `legacy-team:${encodeURIComponent(alias)}:` : whole; });
  const replace = plain => {
    // (One word as the app writes it, 'red' or 'white', is not the player Red or White.)
    const exact = aliases.get(normalize(plain));
    if (exact && (typed.has(plain.trim()) || normalize(plain).includes(' '))) return exact;
    const text = plain.includes('legacy-team:') ? inId(plain) : plain;
    return replaceInside(text);
  };
  const inKey = key => (isComposite(key) ? replace(key) : key);
  const walk = (node, parentKey = '') => {
    // (`p` is the path of a recorded change: keys.)
    if (Array.isArray(node)) { node.forEach((item, i) => { node[i] = typeof item === 'string' ? (parentKey === 'p' ? inKey(item) : replace(item)) : (walk(item), item); }); return; }
    if (!isObject(node)) return;
    for (const [key, item] of Object.entries(node)) {
      if (typeof item === 'string') node[key] = replace(item);
      else walk(item, key);
      if (inKey(key) !== key) { node[inKey(key)] = node[key]; delete node[key]; }
    }
  };
  walk(payload);
  assertNoNamesLeft(payload, aliases, typed, protectedNames as Set<string>);
  return { value, aliases };
}

/** Throws when an original name (whole, any case) is still in the anonymized data. */
export function assertNoNamesLeft(anonymized, aliases, typed = new Set(), kept = new Set<string>()) {
  // Every text as it is (in JSON a quote in a name is written differently), and every key made of names; without the names
  // that stay (divisions) and the aliases.
  const texts = new Set<string>(), pattern = k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), word = (k, flags) => new RegExp(`(^|\\\\u0000|[^\\p{L}\\p{N}])${pattern(k)}(?![\\p{L}\\p{N}])`, flags);
  const walk = node => { if (typeof node === 'string') texts.add(node); else if (node && typeof node === 'object') for (const [key, x] of Object.entries(node)) { if (!Array.isArray(node) && /[|:[ ]/.test(key)) texts.add(key); walk(x); } };
  walk(anonymized);
  const stays = [...kept, ...aliases.values()].map(x => String(x).toLowerCase()).filter(Boolean).sort((a, b) => b.length - a.length);
  const strip = stays.length ? new RegExp(`(^|[^\\p{L}\\p{N}])(${stays.map(pattern).join('|')})(?![\\p{L}\\p{N}])`, 'giu') : null;
  const written = [...texts].map(x => (strip ? x.replace(strip, '$1') : x)).join('\n'), text = written.toLowerCase();
  const aliasText = new Set([...aliases.values()].map(a => a.toLowerCase()));
  // A full name anywhere; one word (Ken, Lee, White) as a word of its own, written as it was typed.
  const words = new Map(); for (const t of typed as Set<string>) words.set(normalize(t), [...(words.get(normalize(t)) || []), t]);
  const left = [...aliases.keys()].filter(k => !aliasText.has(k) && k.length >= 2 && (k.includes(' ')
    ? [k, JSON.stringify(k).slice(1, -1), encodeURIComponent(k).toLowerCase()].some(form => text.includes(form))
    : (words.get(k) || [k]).some(t => word(t, 'u').test(written))));
  if (left.length) throw new Error(`anonymize: ${left.length} original name(s) are still in the data (first: ${process.env.KSM_FIXTURE_DEBUG ? left[0] : "index " + [...aliases.keys()].indexOf(left[0])}); refusing to continue`);
}

// ---------------------------------------------------------------- matches

/** What identifies a match across a replay: the same text in the fixture and in the replayed record. */
export function matchKey(m) {
  return [m.division, m.pool || '', m.position || '', m.teamPair || '', m.white || '', m.red || '',
    m.tiebreak ? `tb${m.tiebreakSeries ?? ''}.${m.tiebreakIndex ?? ''}` : ''].join('|');
}

// A kachinuki team match starts with one bout; the app adds the next bout (origin TEMPLATE_CONTINUATION) as each one ends.
const isDynamic = m => !!(m.tiebreak || m.dynamicType || m.roundRobinTiebreak || m.type === 'teamPlayoff' || m.origin === 'TEMPLATE_CONTINUATION');
const isDone = m => !!(m && typeof m === 'object' && m.done);

/** A played match as the fixture keeps it. */
export function playOf(m) {
  const r = m.completedResult || {};
  return {
    key: matchKey(m), division: m.division, white: m.white, red: m.red,
    pool: m.pool || '', position: m.position || '', teamPair: m.teamPair || '', dynamic: isDynamic(m), continuation: m.origin === 'TEMPLATE_CONTINUATION',
    wp: [...(m.wp || [])], rp: [...(m.rp || [])], wt: m.wt || 0, rt: m.rt || 0,
    winner: r.winner ?? null, at: r.recordedAt || '',
  };
}

/** Played matches per court, in the order they were finished (completedResult.recordedAt, then list order). */
export function playsByCourt(state) {
  const plays = { A: [], B: [] };
  let order = 0;
  for (const [division, list] of Object.entries<any[]>(state.allMatches || {})) {
    for (const m of list || []) {
      order++;
      if (!isDone(m)) continue;
      const court = m.court === 'B' ? 'B' : 'A';
      plays[court].push({ at: m.completedResult?.recordedAt || '', order, play: { ...playOf({ ...m, division: m.division || division }), court } });
    }
  }
  for (const court of Object.keys(plays)) {
    plays[court] = plays[court].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.order - b.order)).map(e => e.play);
  }
  return plays;
}

/** The dynamic bouts (the app creates them when a tie or a draw needs one), in finish order across both courts. */
export function tiebreakBouts(plays) {
  return [...plays.A, ...plays.B].filter(p => p.dynamic && !p.continuation)
    .map(p => ({ ...p, at: p.at || '' }))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .map(({ key, division, pool, position, white, red, court, wp, rp, winner }) => ({ key, division, pool, position, white, red, court, wp, rp, winner }));
}

// ---------------------------------------------------------------- back to the draw

function nodeLists(state, division) {
  return [...(state.championshipNodes?.[division] || []), ...(state.singleElimNodes?.[division] || []), ...(state.teamBracketNodes?.[division] || [])];
}
const fedByPlay = source => !!source && (source.ref != null || source.seed != null);

/**
 * The state just after the draw, from a finished one: scores, advanced names, dynamic matches
 * (tiebreaks, representative bouts), later-round team bouts and winners are removed; the court pointers
 * go back to the start. Registration, pools, brackets, byes and awards stay.
 * The result is what the app writes when it generates, so replaying it hits the same code paths.
 */
export function drawState(finalState, plays = playsByCourt(finalState)) {
  const state = clone(finalState);
  const firstDivision: Record<string, string> = {};
  for (const court of ['A', 'B']) firstDivision[court] = plays[court]?.[0]?.division || null;

  for (const [division, list] of Object.entries<any[]>(state.allMatches || {})) {
    const nodesById = new Map(nodeLists(state, division).map(n => [n.id, n]));
    const nodeOf = m => nodesById.get(m.teamNodeId || m.elimNodeId || m.champNodeId);
    state.allMatches[division] = (list || []).filter(m => !isObject(m) || !isDynamic(m)).filter(m => {
      // A team bracket creates a pairing's bouts when both teams are known: later rounds do not exist yet.
      const node = isObject(m) && m.teamNodeId ? nodeOf(m) : null;
      return !(node && (fedByPlay(node.left) || fedByPlay(node.right)));
    }).map(m => {
      if (!isObject(m)) return m;
      m.wp = []; m.rp = []; m.done = false;
      delete m.wt; delete m.rt; delete m.completedResult;
      const node = (m.elimNodeId || m.champNodeId) ? nodeOf(m) : null;
      if (node) {
        const blank = [];
        if (fedByPlay(node.left)) { m.white = ''; m.wdojo = ''; blank.push('left'); }
        if (fedByPlay(node.right)) { m.red = ''; m.rdojo = ''; blank.push('right'); }
        if (blank.length) m.ready = false;
      }
      return m;
    });
  }
  // A grand champion division (#86) is drawn by the app once its source divisions are finished: it is not part of the draw.
  for (const value of Object.values(state)) {
    if (isObject(value)) for (const key of Object.keys(value)) if (key.startsWith('gc:')) delete value[key];
  }
  for (const nodes of Object.values<any[]>(state.singleElimNodes || {})) nodes.forEach(n => { if ('winner' in n) n.winner = null; });
  for (const nodes of Object.values<any[]>(state.teamBracketNodes || {})) nodes.forEach(n => { if ('winner' in n) n.winner = null; });
  for (const key of Object.keys(state.teamBracketState || {})) state.teamBracketState[key] = {};

  state.currentByDivision = Object.fromEntries(Object.keys(state.currentByDivision || state.allMatches || {}).map(d => [d, 0]));
  for (const court of ['A', 'B']) {
    const division = firstDivision[court] || state.courtState?.[court]?.division || null;
    state.courtState = { ...(state.courtState || {}), [court]: { division, index: 0 } };
    state.courtActiveDivision = { ...(state.courtActiveDivision || {}), [court]: division };
  }
  state.currentCourt = 'A';
  state.currentDivision = firstDivision.A || state.currentDivision;
  state.matches = clone(state.allMatches?.[state.currentDivision] || []);
  state.current = 0;
  state.score = { W: [], R: [], WT: 0, RT: 0 };
  state.history = [];
  for (const key of ['courtActionHistory', 'courtRedoHistory', 'courtUndoLog']) {
    if (state[key]) state[key] = Object.fromEntries(Object.keys(state[key]).map(court => [court, []]));
  }
  return state;
}

// ---------------------------------------------------------------- the fixture

/**
 * Fixture from a record ({ payload: { setup, state } }, as `npm run backup` writes it) or a bare
 * payload (a .ksm file). Anonymizes first unless { anonymize: false } (for review inside backups/ only).
 */
export function buildFixture(record, { name = 'fixture', anonymize: doAnonymize = true } = {}) {
  const source = record.payload || record;
  if (!source?.state?.allMatches) throw new Error('not a tournament record: payload.state.allMatches is missing');
  if (!source.state.generated) throw new Error('the tournament was never drawn (state.generated is false)');
  const { value } = doAnonymize ? anonymize({ payload: source }) : { value: { payload: clone(source) } };
  const payload = value.payload;
  const plays = playsByCourt(payload.state);
  const played = [...plays.A, ...plays.B];
  if (!played.length) throw new Error('no match has been played: nothing to replay');
  const unplayed = Object.values<any[]>(payload.state.allMatches).flat().filter(m => isObject(m) && !m.done && (m.white || m.red));
  return {
    format: FIXTURE_FORMAT,
    name,
    anonymized: !!doAnonymize,
    payload: {
      schemaVersion: payload.schemaVersion, engineVersion: payload.engineVersion, templateVersion: payload.templateVersion,
      savedAt: payload.savedAt, setup: payload.setup, state: drawState(payload.state, plays),
    },
    plays,
    expected: {
      // Tie-break and playoff bouts (pool tiebreaks, representative bouts, daihyosen) in the order they were played,
      // checked on their own: same participants, same order, same outcome.
      tiebreaks: tiebreakBouts(plays),
      // Every played match must be played again, with these points (unplayed bracket slots stay empty).
      matches: played.map(({ key, division, white, red, wp, rp, wt, rt, winner }) => ({ key, division, white, red, wp, rp, wt, rt, winner })),
      unplayedWithNames: unplayed.length,
      // Filled in by `tests/e2e-replay-fixture-test.py --record` after a person has checked them against the real event.
      placements: null,
      awards: payload.state.awards || [],
    },
  };
}
