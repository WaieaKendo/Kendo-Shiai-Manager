// #218: a bracket drawn as a tree: rounds as columns, a line from each match to the one its winner goes to. What the
// app sends (TreeInput, app/modules/react-bridges/bracket-tree.ts), where each match goes on the screen (treeLayout) and
// the way of one competitor through the bracket (treePath). Red is each match's upper line and White its lower one: the
// upper line comes from the match drawn above, so no lines cross.
import { type CourtId } from '../../../engine/courts.ts';

export type TreeSide = 'white' | 'red';
export interface TreeSideInput {
  name: string;
  points: string[];
  /** A real competitor, not "Winner QF2", a pool place or a bye. */
  known: boolean;
  bye?: true;
  /** The match whose winner this is. */
  from?: string;
}
export interface TreeMatchInput {
  id: string;
  /** "QF2", "Final" */
  label: string;
  red: TreeSideInput;
  white: TreeSideInput;
  winner?: TreeSide;
  court?: CourtId;
  live?: boolean;
  /** #215, staff only: the list explains the problem / can reopen the match. */
  warning?: string;
  reopen?: boolean;
}
export interface TreeInput { team: boolean; rounds: Array<{ round: string; matches: TreeMatchInput[] }> }

const SIDES = ['red', 'white'] as const;
const matchesOf = (tree: TreeInput) => tree.rounds.flatMap(r => r.matches);
const parentOf = (tree: TreeInput, id: string) => matchesOf(tree).find(m => m.red.from === id || m.white.from === id);

/** The side that goes on from a match: its winner, or the only side when the other is a bye. */
function goesOn(m: TreeMatchInput): TreeSide | undefined {
  return m.red.bye && m.white.bye ? undefined : m.red.bye ? 'white' : m.white.bye ? 'red' : m.winner;
}

// ------------------------------------------------------------------------------ path

/** A competitor by the place they started from, so the choice stays theirs as matches are scored (and with equal names). */
export interface TreeEntrant { match: string; side: TreeSide }

export function entrantAt(tree: TreeInput, match: string, side: TreeSide): TreeEntrant {
  const all = matchesOf(tree);
  let at: TreeEntrant = { match, side };
  for (let guard = 0; guard < all.length; guard++) {
    const from = all.find(m => m.id === at.match)?.[at.side].from;
    const feeder = from ? all.find(m => m.id === from) : undefined, won = feeder && goesOn(feeder);
    if (!feeder || !won) return at;
    at = { match: feeder.id, side: won };
  }
  return at;
}

export interface TreePath {
  name: string;
  /** Match id -> the competitor's side in it. */
  on: Record<string, TreeSide>;
  /** Matches they went on from. */
  won: Record<string, true>;
  /** Matches ahead of them, if they keep winning; and the ones they would go on from. */
  ahead: Record<string, true>;
  goesOn: Record<string, true>;
  status: string;
}

/** "Quarterfinal 2", "Round of 16, match 3", "Final" */
export function matchTitle(round: string, m: TreeMatchInput): string {
  const n = /(\d+)$/.exec(m.label)?.[1];
  return round === 'Final' || !n ? round : /\d$/.test(round) ? `${round}, match ${n}` : `${round} ${n}`;
}

export function treePath(tree: TreeInput, start: TreeEntrant | null, courtLabel: (c: string) => string): TreePath | null {
  const all = matchesOf(tree);
  let m = start ? all.find(x => x.id === start.match) : undefined, side = start?.side;
  if (!m || !side || !m[side].known) return null;
  const path: TreePath = { name: m[side].name, on: {}, won: {}, ahead: {}, goesOn: {}, status: '' };
  const title = (x: TreeMatchInput) => matchTitle(tree.rounds.find(r => r.matches.includes(x))!.round, x);
  while (m) {
    path.on[m.id] = side;
    const next = parentOf(tree, m.id), on = goesOn(m);
    if (on && on !== side) { path.status = `Out in ${title(m)}`; return path; }
    if (!on) break;
    path.won[m.id] = true;
    if (!next) { path.status = 'Champion'; return path; }
    side = next.red.from === m.id ? 'red' : 'white';
    m = next;
  }
  const court = m!.court ? courtLabel(m!.court) : '';
  path.status = m!.live ? `Now in ${title(m!)}${court && ` on ${court}`}` : `Next: ${title(m!)}${court && `, ${court}`}`;
  for (let at = m!, next = parentOf(tree, at.id); next; at = next, next = parentOf(tree, at.id)) { path.goesOn[at.id] = true; path.ahead[next.id] = true; }
  return path;
}

// ---------------------------------------------------------------------------- layout

/** One line of a match, the text under it, and the least distance from one match to the next (px; 28-brackets.css has the same heights). */
export const ROW = 42;
export const CARD = 2 * ROW + 2 + 21;
const PITCH = CARD + 9;
const CHAMPION = 74;

export interface TreeLayout {
  height: number;
  /** Per match; hidden: a round left behind (see `base`). */
  at: Record<string, { col: number; y: number; hidden: boolean }>;
  champion: { col: number; y: number; name: string } | null;
}

/**
 * Where each match goes. `base` is the first round given its full height: when a phone has moved on to later rounds of a
 * large bracket, the rounds before `base` are folded away, so the later matches are not screens apart.
 */
export function treeLayout(tree: TreeInput, base = 0): TreeLayout {
  const all = matchesOf(tree), byId = new Map(all.map(m => [m.id, m])), col: Record<string, number> = {};
  tree.rounds.forEach((r, i) => r.matches.forEach(m => { col[m.id] = i; }));
  const roots = all.filter(m => !parentOf(tree, m.id));
  const place = (pitch: number) => {
    const y: Record<string, number> = {};
    let row = 0;
    const put = (m: TreeMatchInput): number => {
      const from = SIDES.map(s => m[s].from && byId.get(m[s].from!)).map(f => (f && col[f.id]! >= base ? f : undefined));
      const [red, white] = from.map(f => f && put(f));
      y[m.id] = red !== undefined && white !== undefined ? (red + white) / 2
        // One match before this one: its line runs straight into this match's upper or lower line.
        : red !== undefined ? red + ROW / 2 : white !== undefined ? white - ROW / 2 : row++ * pitch;
      return y[m.id]!;
    };
    roots.forEach(put);
    return y;
  };
  const short = (y: Record<string, number>) => Math.max(0, ...tree.rounds.map(r => {
    const ys = r.matches.map(m => y[m.id]).filter(v => v !== undefined).sort((a, b) => a - b);
    return Math.max(0, ...ys.slice(1).map((v, i) => PITCH - (v - ys[i]!)));
  }));
  let pitch = PITCH, y = place(pitch);
  for (let less = short(y), i = 0; less > 0 && i < 3; i++, less = short(y)) y = place(pitch += less);
  const top = Math.min(...Object.values(y));
  const at: TreeLayout['at'] = {};
  // Later rounds first: a folded match waits where the match after it is.
  [...tree.rounds].reverse().forEach(r => r.matches.forEach(m => {
    const own = y[m.id];
    at[m.id] = own !== undefined ? { col: col[m.id]!, y: own - top, hidden: false } : { col: col[m.id]!, y: at[parentOf(tree, m.id)?.id ?? '']?.y ?? 0, hidden: true };
  }));
  let height = Math.max(...Object.values(at).map(p => p.y)) + CARD;
  const last = tree.rounds.at(-1)?.matches ?? [], final = last.length === 1 ? last[0] : undefined;
  let champion: TreeLayout['champion'] = null;
  const first = final && goesOn(final);
  if (final && first && final[first].known) {
    const f = at[final.id]!, above = f.y - CHAMPION - 12;
    champion = { col: f.col, y: above >= 0 ? above : f.y + CARD + 12, name: final[first].name };
    height = Math.max(height, champion.y + CHAMPION);
  }
  return { height, at, champion };
}

export interface TreeFit { slides: boolean; column: number; gap: number; visible: number; steps: number }
/** How the tree fits `width` px: whole when every round has room, else as many whole rounds as fit, moved with the arrows. */
export function treeFit(rounds: number, width: number): TreeFit {
  const whole = Math.floor((width - 44 - (rounds - 1) * 44) / rounds);
  if (whole >= 210) return { slides: false, column: Math.min(310, whole), gap: 44, visible: rounds, steps: 1 };
  const gap = 36, column = width < 600 ? Math.max(200, Math.min(290, width - 102)) : 250;
  const visible = Math.max(1, Math.min(rounds, Math.floor((width - 32 + gap) / (column + gap))));
  return { slides: rounds > visible, column, gap, visible, steps: rounds - visible + 1 };
}
/** How far the tree is moved for step `at`: the first and last step at the edges, the others in the middle with the next rounds showing. */
export function treeShift(fit: TreeFit, at: number, width: number): number {
  const shown = fit.visible * fit.column + (fit.visible - 1) * fit.gap;
  const inset = !fit.slides || (at > 0 && at < fit.steps - 1) ? (width - shown) / 2 : at === 0 ? 16 : width - 16 - shown;
  return Math.round(inset - at * (fit.column + fit.gap));
}

/** The round to open on: the one being played, or the first with a match to come; the last when all are done. */
export function openingRound(tree: TreeInput): number {
  const live = tree.rounds.findIndex(r => r.matches.some(m => m.live));
  const open = live >= 0 ? live : tree.rounds.findIndex(r => r.matches.some(m => !goesOn(m) && !(m.red.bye && m.white.bye)));
  return open >= 0 ? open : tree.rounds.length - 1;
}
