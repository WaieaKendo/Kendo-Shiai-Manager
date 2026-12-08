// Updating a round robin's draw when people were added or removed (#213), without drawing it again.
// Pure: it reads the pools as they are and the division's eligible people, and returns the choices
// the director can pick from (each a full list of pools, or null for "Draw again"). Nothing is applied here.
import { clubGroup, type PoolEntrant } from './pools.ts';
import { championshipTemplateForTotal } from './championship.ts';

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
const total = (pools: readonly UpdatePool[]): number => pools.reduce((n, p) => n + p.players.length, 0);
const names = (xs: readonly string[]): string => xs.join(', ');
const people = (n: number): string => (n === 1 ? '1 person' : `${n} people`);

/** A line about the championship when the entrant count moves its template. */
function championshipLine(before: number, after: number): string | null {
  const b = championshipTemplateForTotal(before).length, a = championshipTemplateForTotal(after).length;
  if (b === a) return null;
  if (!b) return 'A championship round is added.';
  if (!a) return 'The championship round is removed (too few people).';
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
  const before = total(current), after = byName.size;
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
    const champ = championshipLine(before, after);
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
    finish(grown, [...addLines, note], { id: 'keep-small', label: 'Keep it as a small pool', ...(rest.length ? {} : { recommended: true }) });
  }
  options.push(redraw);
  return { changed: true, added, removed, options };
}
