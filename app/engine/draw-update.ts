// Updating a round robin's draw when people were added or removed (#213), without drawing it again.
// Pure: it reads the pools as they are and the division's eligible people, and returns the choices
// the director can pick from (each a full list of pools, or null for "Draw again"). Nothing is applied here.
import { clubGroup, type PoolEntrant } from './pools.ts';
import { championshipFitsPools, championshipTemplateForPools } from './championship.ts';
import { chooseBestSeedSlot, protectedSeedQuadrant, singleElimBracketSize, singleElimCourtFor, singleElimSlotInfo } from './single-elim.ts';
import type { SingleElimEntrant, SingleElimTemplateNode } from './single-elim.ts';
import { teamBracketNodesForCount } from './teams.ts';

export interface UpdatePool { label: string; size: number; players: PoolEntrant[] }

export interface DrawUpdateOption {
  id: string;
  label: string;
  /** What this choice changes, one plain sentence each. */
  changes: string[];
  /** The pools to draw from, in order; null = draw the division again from scratch. */
  pools: UpdatePool[] | null;
  recommended?: boolean;
  /** Shown under the option (Draw again: players may land in other pools). */
  warning?: string;
}

export interface DrawUpdatePlan {
  /** False when nobody was added or removed (the usual "Regenerate" confirm applies). */
  changed: boolean;
  added: string[];
  removed: string[];
  options: DrawUpdateOption[];
}

const SMALL = 3;

function clonePools(pools: readonly UpdatePool[]): UpdatePool[] {
  return pools.map(p => ({ label: p.label, size: p.players.length, players: [...p.players] }));
}

function relabel(pools: UpdatePool[]): UpdatePool[] {
  return pools.map((p, i) => ({ label: String.fromCharCode(65 + i), size: p.players.length, players: p.players }));
}

/** The pool a new person goes to: fewest dojo-mates, then the least full, then the lowest label (as the draw does). */
function bestPoolFor(pools: readonly UpdatePool[], who: PoolEntrant): UpdatePool | undefined {
  const g = clubGroup(who.dojo);
  const open = pools.some(p => p.players.length < 5) ? pools.filter(p => p.players.length < 5) : [...pools];
  return [...open].sort((a, b) => {
    const sa = a.players.filter(x => clubGroup(x.dojo) === g).length, sb = b.players.filter(x => clubGroup(x.dojo) === g).length;
    return sa - sb || a.players.length - b.players.length || a.label.localeCompare(b.label);
  })[0];
}

const seedRank = (c: PoolEntrant): number => parseInt(String(c.seed)) || 999;
const sizes = (pools: readonly UpdatePool[]): number[] => pools.map(p => p.players.length);
const names = (xs: readonly string[]): string => xs.join(', ');
const people = (n: number): string => (n === 1 ? '1 person' : `${n} people`);

/** A line about the championship when the new pools change its size. */
function championshipLine(before: readonly UpdatePool[], after: readonly UpdatePool[]): string | null {
  const b = championshipTemplateForPools(sizes(before)).length, a = championshipTemplateForPools(sizes(after)).length;
  if (b === a) return null;
  if (!b) return 'A championship round is added.';
  if (!a) return 'The championship round is removed (one pool is left, and its standings give the places).';
  return `The championship bracket changes (${b * 2} to ${a * 2} people in its first round).`;
}

/**
 * The choices for updating `current` pools to the `eligible` people. People keep their pool; a new person
 * goes to the pool with the fewest dojo-mates, then the fewest people; a pool left with fewer than 3 can be
 * merged into the others or kept. The last option is always "Draw again".
 */
export function planDrawUpdate(current: readonly UpdatePool[], eligible: readonly PoolEntrant[]): DrawUpdatePlan {
  const byName = new Map<string, PoolEntrant>();
  eligible.forEach(e => { if (!byName.has(e.name)) byName.set(e.name, e); });
  const inDraw = new Set<string>(current.flatMap(p => p.players.map(x => x.name)));
  const removed = [...inDraw].filter(n => !byName.has(n));
  const added = [...byName.keys()].filter(n => !inDraw.has(n)).sort((a, b) => seedRank(byName.get(a)!) - seedRank(byName.get(b)!) || a.localeCompare(b));
  const redraw: DrawUpdateOption = {
    id: 'redraw', label: 'Draw again', pools: null,
    changes: ['Every pool and the match order are built again from the start.'],
    warning: 'People can move to different pools. Use this only if the pools should be fresh.',
  };
  if (!added.length && !removed.length) return { changed: false, added, removed, options: [redraw] };

  // Everyone who stays keeps their pool (their registration row is refreshed: a new dojo or seed counts).
  const base = clonePools(current).map(p => ({ ...p, players: p.players.filter(x => byName.has(x.name)).map(x => byName.get(x.name)!) }));
  const after = byName.size;
  const options: DrawUpdateOption[] = [];
  // A pool is named by a token (its label before the pools are lettered again); finish() writes the final letter.
  const tok = (label: string): string => `\u0001${label}\u0002`;
  const lineFor = (pool: UpdatePool, who: string): string => `${who} goes to Pool ${tok(pool.label)} (${people(pool.players.length)}).`;
  const common: string[] = [];
  if (removed.length) common.push(`${names(removed)} ${removed.length === 1 ? 'is' : 'are'} taken out of the draw.`);

  const place = (pools: UpdatePool[], who: string, into?: UpdatePool): string => {
    const target = into ? pools.find(p => p.label === into.label)! : bestPoolFor(pools, byName.get(who)!)!;
    target.players.push(byName.get(who)!);
    return lineFor(target, who);
  };
  const finish = (pools: UpdatePool[], changes: string[], o: Omit<DrawUpdateOption, 'pools' | 'changes'>): void => {
    const kept = pools.filter(p => p.players.length);
    const letter = new Map(kept.map((p, i) => [p.label, String.fromCharCode(65 + i)]));
    const final = (line: string): string => line.replace(/\u0001(.*?)\u0002/g, (_m, l: string) => letter.get(l) ?? l);
    const champ = championshipLine(current, kept);
    options.push({ ...o, pools: relabel(kept), changes: [...common, ...changes, ...(champ ? [champ] : [])].map(final) });
  };

  if (!base.length || after < 2) {
    options.push(redraw);
    return { changed: true, added, removed, options };
  }

  const grown = clonePools(base), addLines = added.map(n => place(grown, n));
  const small = grown.filter(p => p.players.length < SMALL);
  if (!small.length || grown.length === 1) {
    finish(grown, addLines, { id: 'keep', label: 'Keep the pools and make these changes', recommended: true });
    if (added.length === 1 && !removed.length) {
      const first = grown.find(p => p.players.some(x => x.name === added[0]))!.label;
      for (const alt of clonePools(base).filter(p => p.label !== first)) {
        const pools = clonePools(base), line = place(pools, added[0]!, alt);
        finish(pools, [line], { id: `pool-${alt.label}`, label: `Put ${added[0]} in Pool ${alt.label} instead` });
      }
    }
  } else {
    // A pool fell below 3: merge its people into the others (recommended), or leave it small.
    const merged = clonePools(base), mergeLines = added.map(n => place(merged, n));
    const dissolved = merged.filter(p => p.players.length < SMALL);
    const rest = merged.filter(p => p.players.length >= SMALL);
    if (rest.length) {
      dissolved.forEach(p => p.players.forEach(x => {
        const to = bestPoolFor(rest, x)!;
        to.players.push(x);
        mergeLines.push(`${x.name} moves out of the small pool to Pool ${tok(to.label)}.`);
      }));
      finish(rest, [...mergeLines, `${dissolved.length === 1 ? 'The small pool is' : 'The small pools are'} merged into the others.`], { id: 'merge', label: 'Merge the small pool into the others', recommended: true });
    }
    const note = `Pool ${small.map(p => tok(p.label)).join(', ')} would have ${small.map(p => people(p.players.length)).join(' and ')}.`;
    // Not offered when the championship could never be filled from it: a pool of one, or a third place asked of a pool of two (#317).
    if (championshipFitsPools(sizes(grown.filter(p => p.players.length)))) finish(grown, [...addLines, note], { id: 'keep-small', label: 'Keep it as a small pool', ...(rest.length ? {} : { recommended: true }) });
  }
  options.push(redraw);
  return { changed: true, added, removed, options };
}

// ---- Single-elimination brackets (#213) ---------------------------------------------------------
// The same idea for a bracket: the stored place list (null = empty place) keeps every place, seed and
// quarter. Removing makes a place empty; adding fills an empty place first, else the bracket grows by one
// place at the end (n+1) and nobody else changes place number. Pure; nothing is applied here.

export const BRACKET_MAX_PLACES = 32;

/** The parts of a stored bout the planner reads. */
export interface BracketMatchLike {
  elimNodeId?: string | undefined; court?: string | undefined; done?: boolean | undefined;
  wp?: readonly unknown[] | undefined; rp?: readonly unknown[] | undefined;
}

export interface BracketUpdateCurrent {
  /** The stored place list, place 1 first; null = empty place (a bye). */
  places: readonly (SingleElimEntrant | null)[];
  /** The stored template nodes (for exactly places.length places). */
  nodes: readonly SingleElimTemplateNode[];
  matches: readonly BracketMatchLike[];
  /** The division's court choice ('split' uses each node's court). Default 'split'. */
  courtMode?: string | undefined;
}

export interface BracketUpdateOption extends Omit<DrawUpdateOption, 'pools'> {
  pools: null;
  /** The full new place list (null = empty place); null for "Draw again". */
  places: (SingleElimEntrant | null)[] | null;
  /** Court per node id after the update (a kept match keeps its court; a new node takes the template's). */
  courts: Record<string, string> | null;
}

export interface BracketUpdatePlan extends Omit<DrawUpdatePlan, 'options'> { options: BracketUpdateOption[] }

type FirstMatch = { kind: 'opp'; name: string; round: string; place: number } | { kind: 'bye'; round: string; empty: boolean };

const bracketSeed = (c: SingleElimEntrant): number => parseInt(String(c.seed)) || 999;

/** What a place meets first: a named opponent, or a bye into a later match. */
function firstMatch(p: number, places: readonly (SingleElimEntrant | null)[], nodes: readonly SingleElimTemplateNode[]): FirstMatch | null {
  for (const nd of nodes) {
    const mine = nd.left?.team === p ? 'left' : nd.right?.team === p ? 'right' : null;
    if (!mine) continue;
    const other = mine === 'left' ? nd.right : nd.left;
    const q = other?.team;
    const who = q ? places[q - 1] : null;
    return who && q ? { kind: 'opp', name: who.name, round: nd.round, place: q } : { kind: 'bye', round: nd.round, empty: !!q };
  }
  return null;
}

/** A bye: the opposite place is empty ("in" that match), or the other side is a later match's winner ("into" it). */
const byeText = (f: { round: string; empty: boolean }): string => (f.round === 'Play-in' ? 'a bye past the Play-in' : `a bye ${f.empty ? 'in' : 'into'} the ${f.round}`);

function describe(f: FirstMatch | null): string {
  return !f ? 'has no match' : f.kind === 'opp' ? `plays ${f.name} in the ${f.round}` : `has ${byeText(f)}`;
}

const bracketRedraw = (): BracketUpdateOption => ({
  id: 'redraw', label: 'Draw again', pools: null, places: null, courts: null,
  changes: ['The bracket is drawn again from the start.'],
  warning: 'People can move to other places and other matches. Use this only if the bracket should be fresh.',
});

/**
 * The choices for updating a single-elimination bracket to the `eligible` people, before any bout is played.
 * Everyone who stays keeps their place number; a removed person's place becomes empty; a new person fills an
 * empty place (a seeded one prefers an empty place in their protected quarter), else the bracket grows by one
 * place at the end. A kept match keeps its court. The last option is always "Draw again".
 */
export function planBracketUpdate(current: BracketUpdateCurrent, eligible: readonly SingleElimEntrant[]): BracketUpdatePlan {
  const { places, nodes, matches } = current, courtMode = current.courtMode ?? 'split';
  const byName = new Map<string, SingleElimEntrant>();
  eligible.forEach(e => { if (!byName.has(e.name)) byName.set(e.name, e); });
  const inDraw = new Set<string>(places.filter((x): x is SingleElimEntrant => !!x).map(x => x.name));
  const removed = [...inDraw].filter(n => !byName.has(n));
  const added = [...byName.keys()].filter(n => !inDraw.has(n)).sort((a, b) => bracketSeed(byName.get(a)!) - bracketSeed(byName.get(b)!) || a.localeCompare(b));
  if (!added.length && !removed.length) return { changed: false, added, removed, options: [bracketRedraw()] };

  const started = matches.some(m => m.done || (m.wp?.length ?? 0) > 0 || (m.rp?.length ?? 0) > 0);
  const after = byName.size;
  const stored = places.filter((x): x is SingleElimEntrant => !!x);
  // A list that does not fit its template or names someone twice cannot be updated place by place.
  const odd = new Set(stored.map(x => x.name)).size !== stored.length || nodes.length !== (teamBracketNodesForCount(places.length)?.length ?? -1);
  if (started || odd || after < 2 || after > BRACKET_MAX_PLACES || !places.length) return { changed: true, added, removed, options: [bracketRedraw()] };

  // Stayers keep their place (their registration row is refreshed); a removed person's place is empty.
  const next: (SingleElimEntrant | null)[] = places.map(x => (x && byName.has(x.name) ? byName.get(x.name)! : null));
  const changes: string[] = [];
  const warnings: string[] = [];
  let tpl: readonly SingleElimTemplateNode[] = nodes;
  const placed: { name: string; place: number }[] = [];

  for (const name of added) {
    const who = byName.get(name)!, seed = bracketSeed(who);
    const free = next.map((x, i) => (x ? 0 : i + 1)).filter(Boolean);
    let spot: number | undefined;
    if (free.length) {
      const info = singleElimSlotInfo(next.length, tpl);
      const all = Array.from({ length: next.length }, (_, i) => i + 1);
      if (seed >= 1 && seed <= 4) {
        const q = protectedSeedQuadrant(seed);
        spot = chooseBestSeedSlot(q, next, info, all);
        if (spot && (info[spot]?.quadrant ?? 0) !== q) warnings.push(`${name} (seed ${seed}) cannot take an empty place in their own quarter of the bracket, so they take place ${spot}. No one is moved.`);
      } else {
        const g = clubGroup(who.dojo);
        const score = (p: number): [number, number] => {
          const o = info[p]?.opponent, opp = o ? next[o - 1] : null;
          return [opp ? 0 : 1, opp && clubGroup(opp.dojo) === g ? 1 : 0];
        };
        spot = [...free].sort((a, b) => { const sa = score(a), sb = score(b); return sa[0] - sb[0] || sa[1] - sb[1] || a - b; })[0];
      }
      next[spot! - 1] = who;
    } else {
      if (next.length + 1 > BRACKET_MAX_PLACES) return { changed: true, added, removed, options: [bracketRedraw()] };
      next.push(who); spot = next.length;
      const endTpl = teamBracketNodesForCount(next.length);
      const quarter = endTpl?.length ? singleElimSlotInfo(next.length, endTpl)[spot]?.quadrant : undefined;
      if (seed >= 1 && seed <= 4 && quarter !== protectedSeedQuadrant(seed)) warnings.push(`${name} (seed ${seed}) is added at the end of the bracket, not in their own quarter. No one is moved.`);
    }
    placed.push({ name, place: spot! });
  }

  if (next.length !== places.length) {
    const grown = teamBracketNodesForCount(next.length);
    if (!grown?.length || singleElimBracketSize(next.length) > BRACKET_MAX_PLACES) return { changed: true, added, removed, options: [bracketRedraw()] };
    tpl = grown;
    changes.push(`The bracket grows from ${places.length} to ${next.length} places; everyone keeps their place number.`);
  }

  // Consequences for people who stay: first match, then courts and rounds of existing matches.
  const kept: string[] = [];
  const newFirst = (p: number): FirstMatch | null => firstMatch(p, next, tpl);
  places.forEach((old, i) => {
    if (!old || !byName.has(old.name)) return;
    const b = firstMatch(i + 1, places, nodes), a = newFirst(i + 1);
    if (!b || !a) return;
    const me = old.name;
    if (b.kind === 'bye' && a.kind === 'opp') kept.push(`${me} had ${byeText(b)} and now plays ${a.name} in the ${a.round}.`);
    else if (b.kind === 'opp' && a.kind === 'bye') kept.push(`${me} no longer plays ${b.name} first: ${me} has ${byeText(a)}.`);
    else if (b.kind === 'bye' && a.kind === 'bye') { if (b.round !== a.round || b.empty !== a.empty) kept.push(`${me} now has ${byeText(a)} (was ${byeText(b)}).`); }
    else if (b.kind === 'opp' && a.kind === 'opp') {
      if (b.name === a.name) { if (b.round !== a.round && i + 1 < a.place) kept.push(`${me} vs ${a.name} moves from the ${b.round} to the ${a.round}.`); }
      else if (i + 1 < a.place) kept.push(`${me} now plays ${a.name} instead of ${b.name} in the ${a.round}.`);
    }
  });
  const refilled = new Set(placed.map(x => x.place));
  const gone = removed.map(n => ({ name: n, place: places.findIndex(x => x?.name === n) + 1 }))
    .map(d => (refilled.has(d.place) ? `${d.name} is taken out of the draw (place ${d.place} goes to someone new).` : `${d.name} is taken out of the draw (place ${d.place} is left empty).`));
  changes.unshift(...gone);
  placed.forEach(p => changes.push(`${p.name} is placed in place ${p.place} and ${describe(newFirst(p.place))}.`));
  changes.push(...kept);

  const courts: Record<string, string> = {};
  const oldCourt = new Map<string, string>(), oldRound = new Map(nodes.map(n => [n.id, n.round]));
  // Only a split division has a court per match; with one court the bracket's sync puts every match on it.
  if (courtMode === 'split') matches.forEach(m => { if (m.elimNodeId && m.court) oldCourt.set(m.elimNodeId, m.court); });
  const moves: string[] = [];
  for (const nd of tpl) {
    const wanted = singleElimCourtFor(courtMode, nd), have = oldCourt.get(nd.id);
    courts[nd.id] = have ?? wanted;
    if (have && have !== wanted) moves.push(`${nd.id} (${nd.round}) stays on Court ${have} (the new bracket has it on Court ${wanted}).`);
    const was = oldRound.get(nd.id);
    if (was && was !== nd.round) moves.push(`${nd.id} changes from the ${was} to the ${nd.round}.`);
  }
  changes.push(...(tpl === nodes ? [] : moves));
  if (!kept.length && !(tpl !== nodes && moves.length)) changes.push('No one else\'s first match changes.');

  const option: BracketUpdateOption = {
    id: 'keep', label: 'Keep the bracket and make these changes', pools: null, places: next, courts, changes, recommended: true,
    ...(warnings.length ? { warning: warnings.join(' ') + ' Choose Draw again if the seeds should be placed fresh.' } : {}),
  };
  return { changed: true, added, removed, options: [option, bracketRedraw()] };
}
