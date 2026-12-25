import test from 'node:test';
import assert from 'node:assert/strict';
import {
  grandChampionEntrants, startedPlaces, withoutUsedDecisions, grandChampionSignature, grandChampionPlan, grandChampionFusenBouts, grandChampionPlacements, grandChampionSetupError,
  grandChampionFormat, grandChampionCompetitors, grandChampionPlaces, drawnEntrants, migrateGrandChampions, renameGrandChampionSources, newGrandChampion, isGrandChampionId, grandChampionSubstitutions, mergeGrandChampionRecords,
} from '../../app/engine/grand-champion.ts';
import { generateDivision } from '../../app/engine/generation.ts';
import { matchRequiresWinner } from '../../app/engine/standings.ts';
import { renamedDivisionState } from '../../app/engine/divisions.ts';
import { readSettings } from '../../app/engine/settings.ts';
import { mergeTeamDivisionRecords } from '../../app/engine/team-divisions.ts';
import { syncIndividualSingleElim } from '../../app/engine/single-elim.ts';
import { buildPoolMatches, poolMatchPairs } from '../../app/engine/pools.ts';

const gc = (over = {}) => ({ ...newGrandChampion('gc:1', 0, ['Open', 'Women']), ...over });
const done = (winner, runnerUp) => ({ complete: true, winner: { name: winner, dojo: winner + ' Dojo' }, runnerUp: runnerUp ? { name: runnerUp, dojo: runnerUp + ' Dojo' } : null });
const results = { Open: done('Aki', 'Ben'), Women: done('Cora', 'Dee') };
/** The draw the app makes now (#210: a bracket's places keep their source in `winnerOf`). */
const placesDraw = (row, entrants) => {
  const plan = generateDivision({ division: row.id, competitors: grandChampionCompetitors(row.id, entrants), teams: [], divisionType: grandChampionFormat(row), courtMode: row.court, settings: readSettings({}), keepOrder: true });
  // The app then fills the bracket's sides (syncIndividualSingleElim(), 06-).
  const matches = plan.matches.map(m => ({ ...m }));
  if (plan.kind === 'singleElim') syncIndividualSingleElim(plan.singleElimNodes, matches, plan.singleElimComps, row.court).updates.forEach(u => Object.assign(matches[u.index], u.set));
  return { matches, singleElimComps: plan.singleElimComps, pools: plan.pools };
};
/** A draw as made before #210: no "winnerOf" places, in a bracket or a pool. */
const draw = (row, entrants) => {
  const s = placesDraw(row, entrants);
  const plain = c => { const { winnerOf, ...rest } = c; return rest; };
  return { ...s, singleElimComps: s.singleElimComps?.map(plain), pools: s.pools?.map(p => ({ ...p, players: p.players.map(plain) })) };
};

test('entrants wait for every source and follow stand-ins only while that person is still the winner', () => {
  const waiting = grandChampionEntrants(gc(), { Open: results.Open, Women: { complete: false } });
  assert.deepEqual(waiting.waiting, ['Women']); assert.equal(waiting.ready, false); assert.equal(waiting.entrants[1], null);
  const ready = grandChampionEntrants(gc(), results);
  assert.equal(ready.ready, true); assert.deepEqual(ready.entrants.map(e => [e.source, e.name, e.via]), [['Open', 'Aki', 'winner'], ['Women', 'Cora', 'winner']]);
  const runnerUp = grandChampionEntrants(gc({ standIns: { Open: { winner: 'Aki', kind: 'runner-up' } } }), results);
  assert.deepEqual([runnerUp.entrants[0].name, runnerUp.entrants[0].dojo, runnerUp.entrants[0].via], ['Ben', 'Ben Dojo', 'runner-up']);
  const fusen = grandChampionEntrants(gc({ standIns: { Open: { winner: 'Aki', kind: 'fusen-sho' } } }), results);
  assert.deepEqual([fusen.entrants[0].name, fusen.entrants[0].via], ['Aki', 'fusen-sho']);
  // The source was corrected: Ben won. The stand-in was for Aki, so Ben plays.
  const corrected = grandChampionEntrants(gc({ standIns: { Open: { winner: 'Aki', kind: 'runner-up' } } }), { ...results, Open: done('Ben', 'Aki') });
  assert.deepEqual([corrected.entrants[0].name, corrected.entrants[0].via], ['Ben', 'winner']);
});

test('the same person winning two sources needs a stand-in before the draw', () => {
  const both = grandChampionEntrants(gc(), { Open: done('Aki', 'Ben'), Women: done('Aki', 'Dee') });
  assert.deepEqual(both.duplicates, ['Women']); assert.equal(both.ready, false);
  const solved = grandChampionEntrants(gc({ standIns: { Women: { winner: 'Aki', kind: 'runner-up' } } }), { Open: done('Aki', 'Ben'), Women: done('Aki', 'Dee') });
  assert.equal(solved.ready, true); assert.equal(solved.entrants[1].name, 'Dee');
});

test('the same person winning two sources: the earlier source has the place, the other waits (#210)', () => {
  const plan = grandChampionPlan(gc(), grandChampionEntrants(gc(), { Open: done('Aki', 'Ben'), Women: done('Aki', 'Dee') }), {});
  assert.equal(plan.kind, 'draw');
  assert.deepEqual(plan.entrants.map(e => e.name), ['Aki', '']);
});

test('two winners play one Final that needs a winner (Encho); three to five can be a pool of winners', () => {
  const row = gc(), now = grandChampionEntrants(row, results);
  const plan = grandChampionPlan(row, now, {});
  assert.equal(plan.kind, 'draw');
  const s = draw(row, plan.entrants);
  assert.equal(s.matches.length, 1);
  const final = s.matches[0];
  assert.equal(final.position, 'Final'); assert.equal(final.court, 'A'); assert.equal(final.division, 'gc:1');
  assert.deepEqual([final.white, final.red].sort(), ['Aki', 'Cora']);
  assert.equal(matchRequiresWinner(final), true);
  // A round robin row with two sources is still one Final.
  assert.equal(grandChampionFormat(gc({ format: 'Round Robin' })), 'Single Elimination');
  const three = gc({ sources: ['Open', 'Women', 'Masters'], format: 'Round Robin', court: 'B' });
  const pool = draw(three, grandChampionEntrants(three, { ...results, Masters: done('Eli', 'Fay') }).entrants);
  assert.equal(pool.pools.length, 1); assert.equal(pool.matches.length, 3);
  assert.ok(pool.matches.every(m => m.court === 'B' && !m.championship));
  assert.deepEqual(drawnEntrants(pool).map(e => e.name).sort(), ['Aki', 'Cora', 'Eli']);
  // The draw is the same on every device.
  assert.deepEqual(draw(three, grandChampionEntrants(three, { ...results, Masters: done('Eli', 'Fay') }).entrants), pool);
});

test('before the start the draw follows the sources: refilled, or its place waits, on a correction', () => {
  const row = gc(), drawn = draw(row, grandChampionEntrants(row, results).entrants);
  assert.deepEqual(grandChampionPlan(row, grandChampionEntrants(row, results), drawn), { kind: 'none' });
  const corrected = grandChampionEntrants(row, { ...results, Open: done('Ben', 'Aki') });
  const refill = grandChampionPlan(row, corrected, drawn);
  assert.equal(refill.kind, 'draw'); assert.deepEqual(refill.entrants.map(e => e.name), ['Ben', 'Cora']);
  const reopened = grandChampionPlan(row, grandChampionEntrants(row, { ...results, Open: { complete: false } }), drawn);
  assert.equal(reopened.kind, 'draw'); assert.deepEqual(reopened.entrants.map(e => e.name), ['', 'Cora']);
  // An old pool of winners (no places) not started, a source reopened: drawn again with places (#210).
  const pool = gc({ sources: ['Open', 'Women', 'Masters'], format: 'Round Robin' }), all = { ...results, Masters: done('Eli', 'Fay') };
  const pooled = draw(pool, grandChampionEntrants(pool, all).entrants);
  const again = grandChampionPlan(pool, grandChampionEntrants(pool, { ...all, Open: { complete: false } }), pooled);
  assert.equal(again.kind, 'draw'); assert.deepEqual(again.entrants.map(e => [e.source, e.name]), [['Open', ''], ['Women', 'Cora'], ['Masters', 'Eli']]);
});

test('after the start a correction is the director\'s decision, remembered by signature', () => {
  const row = gc(), drawn = draw(row, grandChampionEntrants(row, results).entrants);
  drawn.matches = drawn.matches.map(m => ({ ...m, wp: ['M'] }));
  const corrected = grandChampionEntrants(row, { ...results, Open: done('Ben', 'Aki') });
  const ask = grandChampionPlan(row, corrected, drawn);
  assert.equal(ask.kind, 'ask'); assert.equal(ask.ready, true);
  assert.ok(ask.signature.startsWith(grandChampionSignature(corrected.entrants) + '|'), ask.signature);
  assert.deepEqual(grandChampionPlan({ keep: ask.signature }, corrected, drawn), { kind: 'none' });
  assert.equal(grandChampionPlan({ rebuild: ask.signature }, corrected, drawn).kind, 'draw');
  // A further correction asks again.
  const again = grandChampionEntrants(row, { ...results, Women: done('Dee', 'Cora') });
  assert.equal(grandChampionPlan({ keep: ask.signature }, again, drawn).kind, 'ask');
  // A source no longer decided after the start: asked too; "draw again" then clears.
  const undone = grandChampionEntrants(row, { ...results, Open: { complete: false } });
  const askUndone = grandChampionPlan(row, undone, drawn);
  assert.equal(askUndone.kind, 'ask'); assert.equal(askUndone.ready, false);
  assert.deepEqual(grandChampionPlan({ rebuild: askUndone.signature }, undone, drawn), { kind: 'clear' });
  // Review #86: a decision is never reused for another draw. "Draw again" for Ben vs Cora, that draw is
  // played, the sources move on and come back to Ben vs Cora: asked, not silently drawn again.
  const redrawn = draw(row, corrected.entrants);
  redrawn.matches = redrawn.matches.map(m => ({ ...m, wp: ['K'] }));
  const later = grandChampionEntrants(row, { ...results, Open: done('Ben', 'Aki'), Women: done('Dee', 'Cora') });
  const back = grandChampionEntrants(row, { ...results, Open: done('Aki', 'Ben') });
  assert.equal(grandChampionPlan({ rebuild: ask.signature }, back, redrawn).kind, 'ask');
  assert.equal(grandChampionPlan({ rebuild: ask.signature }, later, redrawn).kind, 'ask');
});

test('a withdrawal by Fusen-sho loses the entrant\'s unplayed bouts, never a scored one', () => {
  const matches = [
    { white: 'Aki', red: 'Cora', wdojo: 'Aki Dojo', rdojo: 'Cora Dojo' },
    { white: 'Eli', red: 'Aki', wdojo: 'Eli Dojo', rdojo: 'Aki Dojo' },
    { white: 'Aki', red: 'Fay', wdojo: 'Aki Dojo', rdojo: 'Fay Dojo', wp: ['M'] },
    { white: '', red: 'Aki', rdojo: 'Aki Dojo' },
    { white: 'Cora', red: 'Eli', wdojo: 'Cora Dojo', rdojo: 'Eli Dojo' },
  ];
  assert.deepEqual(grandChampionFusenBouts(matches, [{ name: 'Aki', dojo: 'Aki Dojo' }]), [{ index: 0, winner: 'R' }, { index: 1, winner: 'W' }]);
});

test('awards: Grand Champion, and Runner-up only when the row gives it', () => {
  const placements = [{ place: '1st', name: 'Aki', tier: 'gold' }, { place: '2nd', name: 'Cora', tier: 'silver' }, { place: '3rd', name: 'Eli', tier: 'bronze' }];
  assert.deepEqual(grandChampionPlacements(placements, 'top1'), [{ place: 'Grand Champion', name: 'Aki', tier: 'gold' }]);
  assert.deepEqual(grandChampionPlacements(placements, 'top2'), [{ place: 'Grand Champion', name: 'Aki', tier: 'gold' }, { place: 'Runner-up', name: 'Cora', tier: 'silver' }]);
  assert.deepEqual(grandChampionPlacements([], 'top2'), []);
  // A finalist who withdrew (Fusen-sho) is not the Runner-up.
  assert.deepEqual(grandChampionPlacements(placements, 'top2', ['Cora']), [{ place: 'Grand Champion', name: 'Aki', tier: 'gold' }]);
});

test('setup checks: individual divisions in use, two or more, a pool of 3–5', () => {
  const divisions = ['Open', 'Women', 'Masters'];
  assert.equal(grandChampionSetupError(gc(), divisions), null);
  assert.match(grandChampionSetupError(gc({ sources: ['Open'] }), divisions), /at least two/);
  assert.match(grandChampionSetupError(gc({ sources: ['Open', 'Gone'] }), divisions), /"Gone"/);
  assert.match(grandChampionSetupError(gc({ sources: ['Open', 'team:1'] }), divisions, ['team:1']), /Team divisions/);
  assert.match(grandChampionSetupError(gc({ name: ' ' }), divisions), /name/);
  assert.equal(grandChampionSetupError(gc({ sources: divisions, format: 'Round Robin' }), divisions), null);
  assert.match(grandChampionSetupError(gc({ sources: [...divisions, 'D', 'E', 'F'], format: 'Round Robin' }), [...divisions, 'D', 'E', 'F']), /3–5/);
});

test('load boundary, renames and the record merge', () => {
  assert.deepEqual(migrateGrandChampions({}), {}, 'older files stay without the key');
  assert.deepEqual(migrateGrandChampions({ grandChampions: null }).grandChampions, []);
  const loaded = migrateGrandChampions({ grandChampions: [{ id: 'gc:b', order: 1, sources: ['X', 'Y'] }, { id: 'nope' }, gc({ id: 'gc:a', court: 'Q' })] });
  assert.deepEqual(loaded.grandChampions.map(r => [r.id, r.court, r.format, r.awardMode]), [['gc:a', 'A', 'Single Elimination', 'top1'], ['gc:b', 'A', 'Single Elimination', 'top1']]);
  assert.deepEqual(migrateGrandChampions(loaded), loaded, 'idempotent');
  assert.ok(isGrandChampionId('gc:a')); assert.ok(!isGrandChampionId('Open'));
  const renamed = renameGrandChampionSources([gc({ standIns: { Open: { winner: 'Aki', kind: 'runner-up' } } })], 'Open', 'Open Men');
  assert.deepEqual(renamed[0].sources, ['Open Men', 'Women']); assert.deepEqual(Object.keys(renamed[0].standIns), ['Open Men']);
  const st = renamedDivisionState({ divisions: ['Open', 'Women'], grandChampions: [gc()] }, 'Open', 'Open Men');
  assert.deepEqual(st.grandChampions[0].sources, ['Open Men', 'Women']);
  // Rows merge by id, field by field: the court changed here, the award there; a removal wins.
  const base = [gc()], conflicts = [];
  const merged = mergeTeamDivisionRecords([{ ...gc(), awardMode: 'top2' }], [{ ...gc(), court: 'B' }], base, 'Grand champion', conflicts);
  assert.deepEqual([merged[0].court, merged[0].awardMode, conflicts], ['B', 'top2', []]);
  assert.deepEqual(mergeTeamDivisionRecords([], [{ ...gc(), court: 'B' }], base, 'Grand champion', conflicts), []);
  assert.deepEqual(conflicts, ['Grand champion']);
});

test('PR review: a runner-up stand-in with no runner-up waits for the director, never the withdrawn winner', () => {
  const now = grandChampionEntrants(gc({ standIns: { Open: { winner: 'Aki', kind: 'runner-up' } } }), { ...results, Open: done('Aki', null) });
  assert.deepEqual(now.unavailable, ['Open']); assert.equal(now.ready, false); assert.equal(now.entrants[0], null);
});

test('PR review: a runner-up replaces a winner who has played nothing in a started draw (no question)', () => {
  const row = gc({ sources: ['Open', 'Women', 'Masters'], format: 'Round Robin' });
  const all = { ...results, Masters: done('Eli', 'Fay') };
  const pool = draw(row, grandChampionEntrants(row, all).entrants);
  const first = pool.matches.findIndex(m => m.white !== 'Eli' && m.red !== 'Eli');
  pool.matches[first] = { ...pool.matches[first], done: true, wp: ['M'] };
  const stood = grandChampionEntrants({ ...row, standIns: { Masters: { winner: 'Eli', kind: 'runner-up' } } }, all);
  assert.deepEqual(grandChampionSubstitutions(stood, pool), [{ from: { name: 'Eli', dojo: 'Eli Dojo' }, to: { name: 'Fay', dojo: 'Fay Dojo' } }]);
  // Not when the withdrawn winner has played.
  const played = { ...pool, matches: pool.matches.map(m => (m.white === 'Eli' || m.red === 'Eli') && !m.done ? { ...m, wp: ['K'] } : m) };
  assert.equal(grandChampionSubstitutions(stood, played), null);
  // Not for a source correction (no stand-in).
  assert.equal(grandChampionSubstitutions(grandChampionEntrants(row, { ...all, Masters: done('Fay', 'Eli') }), pool), null);
});

test('PR review: two devices withdrawing different winners keep both stand-ins', () => {
  const base = [gc()], conflicts = [];
  const mine = [{ ...gc(), standIns: { Open: { winner: 'Aki', kind: 'runner-up' } } }];
  const theirs = [{ ...gc(), standIns: { Women: { winner: 'Cora', kind: 'fusen-sho' } }, keep: 'x' }];
  const merged = mergeGrandChampionRecords(mergeTeamDivisionRecords, theirs, mine, base, 'Grand champion', conflicts);
  assert.deepEqual(merged[0].standIns, { Women: { winner: 'Cora', kind: 'fusen-sho' }, Open: { winner: 'Aki', kind: 'runner-up' } });
  assert.equal(merged[0].keep, 'x'); assert.deepEqual(conflicts, []);
  // The same source on both: the server's, with the notice.
  const clash = mergeGrandChampionRecords(mergeTeamDivisionRecords, [{ ...gc(), standIns: { Open: { winner: 'Aki', kind: 'fusen-sho' } } }], mine, base, 'Grand champion', conflicts);
  assert.equal(clash[0].standIns.Open.kind, 'fusen-sho'); assert.deepEqual(conflicts, ['Grand champion']);
  assert.deepEqual(mergeGrandChampionRecords(mergeTeamDivisionRecords, base, base, base, 'x', []), base, 'rows without stand-ins unchanged');
});

test('a grand champion bracket follows its sources (1st vs 2nd, 3rd vs 4th, the 7th waits for the 3rd match), whoever won', () => {
  const sources = ['Yonenbu', 'Shonenbu', 'Masters', '1-3 Dan', '4-Dan', 'Seinenbu', 'Womens'];
  const bracket = names => {
    const entrants = names.map((name, i) => ({ name, dojo: ['Waiea', 'Aiea', 'Waipahu', 'Waiea'][i % 4] }));
    const plan = generateDivision({ division: 'gc:1', competitors: grandChampionCompetitors('gc:1', entrants), teams: [], divisionType: 'Single Elimination', courtMode: 'A', settings: readSettings({}), keepOrder: true });
    const matches = plan.matches.map(m => ({ ...m }));
    syncIndividualSingleElim(plan.singleElimNodes, matches, plan.singleElimComps, 'A').updates.forEach(u => Object.assign(matches[u.index], u.set));
    const nodes = Object.fromEntries(plan.singleElimNodes.map(n => [n.id, n]));
    return { comps: plan.singleElimComps.map(c => c.name), qf: ['QF1', 'QF2', 'QF3'].map(id => matches.find(m => m.elimNodeId === id)).map(m => [m.white, m.red].sort()), sf2: nodes.SF2 };
  };
  // Winners named so that a name sort would scramble them; two runs with different winners.
  for (const winners of [['Zed', 'Yuki', 'Xan', 'Wes', 'Vic', 'Uma', 'Tia'], ['Ann', 'Mia', 'Bo', 'Kai', 'Cy', 'Lu', 'Di']]) {
    const b = bracket(winners);
    assert.deepEqual(b.comps, winners, 'slots in source order');
    assert.deepEqual(b.qf, [[winners[0], winners[1]], [winners[2], winners[3]], [winners[4], winners[5]]].map(p => p.sort()));
    assert.deepEqual([b.sf2.left, b.sf2.right], [{ ref: 'QF3' }, { team: 7 }], `${sources[6]} plays the winner of the 3rd match`);
  }
  // Without keepOrder (any other division) the usual placement still applies.
  const usual = generateDivision({ division: 'Open', competitors: ['Zed', 'Amy', 'Moe'].map(name => ({ name, dojo: 'D', division: 'Open', seed: '', status: 'Checked' })), teams: [], divisionType: 'Single Elimination', courtMode: 'A', settings: readSettings({}) });
  assert.notDeepEqual(usual.singleElimComps.map(c => c.name), ['Zed', 'Amy', 'Moe'], 'placed by name, not registration order');
});

test('a reorder before the first bout draws the bracket again (also one made on another device); once started, the order alone changes nothing', () => {
  const three = { ...results, Masters: done('Eli', 'Fay') };
  const row = gc({ sources: ['Open', 'Women', 'Masters'] }), now = grandChampionEntrants(row, three);
  const drawn = draw(row, now.entrants);
  assert.deepEqual(drawn.singleElimComps.map(c => c.name), ['Aki', 'Cora', 'Eli']);
  assert.deepEqual(grandChampionPlan(row, now, drawn), { kind: 'none' });
  const moved = { ...row, sources: ['Masters', 'Open', 'Women'] }, reordered = grandChampionEntrants(moved, three);
  const plan = grandChampionPlan(moved, reordered, drawn);
  assert.equal(plan.kind, 'draw'); assert.deepEqual(plan.entrants.map(e => e.name), ['Eli', 'Aki', 'Cora']);
  // Started: the same players in another order is not a change (no question, no redraw).
  const started = { ...drawn, matches: drawn.matches.map((m, i) => i === 0 ? { ...m, wp: ['M'] } : m) };
  assert.deepEqual(grandChampionPlan(moved, reordered, started), { kind: 'none' });
  // A pool's order is its own draw: a reorder does not redraw it.
  const pool = gc({ sources: ['Open', 'Women', 'Masters'], format: 'Round Robin' });
  const pooled = draw(pool, now.entrants);
  assert.deepEqual(grandChampionPlan({ ...pool, sources: ['Masters', 'Open', 'Women'] }, reordered, pooled), { kind: 'none' });
});

// ---- #210 PR 2: the bracket is drawn before its sources are decided --------------------------------------------

const FOUR = ['Open', 'Juniors', 'Masters', 'Women'];
const four = { ...results, Juniors: done('Gus', 'Hal'), Masters: done('Eli', 'Fay') };
const places = s => s.singleElimComps.map(c => [c.name, c.winnerOf]);

test('a valid bracket is drawn with no source decided, every place waiting', () => {
  for (const sources of [['Open', 'Women'], ['Open', 'Women', 'Masters']]) {
    const row = gc({ sources }), plan = grandChampionPlan(row, grandChampionEntrants(row, {}), {});
    assert.equal(plan.kind, 'draw', `${sources.length} sources`);
    const s = placesDraw(row, plan.entrants);
    assert.deepEqual(places(s), sources.map(x => ['', x]));
    assert.equal(s.matches.length, sources.length - 1);
    assert.ok(s.matches.every(m => !m.white && !m.red && !m.ready && !m.done), JSON.stringify(s.matches));
  }
});

test('a pool of winners is drawn at once, a place per source in Setup order, decided or not', () => {
  for (const sources of [['Open', 'Women', 'Masters'], FOUR, [...FOUR, 'Teens']]) {
    const row = gc({ sources, format: 'Round Robin' }), plan = grandChampionPlan(row, grandChampionEntrants(row, {}), {});
    assert.equal(plan.kind, 'draw', `${sources.length} sources`);
    assert.deepEqual(plan.entrants.map(e => [e.source, e.name]), sources.map(x => [x, '']));
  }
  const row = gc({ sources: ['Open', 'Women', 'Masters'], format: 'Round Robin' });
  const plan = grandChampionPlan(row, grandChampionEntrants(row, results), {});
  assert.equal(plan.kind, 'draw', 'two of three decided');
  assert.deepEqual(plan.entrants.map(e => e.name), ['Aki', 'Cora', '']);
});

test('before the start, other sources or another order redraw the places; the name and awards never do', () => {
  const row = gc({ sources: ['Open', 'Women', 'Masters'] }), none = r => grandChampionEntrants(r, {});
  const first = grandChampionPlan(row, none(row), {});
  assert.equal(first.kind, 'draw');
  const s = placesDraw(row, first.entrants);
  assert.deepEqual(grandChampionPlan(row, none(row), s), { kind: 'none' });
  assert.deepEqual(grandChampionPlan({ ...row, name: 'Kings', awardMode: 'top2' }, none(row), s), { kind: 'none' });
  for (const sources of [['Masters', 'Open', 'Women'], ['Open', 'Women'], ['Open', 'Women', 'Masters', 'Juniors']]) {
    const moved = { ...row, sources }, plan = grandChampionPlan(moved, none(moved), s);
    assert.equal(plan.kind, 'draw', sources.join());
    assert.deepEqual(places(placesDraw(moved, plan.entrants)), sources.map(x => ['', x]));
  }
});

/** Four places, all decided; the first semifinal (Open vs Juniors) has a point, the second has none. */
function started() {
  const row = gc({ sources: FOUR }), s = placesDraw(row, grandChampionEntrants(row, four).entrants);
  assert.deepEqual(places(s).map(p => p[1]), FOUR, 'the drawn places keep their sources');
  s.matches.find(m => m.elimNodeId === 'SF1').wp = ['M'];
  return { row, s };
}

test('a source corrected after its player started is asked for that source only; an unstarted player is not asked about', () => {
  const { row, s } = started();
  const asked = grandChampionPlan(row, grandChampionEntrants(row, { ...four, Open: done('Ben', 'Aki') }), s);
  assert.deepEqual([asked.kind, asked.source], ['ask', 'Open']);
  const other = grandChampionPlan(row, grandChampionEntrants(row, { ...four, Masters: done('Fay', 'Eli') }), s);
  assert.notEqual(other.kind, 'ask', 'the Masters player has played nothing');
});

test('a "keep" decision is saved per source and asked again only for a further correction', () => {
  const { row, s } = started();
  const corrected = grandChampionEntrants(row, { ...four, Open: done('Ben', 'Aki') });
  const asked = grandChampionPlan(row, corrected, s);
  assert.equal(asked.source, 'Open');
  const kept = { ...row, decisions: { Open: { kind: 'keep', signature: asked.signature } } };
  assert.deepEqual(grandChampionPlan(kept, corrected, s), { kind: 'none' });
  // The other semifinal source of the same bout is corrected too: asked about it, not about Open again.
  const again = grandChampionPlan(kept, grandChampionEntrants(row, { ...four, Open: done('Ben', 'Aki'), Juniors: done('Hal', 'Gus') }), s);
  assert.deepEqual([again.kind, again.source], ['ask', 'Juniors']);
});

test('two devices deciding different sources keep both decisions; a renamed source keeps its decision', () => {
  const base = [gc()], conflicts = [];
  const mine = [{ ...gc(), decisions: { Open: { kind: 'keep', signature: 'a' } } }];
  const theirs = [{ ...gc(), decisions: { Women: { kind: 'replace', signature: 'b' } } }];
  const merged = mergeGrandChampionRecords(mergeTeamDivisionRecords, theirs, mine, base, 'Grand champion', conflicts);
  assert.deepEqual(merged[0].decisions, { Women: { kind: 'replace', signature: 'b' }, Open: { kind: 'keep', signature: 'a' } });
  assert.deepEqual(conflicts, []);
  const renamed = renameGrandChampionSources(mine, 'Open', 'Open Men');
  assert.deepEqual(Object.keys(renamed[0].decisions), ['Open Men']);
});

test('the director puts the new winner in: that decision works once, and the same correction later is asked again', () => {
  const { row, s } = started();
  const corrected = grandChampionEntrants(row, { ...four, Open: done('Ben', 'Aki') });
  const asked = grandChampionPlan(row, corrected, s);
  const replace = { ...row, decisions: { Open: { kind: 'replace', signature: asked.signature }, Women: { kind: 'keep', signature: 'x' } } };
  assert.deepEqual(grandChampionPlan(replace, corrected, s), { kind: 'replace', source: 'Open', from: { name: 'Aki', dojo: 'Aki Dojo' } });
  assert.equal(withoutUsedDecisions(replace, corrected), replace, 'still the winner it was made for');
  for (const now of [grandChampionEntrants(row, four), grandChampionEntrants(row, { ...four, Open: { complete: false } })])
    assert.deepEqual(withoutUsedDecisions(replace, now).decisions, { Women: { kind: 'keep', signature: 'x' } });
});

test('a source only reopened after its player started, or decided the same again, asks nothing', () => {
  const { row, s } = started();
  assert.deepEqual(grandChampionPlan(row, grandChampionEntrants(row, { ...four, Open: { complete: false } }), s), { kind: 'none' });
  assert.deepEqual(grandChampionPlan(row, grandChampionEntrants(row, four), s), { kind: 'none' });
});

test('a double winner who has started keeps that place, also when an earlier source is won later', () => {
  const { row, s } = started(), held = startedPlaces(s);
  assert.deepEqual(held, { Open: { name: 'Aki', dojo: 'Aki Dojo' }, Juniors: { name: 'Gus', dojo: 'Gus Dojo' } });
  const again = { ...row, sources: ['Women', 'Juniors', 'Masters', 'Open'] };
  const both = grandChampionEntrants(again, { ...four, Women: done('Aki', 'Dee') }, held);
  assert.deepEqual(both.duplicates, ['Women']);
  assert.deepEqual(grandChampionEntrants(again, { ...four, Women: done('Aki', 'Dee') }).duplicates, ['Open']);
});

test('a bracket not started whose format became a pool of winners is removed until every source is decided', () => {
  const row = gc({ sources: ['Open', 'Women', 'Masters'] }), now = grandChampionEntrants(row, results);
  const s = placesDraw(row, grandChampionPlan(row, now, {}).entrants);
  const plan = grandChampionPlan({ ...row, format: 'Round Robin' }, now, s);
  assert.equal(plan.kind, 'draw', 'drawn again as a pool, at once');
  assert.deepEqual(plan.entrants.map(e => e.name), ['Aki', 'Cora', '']);
});

// ---- #210 PR 3: the pool of winners is drawn before its sources are decided -----------------------------------

const THREE = ['Open', 'Women', 'Masters'];
const three = { ...results, Masters: done('Eli', 'Fay') };
const poolRow = (over = {}) => gc({ sources: THREE, format: 'Round Robin', ...over });
/** A drawn pool with places, `winners` ({source: name}) filled; slots A, B, C in the sources' order. */
function poolPlaces(winners, sources = THREE) {
  const players = sources.map((source, i) => {
    const name = winners[source] || '';
    return { name, dojo: name && `${name} Dojo`, winnerOf: source, poolSlot: 'ABCDE'[i] };
  });
  const pools = [{ label: 'A', size: players.length, players }];
  return { pools, matches: buildPoolMatches('gc:1', pools, ['A']) };
}
const ALL = { Open: 'Aki', Women: 'Cora', Masters: 'Eli' };
const bout = (s, a, b) => s.matches.find(m => [m.whitePoolSlot, m.redPoolSlot].sort().join('') === a + b);

test('the pool is drawn in Setup order whatever the names, filled or not, each place keeping its source', () => {
  const sources = ['Masters', 'Women', 'Open'], row = poolRow({ sources, court: 'B' });
  for (const decided of [{}, { Women: done('Cora', 'Dee') }, three]) {
    const now = grandChampionEntrants(row, decided), s = placesDraw(row, grandChampionPlaces(now, sources));
    assert.deepEqual(s.pools.map(p => p.players.map(x => [x.winnerOf, x.name, x.poolSlot])),
      [sources.map((d, i) => [d, decided[d]?.winner.name || '', 'ABC'[i]])]);
    assert.deepEqual(s.matches.map(m => ['ABC'.indexOf(m.whitePoolSlot), 'ABC'.indexOf(m.redPoolSlot)]), poolMatchPairs(3));
    assert.ok(s.matches.every(m => m.court === 'B' && !m.done && !m.championship), JSON.stringify(s.matches));
  }
});

test('a drawn pool with places stays while its sources are decided, corrected or reopened before the start', () => {
  const row = poolRow();
  for (const [what, s] of [['no place filled', poolPlaces({})], ['one filled', poolPlaces({ Open: 'Aki' })], ['all filled', poolPlaces(ALL)]])
    for (const decided of [{}, { Open: done('Aki', 'Ben') }, three, { ...three, Open: done('Ben', 'Aki') }])
      assert.deepEqual(grandChampionPlan(row, grandChampionEntrants(row, decided), s), { kind: 'none' }, what);
});

test('other sources, another order or another format draw a pool with places again, both ways; the name and awards never do', () => {
  const row = poolRow(), s = poolPlaces({}), none = r => grandChampionEntrants(r, {});
  assert.deepEqual(grandChampionPlan({ ...row, name: 'Kings', awardMode: 'top2' }, none(row), s), { kind: 'none' });
  for (const sources of [['Masters', 'Open', 'Women'], FOUR]) {
    const moved = { ...row, sources }, plan = grandChampionPlan(moved, none(moved), s);
    assert.equal(plan.kind, 'draw', sources.join());
    assert.deepEqual(plan.entrants.map(e => e.source), sources);
  }
  const bracket = { ...row, format: 'Single Elimination' };
  assert.equal(grandChampionPlan(bracket, none(bracket), s).kind, 'draw', 'pool to bracket');
  const drawn = placesDraw(bracket, grandChampionPlaces(none(bracket), THREE));
  assert.equal(grandChampionPlan(row, none(row), drawn).kind, 'draw', 'bracket to pool');
});

test('the started places of a pool are those of the players with a started bout', () => {
  const s = poolPlaces(ALL);
  assert.deepEqual(startedPlaces(s), {});
  bout(s, 'A', 'B').wp = ['M'];
  assert.deepEqual(startedPlaces(s), { Open: { name: 'Aki', dojo: 'Aki Dojo' }, Women: { name: 'Cora', dojo: 'Cora Dojo' } });
});

test('a pool source corrected after its player started is asked about that player only; keep and replace are per source', () => {
  const row = poolRow(), s = poolPlaces(ALL);
  bout(s, 'A', 'B').wp = ['M'];
  // Masters' player has played nothing: no question.
  assert.deepEqual(grandChampionPlan(row, grandChampionEntrants(row, { ...three, Masters: done('Fay', 'Eli') }), s), { kind: 'none' });
  const corrected = grandChampionEntrants(row, { ...three, Open: done('Ben', 'Aki') });
  const asked = grandChampionPlan(row, corrected, s);
  assert.deepEqual([asked.kind, asked.source, asked.from?.name, asked.to?.name], ['ask', 'Open', 'Aki', 'Ben']);
  const decided = kind => ({ ...row, decisions: { Open: { kind, signature: asked.signature } } });
  assert.deepEqual(grandChampionPlan(decided('keep'), corrected, s), { kind: 'none' });
  assert.deepEqual(grandChampionPlan(decided('replace'), corrected, s), { kind: 'replace', source: 'Open', from: { name: 'Aki', dojo: 'Aki Dojo' } });
});

test('a pool source only reopened after its player started asks nothing', () => {
  const row = poolRow(), s = poolPlaces(ALL);
  bout(s, 'A', 'B').wp = ['M'];
  assert.deepEqual(grandChampionPlan(row, grandChampionEntrants(row, { ...three, Open: { complete: false } }), s), { kind: 'none' });
});

test('guard: an old pool (no places) keeps its draw while nothing changes, and the whole-draw question once started', () => {
  const row = poolRow(), now = grandChampionEntrants(row, three), s = draw(row, now.entrants);
  assert.deepEqual(grandChampionPlan(row, now, s), { kind: 'none' });
  s.matches[0].wp = ['M'];
  const ask = grandChampionPlan(row, grandChampionEntrants(row, { ...three, Open: done('Ben', 'Aki') }), s);
  assert.equal(ask.kind, 'ask'); assert.equal(ask.source, undefined);
});

// ---- #208: one grand champion on both courts
const { grandChampionCourt, grandChampionCanSplit } = await import('../../app/engine/grand-champion.ts');
const { teamBracketNodesForCount } = await import('../../app/engine/teams.ts');
const { grandChampionStatus, gcCourtOptions } = await import('../../app/react/features/setup/grand-champion-model.ts');
const divisions = n => Array.from({ length: n }, (_, i) => `Div ${i + 1}`);

test('#208: split is for a bracket of four or more divisions; else the choice is kept and the match is on the Final\'s court', () => {
  const split = (n, over = {}) => gc({ sources: divisions(n), court: 'split', ...over });
  assert.equal(grandChampionCourt(split(4)), 'split');
  assert.equal(grandChampionCourt(split(3)), 'A');
  assert.equal(grandChampionCourt(split(3, { finalCourt: 'B' })), 'B');
  assert.equal(grandChampionCourt(split(4, { format: 'Round Robin', finalCourt: 'B' })), 'B');
  assert.equal(grandChampionCanSplit(split(4, { format: 'Round Robin' })), false);
  assert.equal(grandChampionCourt(gc({ court: 'B' })), 'B');
  assert.equal(grandChampionSetupError(split(4), divisions(4)), null);
  assert.equal(grandChampionSetupError(split(3), divisions(3)), null);
  assert.match(grandChampionSetupError(gc({ court: 'D' }), ['Open', 'Women']), /Choose a court/);
  assert.equal(grandChampionSetupError(gc({ court: 'C' }), ['Open', 'Women']), null, 'the third court (#119)');
});

test('#208: a split draw puts half of the bracket on each court and the Final on the chosen one, also after its sync', () => {
  for (let n = 4; n <= 8; n++) for (const finalCourt of [undefined, 'A', 'B']) {
    const plan = generateDivision({ division: 'gc:1', competitors: divisions(n).map(name => ({ name, dojo: '', division: 'gc:1', seed: '', status: 'Checked', winnerOf: name })), keepOrder: true,
      teams: [], divisionType: 'Single Elimination', courtMode: 'split', finalCourt, settings: readSettings({}) });
    const template = teamBracketNodesForCount(n), want = Object.fromEntries(template.map(x => [x.id, x.round === 'Final' ? finalCourt || 'A' : x.court]));
    assert.deepEqual(Object.fromEntries(plan.matches.map(m => [m.elimNodeId, m.court])), want, `${n} divisions, Final on ${finalCourt}`);
    assert.deepEqual([...new Set(plan.matches.filter(m => m.position === 'Semifinal').map(m => m.court))].sort(), ['A', 'B']);
    const synced = syncIndividualSingleElim(plan.singleElimNodes, plan.matches, plan.singleElimComps, 'split');
    (synced.updates || []).forEach(u => { if (u.set.court) assert.equal(u.set.court, want[plan.matches[u.index].elimNodeId]); });
  }
});

test('#208: load keeps the split and the Final\'s court, and tidies a wrong value; rows without them are unchanged', () => {
  const load = row => migrateGrandChampions({ grandChampions: [gc(row)] }).grandChampions[0];
  assert.deepEqual([load({ court: 'split', finalCourt: 'B' }).court, load({ court: 'split', finalCourt: 'B' }).finalCourt], ['split', 'B']);
  assert.equal(load({ court: 'split', finalCourt: 'x' }).finalCourt, 'A');
  assert.equal(load({ court: 'x' }).court, 'A');
  assert.equal('finalCourt' in load({ court: 'B' }), false);
});

test('#208: Setup offers the split from four divisions as a bracket, and its status names both courts', () => {
  const row = { sources: divisions(4), format: 'Single Elimination', court: 'A' }, values = r => gcCourtOptions(r).map(o => o[0]);
  assert.deepEqual(values(row), ['A', 'B', 'split']);
  assert.deepEqual(values({ ...row, sources: divisions(3) }), ['A', 'B']);
  assert.deepEqual(values({ ...row, format: 'Round Robin' }), ['A', 'B']);
  const status = grandChampionStatus({ ...row, court: 'split', finalCourt: 'B', drawn: true, waiting: ['Open'], duplicates: [], entrants: [] });
  assert.equal(status.text, 'On both courts (Final on Court B). Waiting for Open');
});
