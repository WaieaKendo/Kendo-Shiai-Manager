// app/engine/single-elim.ts (roadmap 2.5): seed placement, bracket nodes and Match
// Objects, advancement through byes to the Final, labels and placements, plus
// equivalence with the pre-move legacy code over the golden single-elimination scenarios.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {
  singleElimBracketSize, protectedSeedQuadrant, singleElimSlotInfo, placeIndividualsForSingleElim,
  buildIndividualSingleElimMatches, syncIndividualSingleElim, sideLabelGeneric, indivSide,
} from '../../app/engine/single-elim.ts';
import * as singleElim from '../../app/engine/single-elim.ts';
import * as engineIndex from '../../app/engine/index.ts';
import { individualPlacements } from '../../app/engine/championship.ts';
import { grandChampionCompetitors, grandChampionEntrants, grandChampionPlan, newGrandChampion } from '../../app/engine/grand-champion.ts';
import { generateDivision } from '../../app/engine/generation.ts';
import { readSettings } from '../../app/engine/settings.ts';
import { teamBracketNodesForCount } from '../../app/engine/teams.ts';
import { html, engine, extractFunction, matchWritesSource, withDependencies } from '../lib/ksm-source.mjs';
import { vmStore } from '../lib/vm-store.mjs';
import { plainSelectors } from '../lib/plain-selectors.mjs';
import { gitShow } from '../lib/git-show.mjs';
import { drawHelpers } from '../lib/draw-helpers.mjs';

// The frozen templates moved with the team bracket into app/engine/teams.ts (2.6).
const nodesFor = n => teamBracketNodesForCount(n);
const DOJOS = ['Dojo A', 'Dojo B', 'Dojo C', 'Dojo D'];
const entrants = (n, seeds = 0) => Array.from({ length: n }, (_, i) => ({ name: `P${String(i + 1).padStart(2, '0')}`, dojo: DOJOS[i % 4], seed: i < seeds ? String(i + 1) : '' }));
const MATCH_KEYS = ['division', 'pool', 'white', 'red', 'wdojo', 'rdojo', 'position', 'done', 'wp', 'rp', 'type', 'championship',
  'singleElim', 'templateNode', 'origin', 'ready', 'elimNodeId', 'court', 'bracketSlot'];
const apply = (nodes, arr, plan) => { plan.winners.forEach(w => { nodes[w.index].winner = w.winner; }); plan.updates.forEach(u => Object.assign(arr[u.index], u.set)); };

test('bracket size and protected seed quadrants', () => {
  assert.deepEqual([2, 4, 5, 8, 9, 16, 17, 32].map(singleElimBracketSize), [4, 4, 8, 8, 16, 16, 32, 32]);
  assert.deepEqual([1, 2, 3, 4, 5, 0].map(protectedSeedQuadrant), [0, 3, 2, 1, null, null]);
  const info = singleElimSlotInfo(8, nodesFor(8));
  assert.deepEqual(Object.keys(info).map(Number), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(Object.keys(info[1]), ['pos', 'nodeId', 'round', 'slot', 'opponent', 'court', 'isPlayIn', 'order', 'quadrant', 'half', 'protectedSeed']);
  assert.deepEqual([1, 3, 5, 7].map(p => [info[p].quadrant, info[p].opponent, info[p].protectedSeed]), [[0, 2, 1], [1, 4, 4], [2, 6, 3], [3, 8, 2]]);
  assert.equal(singleElimSlotInfo(9, nodesFor(9))[9].isPlayIn, true);
});

test('seed placement for 2–16 entrants: everyone placed once, top seeds apart, quadrants and dojo spread', () => {
  for (let n = 2; n <= 16; n++) {
    for (const seeds of [0, Math.min(4, n)]) {
      const comps = entrants(n, seeds);
      const placed = placeIndividualsForSingleElim([...comps].reverse(), nodesFor(n));
      assert.equal(placed.length, n, `${n}`);
      assert.deepEqual(new Set(placed), new Set(comps), `${n}: a permutation`);
      if (!seeds) continue;
      const info = singleElimSlotInfo(n, nodesFor(n));
      const pos = s => placed.findIndex(c => c.seed === String(s)) + 1;
      assert.equal(placed[0].seed, '1', `${n}: seed 1 at the top`);
      if (n < 8) continue;
      assert.deepEqual([1, 2, 3, 4].map(s => info[pos(s)].quadrant), [0, 3, 2, 1], `${n}: seeds in their quadrants`);
      assert.notEqual(info[pos(1)].half, info[pos(2)].half, `${n}: seeds 1 and 2 in opposite halves`);
      for (let s = 1; s <= 4; s++) assert.ok(!placed[(info[pos(s)].opponent || 0) - 1]?.seed, `${n}: seed ${s} does not open against a seed`);
    }
  }
  const one = entrants(1); assert.equal(placeIndividualsForSingleElim(one, []), one, '0–1 entrants: unchanged');
  // Same-club entrants (Aiea and Waipahu count as one) are kept apart in the first round when possible.
  const two = placeIndividualsForSingleElim(entrants(8).map(c => ({ ...c, dojo: c.name <= 'P04' ? 'Aiea' : 'Waipahu Kendo' })), nodesFor(8));
  const four = placeIndividualsForSingleElim(entrants(8).map((c, i) => ({ ...c, dojo: i % 2 ? 'X' : 'Y' })), nodesFor(8));
  assert.equal(two.length, 8);
  assert.ok([0, 2, 4, 6].every(i => four[i].dojo !== four[i + 1].dojo), 'two clubs of four: every first-round pair mixed');
});

test('nodes and Match Objects: shape per size, field order, courts (single and split)', () => {
  for (let n = 2; n <= 16; n++) {
    const { nodes, matches } = buildIndividualSingleElimMatches('Open', nodesFor(n), 'A');
    // 5 and 6 keep a node with an empty bye slot (SF1 / SF2); otherwise one node per bout.
    assert.equal(nodes.length, n === 5 || n === 6 ? n : n - 1, `${n}: node count`);
    assert.equal(nodes.at(-1).id, 'F');
    assert.deepEqual(nodes.map(x => x.winner), nodes.map(() => null));
    assert.deepEqual(Object.keys(nodes[0]), ['id', 'round', 'court', 'left', 'right', 'slot', 'winner']);
    assert.deepEqual(matches.map(m => m.elimNodeId), nodes.map(x => x.id));
    for (const m of matches) assert.deepEqual(Object.keys(m), MATCH_KEYS);
    assert.ok(matches.every(m => m.court === 'A' && !m.ready && m.white === '' && m.origin === 'TEMPLATE'));
    const split = buildIndividualSingleElimMatches('Open', nodesFor(n), 'split');
    assert.deepEqual(split.matches.map(m => m.court), split.nodes.map(x => (x.round === 'Final' ? 'A' : x.court)), `${n}: split courts`);
    assert.ok(buildIndividualSingleElimMatches('Open', nodesFor(n), 'B').matches.every(m => m.court === 'B'));
  }
  const t = nodesFor(4), built = buildIndividualSingleElimMatches('Open', t, 'A');
  built.nodes[0].winner = { name: 'x', dojo: '' };
  assert.equal(t[0].winner, null, 'template nodes are copied');
});

test('advancement to the Final: byes (incl. empty bye slot for 5–6), labels, placements', () => {
  for (let n = 2; n <= 16; n++) {
    for (const mode of ['A', 'split']) {
      const comps = entrants(n);
      const { nodes, matches } = buildIndividualSingleElimMatches('Open', nodesFor(n), mode);
      const sync = () => apply(nodes, matches, syncIndividualSingleElim(nodes, matches, comps, mode));
      sync();
      const byeNodes = nodes.filter(x => !x.left || !x.right);
      for (const node of byeNodes) {
        const m = matches.find(x => x.elimNodeId === node.id);
        assert.equal(m.ready, false, `${n} ${node.id}: a bye bout is never ready`);
        if (!(node.left || node.right).ref) assert.ok(node.winner, `${n} ${node.id}: entrant with a bye advances at once`);
      }
      const finalNode = nodes.at(-1);
      if (finalNode.left?.ref && !nodes.find(x => x.id === finalNode.left.ref).winner) {
        assert.equal(sideLabelGeneric(finalNode.left, comps, nodes), `Winner ${finalNode.left.ref}`);
      }
      let guard = 0;
      while (!matches.at(-1).done && guard++ < 40) {
        const m = matches.find(x => x.ready && !x.done);
        assert.ok(m, `${n} ${mode}: a ready bout until the Final is done`);
        assert.ok(m.red && m.white);
        Object.assign(m, { rp: ['M'], wp: [], done: true });
        sync();
        const node = nodes.find(x => x.id === m.elimNodeId);
        assert.deepEqual(node.winner, { name: m.red, dojo: m.rdojo });
      }
      const final = matches.at(-1);
      assert.equal(final.position, 'Final');
      assert.equal(final.court, 'A', 'Final on court A');
      assert.equal(sideLabelGeneric(finalNode.left, comps, nodes), final.red);
      const places = individualPlacements(matches, null);
      assert.equal(places[0].name, final.red);
      assert.equal(places[1].name, final.white);
      assert.equal(places.length, 2 + matches.filter(m => m.position === 'Semifinal' && m.done).length);
      assert.deepEqual(syncIndividualSingleElim(nodes, matches, comps, mode).winners, [], 'stable once played');
    }
  }
  // 5 players: SF1's White slot is empty (bye); its Red is fed by QF1 and waits for it.
  const comps = entrants(5), { nodes, matches } = buildIndividualSingleElimMatches('Open', nodesFor(5), 'A');
  apply(nodes, matches, syncIndividualSingleElim(nodes, matches, comps, 'A'));
  const sf1 = nodes.find(x => x.id === 'SF1');
  assert.equal(sf1.right, null);
  assert.equal(sf1.winner, null, 'waits for QF1');
  const sf1m = matches.find(m => m.elimNodeId === 'SF1');
  assert.deepEqual([sf1m.red, sf1m.white, sf1m.ready, sf1m.position], ['', '', false, 'Semifinal']);
  assert.equal(sideLabelGeneric(sf1.left, comps, nodes), 'Winner QF1');
  assert.equal(sideLabelGeneric(sf1.right, comps, nodes), 'BYE');
  assert.equal(sideLabelGeneric({ team: 9 }, comps, nodes), 'Entry 9');
  assert.equal(sideLabelGeneric({}, comps, nodes), 'TBD');
  assert.equal(indivSide({ team: 1 }, [null], nodes), null, 'no-show slot');
  // Hikiwake does not advance; a missing Match Object is reported.
  const qf1 = matches.find(m => m.elimNodeId === 'QF1');
  Object.assign(qf1, { done: true, wp: [], rp: [] });
  const plan = syncIndividualSingleElim(nodes, matches.filter(m => m.elimNodeId !== 'F'), comps, 'A');
  assert.ok(!plan.winners.some(w => nodes[w.index].id === 'QF1'));
  assert.deepEqual([...new Set(plan.missing)], ['F']);
});

test('placement, build and advancement equal the pre-move legacy code on golden single-elimination scenarios', t => {
  const OLD = '8a6ed29';
  const oldFiles = ['06-engine-single-elim.js', '32-split-court-templates.js'].map(f => gitShow(OLD, `app/js/${f}`));
  if (oldFiles.includes(null)) return t.skip(`${OLD} not in this clone`);
  const oldSrc = oldFiles.join('\n');
  const MOVED = ['placeIndividualsForSingleElim', 'singleElimSlotInfo', 'chooseBestSeedSlot', 'protectedSeedQuadrant', 'singleElimBracketSize',
    'buildIndividualSingleElimMatches', 'indivSide', 'syncIndividualSingleElim', 'maybeAdvanceIndividualSingleElim', 'sideLabelGeneric',
    'specificMatchSideLabel', 'singleElimOrderMap', 'sortIndividualSingleElimMatches'];
  const SHARED = ['T', 'W', 'N', 'teamBracketNodesForCount', 'clubGroup', 'winnerOf', 'individualLogicalMatchKey', 'enforceUniqueIndividualMatches', 'singleElimMatchCompare'];
  // The pre-move code writes a plain `state` in place; the current code runs on a real store (tests/lib/vm-store.mjs).
  const load = (src, inStore) => {
    const raw = { console: { error() {} } };
    if (inStore) raw.vs = vmStore(raw); else { raw.state = null; plainSelectors(raw); }
    const ctx = vm.createContext(raw);
    const tplConst = src === oldSrc ? oldSrc.slice(oldSrc.indexOf('const BRACKET_SLOT_TEMPLATES'), oldSrc.indexOf('};') + 2) : '';
    const code = `${engine}\n${drawHelpers}\n${matchWritesSource}\n${tplConst}\n${SHARED.map(n => extractFunction(html, n)).join('\n')}\n${MOVED.map(n => extractFunction(src, n)).join('\n')}`;
    vm.runInContext(inStore ? withDependencies(html, code, { exclude: Object.keys(raw) }) : code, ctx);
    return ctx;
  };
  const legacy = load(oldSrc, false), current = load(html, true);
  assert.ok(!/KSMEngine/.test(extractFunction(oldSrc, 'syncIndividualSingleElim')), 'old code is pre-move');
  assert.ok(/KSMEngine\.syncIndividualSingleElim/.test(extractFunction(html, 'syncIndividualSingleElim')), 'current code delegates');
  const dir = new URL('../golden/engine/', import.meta.url);
  let scenarios = 0, steps = 0;
  for (const file of fs.readdirSync(dir).filter(f => /^se-/.test(f)).sort()) {
    const g = JSON.parse(fs.readFileSync(new URL(file, dir), 'utf8'));
    for (const d of g.setup) {
      const played = (g.final?.[d.name]?.matches || []).filter(m => m.singleElim && m.done);
      for (const court of new Set([d.court || 'A', 'split', 'B'])) {
        const run = ctx => {
          const init = { singleElimNodes: {}, singleElimComps: {}, allMatches: {}, divisionCourts: { [d.name]: court }, currentDivision: d.name };
          if (ctx.vs) ctx.vs.load(init); else ctx.state = init;
          const mut = fn => (ctx.vs ? ctx.vs.edit(fn) : fn(ctx.state)); // a copy edited and loaded on the store, in place on the plain state
          const div = d.name, res = [];
          // The current builder puts the nodes in a draft for the caller's action (#15 PR 12b); the old one wrote them.
          const build = list => { if (ctx.buildIndividualSingleElimMatches.length < 3) return ctx.buildIndividualSingleElimMatches(div, list);
            const draft = {}, out = ctx.buildIndividualSingleElimMatches(div, list, draft); mut(st => { st.singleElimNodes[div] = draft.singleElimNodes; }); return out; };
          const comps = d.entrants.filter(e => e.status !== 'No-show').map(e => ({ ...e, division: div }));
          const ordered = ctx.placeIndividualsForSingleElim(comps);
          mut(st => { st.singleElimComps[div] = ordered; });
          const first = build(ordered);
          mut(st => { st.allMatches[div] = first; });
          const snap = () => { const st = ctx.state; res.push(JSON.stringify(st.allMatches[div]), JSON.stringify(st.singleElimNodes[div]),
            JSON.stringify(st.allMatches[div].map(m => [ctx.specificMatchSideLabel(m, 'white'), ctx.specificMatchSideLabel(m, 'red')])),
            JSON.stringify(Object.values(ctx.singleElimSlotInfo(ordered.length)))); };
          snap();
          for (const p of played) {
            const at = ctx.state.allMatches[div].findIndex(x => x.elimNodeId === p.node);
            if (at < 0) continue;
            mut(st => { Object.assign(st.allMatches[div][at], { wp: p.wp || [], rp: p.rp || [], done: true }); });
            ctx.maybeAdvanceIndividualSingleElim(ctx.state.allMatches[div][at]); snap();
          }
          // A no-show after the draw rebuilds with an empty slot.
          const rebuilt = build(ordered.map((c, i) => (i === ordered.length - 1 ? null : c)));
          mut(st => { st.allMatches[div] = rebuilt; }); snap();
          return res;
        };
        const a = run(legacy), b = run(current);
        assert.deepEqual(b, a, `${file} ${d.name} @${court}`);
        scenarios++; steps += a.length;
      }
    }
  }
  assert.ok(scenarios >= 40 && steps > 500, `scenarios: ${scenarios}, snapshots: ${steps}`);
});

// ---- Pending places "Winner of <division>" (#13 PR 3): {name:'', dojo:'', winnerOf:<division key>} -------------
// The new names are read from the module namespace, so the tests above run without them.

const pending = winnerOfDiv => ({ name: '', dojo: '', winnerOf: winnerOfDiv });
const person = (name, extra = {}) => ({ name, dojo: `${name} Dojo`, ...extra });
const clone = v => JSON.parse(JSON.stringify(v));
/** A synced bracket for `comps`: its nodes, its matches and `sync()`. */
function drawn(comps) {
  const { nodes, matches } = buildIndividualSingleElimMatches('Champions', nodesFor(comps.length), 'A');
  const sync = () => apply(nodes, matches, syncIndividualSingleElim(nodes, matches, comps, 'A'));
  sync();
  return { nodes, matches, sync, at: id => ({ match: matches.find(m => m.elimNodeId === id), node: nodes.find(n => n.id === id) }) };
}
const sides = m => [m.red, m.rdojo, m.white, m.wdojo, m.ready];

test('pending places: isPendingPlace and hasWinnerSlots; the engine index exports the four names', () => {
  assert.equal(typeof singleElim.isPendingPlace, 'function', 'isPendingPlace is exported');
  assert.equal(singleElim.isPendingPlace(pending('Open')), true);
  for (const x of [null, undefined, person('Ari'), person('Ari', { winnerOf: 'Open' }), { name: '', dojo: '' }]) assert.equal(!!singleElim.isPendingPlace(x), false, JSON.stringify(x));
  assert.equal(singleElim.hasWinnerSlots([person('Ari'), pending('Open')]), true);
  assert.equal(singleElim.hasWinnerSlots([person('Ari', { winnerOf: 'Open' }), person('Bo')]), true, 'a filled slot is still one');
  assert.equal(!!singleElim.hasWinnerSlots([person('Ari'), null]), false);
  assert.equal(!!singleElim.hasWinnerSlots(undefined), false);
  for (const name of ['isPendingPlace', 'hasWinnerSlots', 'fillWinnerSlots', 'pendingMatchSideLabel']) assert.equal(typeof engineIndex[name], 'function', `engine index: ${name}`);
});

test('pending places are never a bye and never ready: against a known player, another pending place, a No Show', () => {
  const cases = [
    ['pending vs known', [pending('Open'), person('Bo')], ['', '', 'Bo', 'Bo Dojo', false]],
    ['known vs pending', [person('Ari'), pending('Open')], ['Ari', 'Ari Dojo', '', '', false]],
    ['two pending', [pending('Open'), pending('Women')], ['', '', '', '', false]],
    ['pending vs No Show', [pending('Open'), null], ['', '', '', '', false]],
    ['No Show vs pending', [null, pending('Open')], ['', '', '', '', false]],
  ];
  for (const [what, comps, want] of cases) {
    const b = drawn(comps), { match, node } = b.at('F');
    assert.deepEqual(sides(match), want, what);
    assert.equal(node.winner, null, `${what}: nobody advances`);
    assert.deepEqual(syncIndividualSingleElim(b.nodes, b.matches, comps, 'A').winners, [], `${what}: stable`);
  }
});

test('pending places in a later round, reached through a feeder', () => {
  // Three places: SF1 is places 1 and 2, the Final is its winner against place 3.
  const late = drawn([person('Ari'), person('Bo'), pending('Open')]);
  assert.equal(late.at('SF1').match.ready, true);
  Object.assign(late.at('SF1').match, { rp: ['M'], done: true });
  late.sync();
  assert.deepEqual(sides(late.at('F').match), ['Ari', 'Ari Dojo', '', '', false], 'the winner of SF1 waits for the pending place');
  assert.equal(late.at('F').node.winner, null);
  // A No Show's bye feeds the Final: the player advances to it and waits there.
  const byed = drawn([person('Ari'), null, pending('Open')]);
  assert.equal(byed.at('SF1').node.winner?.name, 'Ari');
  assert.deepEqual(sides(byed.at('F').match), ['Ari', 'Ari Dojo', '', '', false]);
  assert.equal(byed.at('F').node.winner, null);
  // The pending place is in the feeder: the known place 3 does not advance past it.
  const early = drawn([pending('Open'), person('Bo'), person('Cy')]);
  assert.deepEqual(sides(early.at('SF1').match), ['', '', 'Bo', 'Bo Dojo', false]);
  assert.deepEqual(sides(early.at('F').match), ['', '', 'Cy', 'Cy Dojo', false]);
  assert.equal(early.at('SF1').node.winner, null);
  assert.equal(early.at('F').node.winner, null);
});

const decided = (name, dojo = `${name} Dojo`) => ({ complete: true, winner: { name, dojo } });
/** fillWinnerSlots() on the bracket nodes for `comps` (red is a node's left side, white its right). */
const fill = (comps, matches, results) => singleElim.fillWinnerSlots(comps, matches, results, nodesFor(comps.length));
const bout = (red, white, extra = {}) => ({ singleElim: true, elimNodeId: 'F', red, rdojo: red && `${red} Dojo`, white, wdojo: white && `${white} Dojo`, done: false, wp: [], rp: [], ...extra });

test('fillWinnerSlots: a decided source fills its place and keeps winnerOf; nothing to do returns the same list', () => {
  const comps = [pending('Open'), pending('Women'), person('Cy')], before = clone(comps), matches = [bout('', '')];
  assert.equal(fill(comps, matches, {}), comps, 'no result');
  assert.equal(fill(comps, matches, { Open: { complete: false } }), comps, 'undecided');
  const out = fill(comps, matches, { Open: decided('Ari'), Women: { complete: false } });
  assert.deepEqual(out, [{ name: 'Ari', dojo: 'Ari Dojo', winnerOf: 'Open' }, pending('Women'), person('Cy')]);
  assert.deepEqual(comps, before, 'the input is not changed');
  assert.equal(fill(out, matches, { Open: decided('Ari') }), out, 'already filled');
  const plain = [person('Ari'), null, person('Cy')];
  assert.equal(fill(plain, matches, { Open: decided('Bo') }), plain, 'no slots');
});

test('fillWinnerSlots: reopened or corrected before the start empties or changes the place', () => {
  const filled = [person('Ari', { winnerOf: 'Open' }), person('Cy')], matches = [bout('Ari', 'Cy')];
  assert.deepEqual(fill(filled, matches, { Open: { complete: false } }), [pending('Open'), person('Cy')]);
  assert.deepEqual(fill(filled, matches, {}), [pending('Open'), person('Cy')]);
  assert.deepEqual(fill(filled, matches, { Open: decided('Bo') }), [person('Bo', { winnerOf: 'Open' }), person('Cy')]);
});

test('fillWinnerSlots: a started match naming the entrant leaves its place as it is', () => {
  const ari = person('Ari', { winnerOf: 'Open' }), zed = person('Zed'), filled = [ari, person('Bo', { winnerOf: 'Women' })];
  for (const [what, started] of [['a point', { wp: ['M'] }], ['the other side\'s point', { rp: ['K'] }], ['a hansoku', { wt: 1 }], ['finished', { done: true, rp: ['M'] }]]) {
    for (const comps of [[ari, zed], [zed, ari]]) {
      const matches = [bout(comps[0].name, comps[1].name, started)];
      assert.equal(fill(comps, matches, { Open: decided('Cy') }), comps, `${what}, corrected`);
      assert.equal(fill(comps, matches, { Open: { complete: false } }), comps, `${what}, reopened`);
    }
    // Another place, whose entrant is in no started match, still follows its source.
    const out = fill(filled, [bout('Ari', 'Zed', started)], { Open: decided('Cy'), Women: decided('Dee') });
    assert.deepEqual(out.map(c => c.name), ['Ari', 'Dee'], `${what}: only the started entrant is held`);
  }
});

test('fillWinnerSlots: the lock is by bracket place, not by name', () => {
  // One person in two places, no dojo: only the place whose own match has started is held.
  const aki = winnerOfDiv => ({ name: 'Aki', dojo: '', winnerOf: winnerOfDiv });
  const comps = [aki('Open'), { name: 'Bo', dojo: '' }, aki('Women')];
  const matches = [bout('Aki', 'Bo', { elimNodeId: 'SF1', rp: ['M'] }), bout('', 'Aki')];
  assert.deepEqual(fill(comps, matches, { Open: decided('Cy'), Women: decided('Dee') }), [comps[0], comps[1], person('Dee', { winnerOf: 'Women' })]);
  // The same two people the other way round: the Final's place has started, SF1's has not.
  const late = [bout('Aki', 'Bo', { elimNodeId: 'SF1' }), bout('Zed', 'Aki', { rp: ['M'] })];
  assert.deepEqual(fill(comps, late, { Open: decided('Cy'), Women: decided('Dee') }), [person('Cy', { winnerOf: 'Open' }), comps[1], comps[2]]);
  // In the same match, on the other side: a started match of two people of one name holds both.
  const pair = [aki('Open'), aki('Women')];
  assert.equal(fill(pair, [bout('Aki', 'Aki', { wp: ['M'] })], {}), pair);
});

test('fillWinnerSlots: the lock follows the place through a bye and through a win', () => {
  // A bye: SF1 is never played, the Final has started.
  const byed = [person('Ari', { winnerOf: 'Open' }), null, person('Cy')];
  const final = bout('Ari', 'Cy', { rp: ['M'] });
  assert.equal(fill(byed, [bout('', '', { elimNodeId: 'SF1' }), final], { Open: decided('Dee') }), byed, 'bye, corrected');
  assert.equal(fill(byed, [bout('', '', { elimNodeId: 'SF1' }), final], {}), byed, 'bye, reopened');
  assert.equal(fill(byed, [bout('', '', { elimNodeId: 'SF1' }), bout('Ari', 'Cy')], { Open: decided('Dee') })[0].name, 'Dee', 'bye, the Final not started');
  // A win: held by SF1, and by the Final alone as well.
  const won = [person('Ari', { winnerOf: 'Open' }), person('Bo'), person('Cy')];
  assert.equal(fill(won, [bout('Ari', 'Bo', { elimNodeId: 'SF1', rp: ['M'], done: true }), bout('Ari', 'Cy')], {}), won, 'won SF1');
  assert.equal(fill(won, [bout('Ari', 'Bo', { elimNodeId: 'SF1' }), final], {}), won, 'only the Final has points');
});

test('labels: a pending side reads "Winner of <division>"; pendingMatchSideLabel is empty for everything else', () => {
  const comps = [pending('Open'), person('Bo'), pending('Women Kyu')], b = drawn(comps), { nodes } = b;
  const sf = b.at('SF1'), final = b.at('F');
  assert.equal(sideLabelGeneric(sf.node.left, comps, nodes), 'Winner of Open');
  assert.equal(sideLabelGeneric(sf.node.right, comps, nodes), 'Bo');
  assert.equal(sideLabelGeneric(final.node.right, comps, nodes), 'Winner of Women Kyu');
  // red is the node's left side, white its right.
  const label = (m, side) => singleElim.pendingMatchSideLabel(m, side, comps, nodes);
  assert.equal(label(sf.match, 'red'), 'Winner of Open');
  assert.equal(label(sf.match, 'white'), '', 'a known player');
  assert.equal(label(final.match, 'white'), 'Winner of Women Kyu');
  assert.equal(label(final.match, 'red'), '', 'fed by a match, not a pending place');
  assert.equal(label({ ...sf.match, elimNodeId: 'nope' }, 'red'), '', 'no node');
  assert.equal(label({ division: 'Champions', white: '', red: '' }, 'red'), '', 'not a bracket match');
  const filled = [person('Ari', { winnerOf: 'Open' }), comps[1], comps[2]];
  assert.equal(singleElim.pendingMatchSideLabel(sf.match, 'red', filled, nodes), '', 'filled');
  assert.equal(sideLabelGeneric(sf.node.left, filled, nodes), 'Ari');
});

test('brackets without pending places: the same plan and labels as before', () => {
  const comps = [person('Ari'), person('Bo')], { nodes, matches } = buildIndividualSingleElimMatches('Open', nodesFor(2), 'A');
  assert.deepEqual(syncIndividualSingleElim(nodes, matches, comps, 'A'), {
    winners: [], missing: [],
    updates: [{ index: 0, set: { position: 'Final', court: 'A', bracketSlot: 0, red: 'Ari', rdojo: 'Ari Dojo', white: 'Bo', wdojo: 'Bo Dojo', ready: true } }],
  });
  assert.equal(sideLabelGeneric({ team: 1 }, comps, nodes), 'Ari');
  assert.equal(sideLabelGeneric({ team: 3 }, comps, nodes), 'Entry 3');
});

// ---- #210 PR 2: a grand champion bracket drawn before its sources are decided -----------------------------------

const GC = 'gc:1';
const gcDraw = competitors => {
  const plan = generateDivision({ division: GC, competitors, teams: [], divisionType: 'Single Elimination', courtMode: 'A', settings: readSettings({}), keepOrder: true });
  if (!plan) return null;
  const nodes = plan.singleElimNodes.map(n => ({ ...n })), matches = plan.matches.map(m => ({ ...m }));
  apply(nodes, matches, syncIndividualSingleElim(nodes, matches, plan.singleElimComps, 'A'));
  return { comps: plan.singleElimComps, nodes, matches };
};
const winners = n => Array.from({ length: n }, (_, i) => ({ name: `W${i + 1}`, dojo: DOJOS[i % 4] }));
const sourcesOf = n => Array.from({ length: n }, (_, i) => `Division ${i + 1}`);
/** The draw with no source decided, made the way the app makes it (the plan's entrants). */
function pendingDraw(n) {
  const sources = sourcesOf(n), row = { ...newGrandChampion(GC, 0, sources) };
  const plan = grandChampionPlan(row, grandChampionEntrants(row, {}), {});
  assert.equal(plan.kind, 'draw', `${n}: drawn with nothing decided`);
  const s = gcDraw(grandChampionCompetitors(GC, plan.entrants));
  assert.ok(s, `${n}: the generator takes places`);
  assert.deepEqual(s.comps.map(c => [c.name, c.winnerOf]), sources.map(x => ['', x]), `${n}`);
  return { sources, s };
}

test('the byes of a grand champion bracket depend on the number of sources, not on who is known (2-9)', () => {
  for (let n = 2; n <= 9; n++) {
    const { s } = pendingDraw(n), today = gcDraw(grandChampionCompetitors(GC, winners(n)));
    assert.deepEqual(s.nodes.map(x => [x.id, x.left, x.right]), today.nodes.map(x => [x.id, x.left, x.right]), `${n}`);
    assert.ok(s.nodes.every(x => !x.winner), `${n}: nobody advances`);
  }
});

test('filled in any order, a grand champion bracket is today\'s draw apart from winnerOf (2-9 sources)', () => {
  for (let n = 2; n <= 9; n++) {
    const today = gcDraw(grandChampionCompetitors(GC, winners(n)));
    const orders = [[...Array(n).keys()], [...Array(n).keys()].reverse(), [...Array(n).keys()].sort((a, b) => ((a * 7 + 3) % 11) - ((b * 7 + 3) % 11))];
    for (const order of orders) {
      const { sources, s } = pendingDraw(n), results = {};
      let comps = s.comps;
      for (const i of order) {
        results[sources[i]] = { complete: true, winner: winners(n)[i] };
        comps = singleElim.fillWinnerSlots(comps, s.matches, results, s.nodes);
        s.nodes.forEach(x => { x.winner = null; });
        apply(s.nodes, s.matches, syncIndividualSingleElim(s.nodes, s.matches, comps, 'A'));
      }
      assert.deepEqual(comps.map(c => { const { winnerOf, ...rest } = c; return rest; }), today.comps, `${n} ${order}: entrants`);
      assert.deepEqual(s.nodes, today.nodes, `${n} ${order}: nodes`);
      assert.deepEqual(s.matches, today.matches, `${n} ${order}: matches`);
    }
  }
});

// ---- movedFusenBouts() (#307) ----
const FF = ['F', 'F'];
/** A bracket of `n` winners with `play(set)` results on it: set(node, points of white, points of red); sides follow after each. */
function playedDraw(n, results) {
  const s = gcDraw(grandChampionCompetitors(GC, winners(n)));
  const at = id => s.matches.find(m => m.elimNodeId === id);
  const fill = () => { s.nodes.forEach(x => { x.winner = null; }); apply(s.nodes, s.matches, syncIndividualSingleElim(s.nodes, s.matches, s.comps, 'A')); };
  fill();
  for (const [id, wp, rp] of results) { Object.assign(at(id), { wp, rp, wt: 0, rt: 0, done: true }); fill(); }
  const draw = () => ({ matches: s.matches, singleElimComps: s.comps, singleElimNodes: s.nodes });
  const player = (id, side) => ({ name: at(id)[side], dojo: at(id)[side === 'white' ? 'wdojo' : 'rdojo'] });
  const moved = withdrawn => singleElim.movedFusenBouts(draw(), withdrawn).map(i => s.matches[i].elimNodeId);
  return { at, draw, player, moved };
}
/** Three winners: SF1 won by White, and the Final lost F F by the player who waited there. */
function withdrawnFinal() {
  const first = playedDraw(3, [['SF1', ['M', 'K'], []]]), semi = first.at('SF1');
  const waiting = first.at('F').white === semi.white ? 'red' : 'white';
  const d = playedDraw(3, [['SF1', ['M', 'K'], []], ['F', waiting === 'red' ? FF : [], waiting === 'red' ? [] : FF]]);
  return { ...d, waiting, other: waiting === 'red' ? 'white' : 'red', out: [d.player('F', waiting)] };
}

test('movedFusenBouts: a withdrawal\'s F F stays while the bracket sends the same opponent', () => {
  const { moved, out } = withdrawnFinal();
  assert.deepEqual(moved(out), []);
  assert.deepEqual(moved([]), []);
});

test('movedFusenBouts: the opponent is missing, or another player won the bout before', () => {
  const { at, moved, out, other } = withdrawnFinal();
  Object.assign(at('SF1'), { done: false, wp: ['M'] });
  assert.deepEqual(moved(out), ['F'], 'undone, the old name still there');
  Object.assign(at('F'), { [other]: '', [other === 'white' ? 'wdojo' : 'rdojo']: '' });
  assert.deepEqual(moved(out), ['F'], 'undone, an empty side');
  Object.assign(at('SF1'), { done: true, wp: [], rp: ['M', 'K'] });
  assert.deepEqual(moved(out), ['F'], 'won by the other player');
});

test('movedFusenBouts: the withdrawn player did not get there', () => {
  // The winner of the first bout withdrew before the Final; then that bout is undone, or won by the other player.
  const { at, player, waiting, other, ...d } = withdrawnFinal(), out = [player('F', other)];
  const [won, lost] = waiting === 'white' ? ['wp', 'rp'] : ['rp', 'wp'];
  Object.assign(at('F'), { [won]: FF, [lost]: [] });
  assert.deepEqual(d.moved(out), []);
  Object.assign(at('SF1'), { done: false, wp: ['M'] });
  assert.deepEqual(d.moved(out), ['F'], 'undone');
  const was = { ...at('F') };
  Object.assign(at('F'), { [other]: '', [other === 'white' ? 'wdojo' : 'rdojo']: '' });
  assert.deepEqual(d.moved(out), ['F'], 'undone, an empty side');
  assert.deepEqual(d.moved([{ name: 'Nobody', dojo: '' }]), [], 'another player withdrew');
  Object.assign(at('F'), was);
  Object.assign(at('SF1'), { done: true, wp: [], rp: ['M', 'K'] });
  assert.deepEqual(d.moved(out), ['F'], 'won by the other player');
});

test('movedFusenBouts: only an F F the withdrawn player lost', () => {
  const { at, player, moved, out, waiting, other } = withdrawnFinal();
  Object.assign(at('SF1'), { wp: [], rp: ['M', 'K'] });
  const [won, lost] = other === 'white' ? ['wp', 'rp'] : ['rp', 'wp'];
  assert.deepEqual(moved([]), [], 'nobody withdrew: recorded by hand');
  assert.deepEqual(moved([player('F', other)]), [], 'the winner of the F F');
  assert.deepEqual(moved([{ ...player('F', waiting), dojo: 'Elsewhere' }]), [], 'another person of that name');
  for (const change of [{ [won]: ['M', 'K'] }, { [won]: ['F'] }, { [lost]: ['M'] }, { wt: 1 }, { rt: 1 }, { done: false }]) {
    const was = { ...at('F') };
    Object.assign(at('F'), change);
    assert.deepEqual(moved(out), [], JSON.stringify(change));
    Object.assign(at('F'), was);
  }
  assert.deepEqual(moved(out), ['F']);
});

test('movedFusenBouts: a later F F that depended on a moved one is moved too; nothing given is changed', () => {
  // Five or more winners: one bout feeds the next. Two players withdraw on the way of the winner of the first bout.
  const start = playedDraw(8, []), nodes = start.draw().singleElimNodes, final = nodes.find(n => n.id === 'F');
  const semi = nodes.find(n => n.id === final.left.ref), quarter = nodes.find(n => n.id === semi.left.ref), next = nodes.find(n => n.id === semi.right.ref);
  const otherSemi = nodes.find(n => n.id === final.right.ref);
  const others = [otherSemi.left.ref, otherSemi.right.ref, otherSemi.id];
  const d = playedDraw(8, [[next.id, ['M', 'M'], []], ...others.map(id => [id, ['M', 'M'], []]), [quarter.id, ['M', 'M'], []], [semi.id, [], FF], [final.id, [], FF]]);
  const out = [d.player(semi.id, 'white'), d.player(final.id, 'white')];
  assert.deepEqual(d.moved(out), []);
  Object.assign(d.at(quarter.id), { done: false, wp: ['M'] });
  const before = JSON.stringify(d.draw());
  assert.deepEqual(d.moved(out).sort(), [semi.id, final.id].sort());
  assert.equal(JSON.stringify(d.draw()), before);
});

test('movedFusenBouts: a pool of winners has no bout before it', () => {
  assert.deepEqual(singleElim.movedFusenBouts({ matches: [{ white: 'A', red: '', wdojo: '', rdojo: '', done: true, wp: [], rp: FF }], pools: [] }, [{ name: 'A', dojo: '' }]), []);
});
