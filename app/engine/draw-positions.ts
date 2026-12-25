// The Draw column (#118): a draw made on paper, typed per player, that Generate uses instead of placing the players itself.
// In a bracket the Draw is the player's line on the sheet, counted from the top (1 to n); in pools it is the pool and the
// player's letter in it ("A-a": pool A, first player). Pure: it reads the registration rows and returns the filled bracket
// or pools, or the list of what does not fit. Nothing is guessed: a problem stops Generate (registration/validation.ts).
import { bracketEditMatches, sameClubMatches } from './bracket-edit.ts';
import { championshipTemplateForTotal } from './championship.ts';
import { clubGroup, poolPlayerSlotLetter, poolSizes } from './pools.ts';
import type { BuiltPool, PoolEntrant } from './pools.ts';
import { placeIndividualsForSingleElim } from './single-elim.ts';
import type { SingleElimTemplateNode } from './single-elim.ts';
import { requiredSeedPlaces } from './standings.ts';

export interface DrawRow extends PoolEntrant { status?: string | undefined; draw?: string | undefined }

export type DrawPosition = { kind: 'line'; line: number } | { kind: 'pool'; pool: string; slot: number };

/** What a Draw says: a line of the bracket, a pool and place in it, null when it is empty, 'unreadable' for anything else. */
export function parseDraw(draw: string | null | undefined): DrawPosition | 'unreadable' | null {
  const text = String(draw ?? '').trim();
  if (!text) return null;
  if (/^\d{1,4}$/.test(text)) return { kind: 'line', line: Number(text) };
  const m = /^([a-z])\s*[-‐-―.]?\s*([a-z])$/i.exec(text);
  return m ? { kind: 'pool', pool: m[1]!.toUpperCase(), slot: m[2]!.toUpperCase().charCodeAt(0) - 65 } : 'unreadable';
}

/**
 * The bracket's place numbers in the order the lines stand on the sheet, top to bottom. A place number is not always its
 * line: with 10 players the lines are places 1 2 7 8 3 4 5 6 9 10 (the play-in players carry the last numbers of a half).
 */
export function bracketLines(nodes: readonly Pick<SingleElimTemplateNode, 'id' | 'left' | 'right'>[]): number[] {
  const byId = new Map(nodes.map(n => [n.id, n])), fed = new Set(nodes.flatMap(n => [n.left?.ref, n.right?.ref]));
  const lines: number[] = [];
  const walk = (id: string | null | undefined): void => {
    const node = id ? byId.get(id) : undefined;
    if (!node) return;
    byId.delete(node.id);
    for (const side of [node.left, node.right]) { if (side?.team) lines.push(side.team); else walk(side?.ref); }
  };
  nodes.filter(n => !fed.has(n.id)).forEach(n => walk(n.id));
  return lines;
}

export interface DrawPlan<T> {
  /** What does not fit, one sentence each; with any, there is no draw. */
  problems: string[];
  /** What the director should know; the draw can be made. */
  warnings: string[];
  /** Everyone the sheet counts: the players, and the No Shows who have a Draw. */
  total: number;
  /** A bracket's places (place 1 first, null = a No Show's place, a bye for the opponent). */
  places: (T | null)[] | null;
  pools: BuiltPool<T>[] | null;
}

const BRACKET_LIMIT = 32, POOLS_LIMIT = 40;
const few = (names: readonly string[]): string => names.slice(0, 5).join(', ') + (names.length > 5 ? `, +${names.length - 5} more` : '');
const seedOf = (c: PoolEntrant): number => parseInt(String(c.seed)) || 999;
const letters = (slots: readonly number[]): string => slots.map(s => poolPlayerSlotLetter(s).toLowerCase()).join(', ');

/**
 * The draw of one division from its rows' Draw column, or null when nobody has one (KSM places everyone, as before). A
 * player without a Draw takes an open place. A No Show with a Draw keeps the sheet's numbering: a bracket place stays empty,
 * in a pool the others move up; a No Show without one is left out.
 */
export function planDrawPositions<T extends DrawRow>(
  division: readonly T[], format: string | undefined, nodesFor: (n: number) => readonly SingleElimTemplateNode[],
): DrawPlan<T> | null {
  const absent = (c: T) => c.status === 'NoShow';
  const at = new Map(division.map(c => [c, parseDraw(c.draw)]));
  const rows = division.filter(c => c.name && (!absent(c) || at.get(c)));
  const total = rows.length;
  if (total < 2 || !rows.some(c => at.get(c))) return null;
  const bracket = format === 'Single Elimination';
  const plan: DrawPlan<T> = { problems: [], warnings: [], total, places: null, pools: null };
  const limit = bracket ? BRACKET_LIMIT : POOLS_LIMIT;
  if (total > limit) {
    plan.problems.push(`${total} players, counting the No Shows who have a Draw: the limit is ${limit}.`);
    return plan;
  }
  const sizes = bracket ? [] : poolSizes(total);
  const labels = sizes.map((_, i) => String.fromCharCode(65 + i));
  const example = bracket ? `a line number, 1 to ${total}` : `a pool and a letter, such as A-a (${labels.length === 1 ? 'one pool, A' : `pools A to ${labels[labels.length - 1]}`} for ${total} players)`;
  const taken = new Map<string, T[]>();
  for (const c of rows) {
    const p = at.get(c);
    if (!p) continue;
    if (p === 'unreadable' || (p.kind === 'line') !== bracket || (p.kind === 'line' ? p.line < 1 || p.line > total : !labels.includes(p.pool))) {
      plan.problems.push(`${c.name}: Draw "${String(c.draw).trim()}" does not fit. Use ${example}.`);
      continue;
    }
    const key = p.kind === 'line' ? String(p.line) : `${p.pool}-${poolPlayerSlotLetter(p.slot).toLowerCase()}`;
    taken.set(key, [...(taken.get(key) || []), c]);
  }
  taken.forEach((who, key) => { if (who.length > 1) plan.problems.push(`Draw ${key} is given to ${who.length} players: ${few(who.map(c => c.name))}.`); });
  if (plan.problems.length) return plan;

  const open = rows.filter(c => !at.get(c)).sort((a, b) => seedOf(a) - seedOf(b) || a.name.localeCompare(b.name));
  if (open.length) plan.warnings.push(`${open.length} ${open.length === 1 ? 'player has' : 'players have'} no Draw and ${open.length === 1 ? 'takes an open place' : 'take the open places'}: ${few(open.map(c => c.name))}.`);

  if (bracket) {
    const nodes = nodesFor(total), lines = bracketLines(nodes), fixed = new Map<T, number>();
    rows.forEach(c => { const p = at.get(c); if (p && p !== 'unreadable' && p.kind === 'line') fixed.set(c, lines[p.line - 1]!); });
    plan.places = placeIndividualsForSingleElim(rows, nodes, fixed).map(c => (absent(c) ? null : c));
    sameClubMatches(bracketEditMatches(plan.places, nodes)).forEach(m => plan.warnings.push(`${m.red} and ${m.white} are clubmates and meet in their first match.`));
    return plan;
  }

  const slots: (T | undefined)[][] = labels.map(() => []);
  rows.forEach(c => { const p = at.get(c); if (p && p !== 'unreadable' && p.kind === 'pool') slots[labels.indexOf(p.pool)]![p.slot] = c; });
  // The letters skipped on the sheet are filled first; then each player goes to a pool that is least full.
  const free = slots.map(pool => Array.from(pool, (c, i) => (c ? -1 : i)).filter(i => i >= 0));
  const gaps = free.reduce((n, f) => n + f.length, 0);
  if (gaps > open.length) {
    free.forEach((f, i) => { if (f.length) plan.problems.push(`Pool ${labels[i]} has no player ${letters(f)}${open.length ? `, and only ${open.length} ${open.length === 1 ? 'player has' : 'players have'} no Draw` : ''}.`); });
    return plan;
  }
  const full = slots.map(pool => pool.length);
  for (let left = open.length - gaps; left > 0; left--) {
    const i = full.indexOf(Math.min(...full));
    free[i]!.push(full[i]!++);
  }
  // As the draw does: seeds apart first, then clubmates apart, then the emptiest pool.
  open.forEach(c => {
    const count = (i: number, test: (x: T) => boolean) => slots[i]!.filter(x => x && test(x)).length;
    const rank = (i: number) => [c.seed ? count(i, x => !!x.seed) : 0, count(i, x => clubGroup(x.dojo) === clubGroup(c.dojo)), -free[i]!.length, i];
    const best = labels.map((_, i) => i).filter(i => free[i]!.length)
      .sort((a, b) => { const x = rank(a), y = rank(b), k = x.findIndex((v, j) => v !== y[j]); return k < 0 ? 0 : x[k]! - y[k]!; })[0]!;
    slots[best]![free[best]!.shift()!] = c;
  });
  const needed = requiredSeedPlaces(null, championshipTemplateForTotal(total));
  const pools = slots.map((pool, i) => { const players = pool.filter((c): c is T => !!c && !absent(c)); return { label: labels[i]!, size: players.length, players }; });
  pools.forEach(p => {
    const min = Math.max(2, needed[p.label] || 0);
    if (p.size < min) plan.problems.push(`Pool ${p.label} has ${p.size} ${p.size === 1 ? 'player' : 'players'} without the No Shows; it needs at least ${min}.`);
  });
  if (!plan.problems.length) plan.pools = pools;
  return plan;
}
