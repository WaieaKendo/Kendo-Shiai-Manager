// Individual direct single elimination, moved from app/js/06-engine-single-elim.js and
// 32-split-court-templates.js (step 2.5). Pure: callers pass the bracket template nodes
// (teamBracketNodesForCount, still in app/js with the team bracket until 2.6), the
// division's matches, competitors and court choice in; nothing here reads `state`.
// Match and node objects keep the legacy field order (saved data and goldens compare JSON).
import { type CourtId } from './courts.ts';
import { clubGroup, poolPlayerSlot } from './pools.ts';
import { individualMatchReady, matchInWork } from './match-helpers.ts';
import type { HelperMatch } from './match-helpers.ts';
import { winnerOf } from './standings.ts';
import { grandChampionStarted, structurePlaces } from './grand-champion.ts';
import type { GrandChampionStructure, SourceResult } from './grand-champion.ts';
import type { StandingsMatch } from './standings.ts';

/** Where a bracket side comes from: entrant number `team` (1-based placed order) or an earlier node's winner. */
export interface SingleElimSource { team?: number | undefined; ref?: string | null | undefined; seed?: string | undefined }

/** A frozen bracket template node (as teamBracketNodesForCount returns it). */
export interface SingleElimTemplateNode<C extends string = string> {
  id: string; round: string; court: C; left: SingleElimSource | null; right: SingleElimSource | null; slot: number;
  /** #208: the court of the Final when the bracket is split between the courts (on the Final's node only; none: Court A). */
  finalCourt?: CourtId | undefined;
}

export interface SingleElimWinner { name: string; dojo: string }

/** A division's single-elimination node; `winner` is filled as the bracket plays out. */
export interface SingleElimNode<C extends string = string> extends SingleElimTemplateNode<C> {
  winner?: SingleElimWinner | null | undefined;
}

/** `winnerOf` (#13): the place is for the winner of that division (its key), and stays when the winner is known; the name and dojo are '' until then. */
export interface SingleElimEntrant { name: string; dojo: string; seed?: string | number | null | undefined; winnerOf?: string | undefined }

/** Placement metadata for bracket position `pos` (1-based). */
export interface SlotInfo<C extends string = string> {
  pos: number; nodeId?: string; round?: string; slot: number; opponent: number | null; court: C | CourtId;
  isPlayIn: boolean; order: number; quadrant?: number; half?: number; protectedSeed?: number;
}

/** A single-elimination Match Object as created from a node (field order is part of the saved data). */
export interface SingleElimMatch<C extends string = string> {
  division: string; pool: 'Championship'; white: string; red: string; wdojo: string; rdojo: string;
  position: string; done: boolean; wp: never[]; rp: never[]; type: 'individual'; championship: true;
  singleElim: true; templateNode: true; origin: 'TEMPLATE'; ready: boolean; elimNodeId: string; court: C | CourtId; bracketSlot: number;
}

/** The fields of a match the single-elimination rules read. */
export interface SingleElimMatchLike extends StandingsMatch {
  rdojo: string; wdojo: string; singleElim?: boolean | undefined; elimNodeId?: string | undefined;
}

// ---- Placement -------------------------------------------------------------------------

const BRACKET_SLOT_TEMPLATES: Readonly<Record<number, readonly { slot: number; quadrant: number; protectedSeed?: number }[]>> = Object.freeze({
  4: [{ slot: 1, quadrant: 0, protectedSeed: 1 }, { slot: 2, quadrant: 0 }, { slot: 3, quadrant: 1, protectedSeed: 2 }, { slot: 4, quadrant: 1 }],
  8: [{ slot: 1, quadrant: 0, protectedSeed: 1 }, { slot: 2, quadrant: 0 }, { slot: 3, quadrant: 1, protectedSeed: 4 }, { slot: 4, quadrant: 1 }, { slot: 5, quadrant: 2, protectedSeed: 3 }, { slot: 6, quadrant: 2 }, { slot: 7, quadrant: 3, protectedSeed: 2 }, { slot: 8, quadrant: 3 }],
  16: [{ slot: 1, quadrant: 0, protectedSeed: 1 }, { slot: 2, quadrant: 0 }, { slot: 3, quadrant: 0 }, { slot: 4, quadrant: 0 }, { slot: 5, quadrant: 1, protectedSeed: 4 }, { slot: 6, quadrant: 1 }, { slot: 7, quadrant: 1 }, { slot: 8, quadrant: 1 }, { slot: 9, quadrant: 2, protectedSeed: 3 }, { slot: 10, quadrant: 2 }, { slot: 11, quadrant: 2 }, { slot: 12, quadrant: 2 }, { slot: 13, quadrant: 3, protectedSeed: 2 }, { slot: 14, quadrant: 3 }, { slot: 15, quadrant: 3 }, { slot: 16, quadrant: 3 }],
  32: [{ slot: 1, quadrant: 0, protectedSeed: 1 }, { slot: 9, quadrant: 1, protectedSeed: 4 }, { slot: 17, quadrant: 2, protectedSeed: 3 }, { slot: 25, quadrant: 3, protectedSeed: 2 }],
});

/** Power-of-two bracket size (4, 8, 16 or 32) for `n` entrants. */
export function singleElimBracketSize(n: number): number { return n <= 4 ? 4 : n <= 8 ? 8 : n <= 16 ? 16 : 32; }

/** Quadrant a top-four seed is protected into: 1 top, 4 upper middle, 3 lower middle, 2 bottom. */
export function protectedSeedQuadrant(seed: number): number | null {
  return ({ 1: 0, 2: 3, 3: 2, 4: 1 } as Record<number, number>)[seed] ?? null;
}

/**
 * Bracket slot metadata for placing `n` entrants into the template `nodes` (for `n`):
 * which node and opponent each position meets first, its court, quadrant and half.
 * Placement only: the template layer creates the matches from the placed positions.
 */
export function singleElimSlotInfo<C extends string>(n: number, nodes: readonly SingleElimTemplateNode<C>[]): Record<number, SlotInfo<C>> {
  const raw: Record<number, SlotInfo<C>> = {};
  const note = (side: SingleElimSource | null, node: SingleElimTemplateNode<C>, sideName: 'left' | 'right'): void => {
    if (side && side.team) {
      const opp = sideName === 'left' ? node.right : node.left;
      raw[side.team] = {
        pos: side.team,
        nodeId: node.id,
        round: node.round,
        slot: node.slot || 0,
        opponent: opp && opp.team ? opp.team : null,
        court: node.court || 'A',
        isPlayIn: node.round === 'Play-in',
        order: nodes.findIndex(x => x.id === node.id),
      };
    }
  };
  nodes.forEach(node => { note(node.left, node, 'left'); note(node.right, node, 'right'); });
  for (let i = 1; i <= n; i++) if (!raw[i]) raw[i] = { pos: i, slot: Math.floor((i - 1) / 2), opponent: null, court: 'A', isPlayIn: false, order: i };
  const slots = Object.values(raw).map(x => x.slot || 0);
  const firstRoundSlots = (slots.length ? Math.max(...slots) : 0) + 1;
  const slotsPerQuadrant = Math.max(1, Math.ceil(firstRoundSlots / 4));
  Object.values(raw).forEach(x => {
    x.quadrant = Math.max(0, Math.min(3, Math.floor((x.slot || 0) / slotsPerQuadrant)));
    x.half = x.quadrant < 2 ? 0 : 1;
    const explicit = (BRACKET_SLOT_TEMPLATES[singleElimBracketSize(n)] || []).find(t => t.slot === x.pos);
    if (explicit && explicit.protectedSeed) x.protectedSeed = explicit.protectedSeed;
  });
  return raw;
}

/**
 * Best free position for a seed in quadrant `q`: non-play-in in that quadrant first,
 * preferring a slot whose direct opponent is still empty (seeds do not meet first round).
 */
export function chooseBestSeedSlot(q: number | null, positions: readonly unknown[], info: Readonly<Record<number, SlotInfo>>, allPositions: readonly number[]): number | undefined {
  let candidates = allPositions.filter(pos => !positions[pos - 1] && (info[pos]?.quadrant || 0) === q && !info[pos]?.isPlayIn);
  if (!candidates.length) candidates = allPositions.filter(pos => !positions[pos - 1] && (info[pos]?.quadrant || 0) === q);
  if (!candidates.length) candidates = allPositions.filter(pos => !positions[pos - 1] && !info[pos]?.isPlayIn);
  if (!candidates.length) candidates = allPositions.filter(pos => !positions[pos - 1]);
  candidates.sort((a, b) => {
    const ao = info[a]?.opponent, bo = info[b]?.opponent;
    const aOppFilled = ao && positions[ao - 1] ? 1 : 0, bOppFilled = bo && positions[bo - 1] ? 1 : 0;
    if (aOppFilled !== bOppFilled) return aOppFilled - bOppFilled;
    const aOrder = info[a]?.order ?? a, bOrder = info[b]?.order ?? b;
    if (aOrder !== bOrder) return aOrder - bOrder;
    return a - b;
  });
  return candidates[0];
}

const seedNum = (c: SingleElimEntrant): number => parseInt(String(c.seed));

/**
 * Bracket order for `comps` into the template `nodes` for comps.length entrants: seeds
 * 1–4 into protected quadrants, then the rest spread apart by dojo (same opponent,
 * quadrant, half, court). Returns `comps` itself for 0–1 entrants. `fixed`: entrants whose place (1-based) is
 * given (the Draw column, #118); they stand there whatever their seed, and the others are placed around them.
 */
export function placeIndividualsForSingleElim<T extends SingleElimEntrant>(comps: T[], nodes: readonly SingleElimTemplateNode[], fixed?: ReadonlyMap<T, number>): T[] {
  const n = comps.length; if (n <= 1) return comps;
  const sorted = [...comps].sort((a, b) => (seedNum(a) || 999) - (seedNum(b) || 999) || a.name.localeCompare(b.name));
  const info = singleElimSlotInfo(n, nodes), positions: (T | null)[] = Array(n).fill(null), used = new Set<T>();
  const allPositions = Object.keys(info).map(Number).sort((a, b) => a - b);

  fixed?.forEach((place, c) => { positions[place - 1] = c; used.add(c); });
  sorted.filter(c => !used.has(c) && seedNum(c) >= 1 && seedNum(c) <= 4).sort((a, b) => seedNum(a) - seedNum(b)).forEach(c => {
    const q = protectedSeedQuadrant(seedNum(c));
    const slot = chooseBestSeedSlot(q, positions, info, allPositions);
    if (slot) { positions[slot - 1] = c; used.add(c); }
  });

  const rest = sorted.filter(c => !used.has(c));
  rest.forEach(c => {
    let best: number | null = null, bestScore = Infinity;
    for (const pos of allPositions) {
      if (positions[pos - 1]) continue;
      const si: Partial<SlotInfo> = info[pos] || {}, q = si.quadrant || 0, half = si.half || 0, opp = si.opponent ? positions[si.opponent - 1] : null;
      const group = clubGroup(c.dojo);
      const sameOpp = opp && clubGroup(opp.dojo) === group ? 1000 : 0;
      const sameQ = positions.filter((x, idx) => x && ((info[idx + 1]?.quadrant || 0) === q) && clubGroup(x.dojo) === group).length;
      const sameHalf = positions.filter((x, idx) => x && ((info[idx + 1]?.half || 0) === half) && clubGroup(x.dojo) === group).length;
      const sameCourt = positions.filter((x, idx) => x && (info[idx + 1]?.court || 'A') === (si.court || 'A') && clubGroup(x.dojo) === group).length;
      const qFill = positions.filter((x, idx) => x && ((info[idx + 1]?.quadrant || 0) === q)).length;
      const playInPenalty = si.isPlayIn ? 0.15 : 0;
      const score = sameOpp + sameQ * 20 + sameHalf * 6 + sameCourt * 2 + qFill * 0.25 + playInPenalty + (si.order || pos) * 0.001;
      if (score < bestScore) { bestScore = score; best = pos; }
    }
    if (best) positions[best - 1] = c;
  });

  sorted.forEach(c => { if (!positions.includes(c)) { const i = positions.findIndex(x => !x); if (i >= 0) positions[i] = c; } });
  return positions.filter((x): x is T => Boolean(x));
}

// ---- Nodes, Match Objects and advancement ------------------------------------------------

/** Court of a node's bout: split courts use the node's court (the Final: its `finalCourt`, else Court A), else the division's court. */
export function singleElimCourtFor<C extends string>(courtMode: C | 'split', node: SingleElimTemplateNode<C>): C | CourtId {
  return courtMode === 'split' ? (node.round === 'Final' ? (node.finalCourt === 'B' ? 'B' : 'A') : node.court) : courtMode;
}

/**
 * The division's nodes (template copies with `winner: null`) and one Match Object per
 * node, empty until syncIndividualSingleElim fills the sides.
 */
export function buildIndividualSingleElimMatches<C extends string>(div: string, templateNodes: readonly SingleElimTemplateNode<C>[], courtMode: C | 'split'): { nodes: SingleElimNode<C>[]; matches: SingleElimMatch<C>[] } {
  const nodes = templateNodes.map(n => ({ ...n, winner: null }));
  const matches = nodes.map((node): SingleElimMatch<C> => ({
    division: div, pool: 'Championship', white: '', red: '', wdojo: '', rdojo: '',
    position: node.round, done: false, wp: [], rp: [], type: 'individual', championship: true,
    singleElim: true, templateNode: true, origin: 'TEMPLATE', ready: false, elimNodeId: node.id,
    court: singleElimCourtFor(courtMode, node),
    bracketSlot: node.slot || 0,
  }));
  return { nodes, matches };
}

// ---- Places for the winner of a division (#13) ---------------------------------------------

/** Whether `c` is a place "Winner of <division>" whose division is not decided yet: neither an entrant nor a bye. */
export const isPendingPlace = (c: { name?: unknown; winnerOf?: unknown } | null | undefined): boolean => !!c?.winnerOf && !c.name;

type PlacedEntrant = SingleElimEntrant & { poolSlot?: string | undefined };
const divisionRows = (map: unknown, division: string): never[] => {
  const list = map && typeof map === 'object' && Object.hasOwn(map, division) ? (map as Record<string, unknown>)[division] : null;
  return Array.isArray(list) ? list as never[] : [];
};
/**
 * The places of `division`'s draw in one list, for whatever has to know about "Winner of" places in a bracket and in a pool of
 * winners alike (#210): a bracket's entrants (`singleElimComps`), else its pools' players. `st`: the two maps by division.
 */
export const drawPlaces = (st: { singleElimComps?: unknown; pools?: unknown } | null | undefined, division: string): readonly (PlacedEntrant | null)[] =>
  structurePlaces({ singleElimComps: divisionRows(st?.singleElimComps, division), pools: divisionRows(st?.pools, division) }) as readonly (PlacedEntrant | null)[];

/** An entrant as shown: the name, or 'Winner of <division>' for a pending place. */
export const placeLabel = (c: { name: string; winnerOf?: string | undefined }): string => (isPendingPlace(c) ? `Winner of ${c.winnerOf}` : c.name);

/** Whether the draw (drawPlaces()) has places for a division's winner, filled or not. */
export const hasWinnerSlots = (comps: readonly (SingleElimEntrant | null | undefined)[] | null | undefined): boolean => !!comps?.some(c => c?.winnerOf);

/**
 * #210: a court on this draw has nothing to do there, so it goes on to another division's match: the draw waits for a
 * division, none of the court's matches (`here`) can start, and none is in work (matchInWork()). Never an ordinary bracket,
 * but for a `guest` (#119, guestOnCenterCourt()).
 */
export function drawLeavesCourtFree<M extends object>(comps: Parameters<typeof hasWinnerSlots>[0], matches: readonly M[], here: (m: M) => boolean, guest = false): boolean {
  const open = matches.filter(m => !(m as HelperMatch).done);
  return open.length > 0 && (guest || hasWinnerSlots(comps)) && !open.some(m => here(m) && (individualMatchReady(m) || matchInWork(m)));
}

type PlacedMatch = SingleElimMatchLike & NonNullable<GrandChampionStructure['matches']>[number];

/** The nodes place `place` (1-based) goes through on its way up the bracket, in order; `red`: it comes in on the red side. */
function wayOf(place: number, nodes: readonly SingleElimNode[]): { node: SingleElimNode; red: boolean }[] {
  const way: { node: SingleElimNode; red: boolean }[] = [];
  let feeds = (s: SingleElimSource | null) => s?.team === place;
  while (way.length < nodes.length) {
    const node = nodes.find(n => feeds(n.left) || feeds(n.right));
    if (!node) break;
    way.push({ node, red: feeds(node.left) });
    feeds = s => s?.ref === node.id;
  }
  return way;
}

type SlottedMatch = { singleElim?: boolean | undefined; elimNodeId?: string | undefined; whitePoolSlot?: unknown; redPoolSlot?: unknown };
/**
 * The bouts place `place` (1-based) goes through, by index into `matches`, and its side there: a bracket's in their order; a
 * pool's (`slot`: its player's) are the matches of that slot, never a tiebreak, which has no slots.
 */
function boutsOf(place: number, slot: string | undefined, matches: readonly SlottedMatch[], nodes: readonly SingleElimNode[]): { index: number; red: boolean }[] {
  if (slot) return matches.map((m, index) => ({ index, red: m.redPoolSlot === slot, here: m.redPoolSlot === slot || m.whitePoolSlot === slot })).filter(b => b.here);
  return wayOf(place, nodes).map(({ node, red }) => ({ index: matches.findIndex(m => m.singleElim && m.elimNodeId === node.id), red })).filter(b => b.index >= 0);
}

/** The indexes (into `matches`) of the bouts place `place` (1-based) goes through, in the order of the bracket; `slot`: a pool's place. */
export const placeBouts = (place: number, matches: readonly SlottedMatch[], nodes: readonly SingleElimNode[], slot?: string): number[] => boutsOf(place, slot, matches, nodes).map(b => b.index);

/** Whether a started match of place `place` (1-based) has `name` on its side. */
const placeStarted = (place: number, slot: string | undefined, name: string, matches: readonly PlacedMatch[], nodes: readonly SingleElimNode[]): boolean =>
  boutsOf(place, slot, matches, nodes).some(({ index, red }) => grandChampionStarted([matches[index]!]) && (red ? matches[index]!.red : matches[index]!.white) === name);

/**
 * `comps` (drawPlaces()) with each "Winner of" place following its division: filled when `results` has it decided, emptied when not.
 * A place is locked, and left as it is, once a started match on its own way through the bracket (`nodes`), or of its pool slot, has its entrant
 * on that side: its first match, or a later one it reached by a bye or a win. Another place with an entrant of the same
 * name is not locked by it. The same list when nothing changes.
 */
export function fillWinnerSlots<T extends PlacedEntrant>(comps: readonly (T | null)[], matches: readonly PlacedMatch[], results: Readonly<Record<string, SourceResult | undefined>>, nodes: readonly SingleElimNode[]): readonly (T | null)[] {
  const next = comps.map((c, i) => {
    if (!c?.winnerOf) return c;
    const r = results[c.winnerOf], winner = r?.complete ? r.winner : null;
    const name = winner?.name || '', dojo = (name && winner?.dojo) || '';
    if (c.name === name && c.dojo === dojo) return c;
    if (c.name && placeStarted(i + 1, c.poolSlot, c.name, matches, nodes)) return c;
    return { ...c, name, dojo };
  });
  return next.some((c, i) => c !== comps[i]) ? next : comps;
}

/** What to write on a pool's matches that have not started so their sides are the players of their slots (`players`); only what differs. */
export function poolSides(matches: readonly (PlacedMatch & SlottedMatch)[], players: readonly (PlacedEntrant | null)[]): { index: number; set: { white?: string; wdojo?: string; red?: string; rdojo?: string } }[] {
  const at = (slot: unknown) => (slot ? players.find(p => p?.poolSlot === slot) : null);
  return matches.flatMap((m, index) => {
    if (grandChampionStarted([m])) return [];
    const white = at(m.whitePoolSlot), red = at(m.redPoolSlot);
    const set = { ...(white && (white.name !== m.white || white.dojo !== m.wdojo) ? { white: white.name, wdojo: white.dojo } : {}), ...(red && (red.name !== m.red || red.dojo !== m.rdojo) ? { red: red.name, rdojo: red.dojo } : {}) };
    return Object.keys(set).length ? [{ index, set }] : [];
  });
}

/** A side's competitor: the placed entrant, or the feeder node's winner once known; null for a bye/undecided (a pending place too). */
export function indivSide(side: SingleElimSource | null | undefined, comps: readonly (SingleElimEntrant | null | undefined)[], nodes: readonly SingleElimNode[]): SingleElimWinner | null {
  if (!side) return null;
  if (side.team) { const c = comps[side.team - 1]; return c && !isPendingPlace(c) ? { name: c.name, dojo: c.dojo } : null; }
  if (side.ref) { const n = nodes.find(x => x.id === side.ref); return n && n.winner ? n.winner : null; }
  return null;
}

/** Field values syncIndividualSingleElim writes on an unfinished bout (keys in legacy write order). */
export interface SingleElimUpdate<C extends string = string> {
  index: number;
  set: { position?: string; court?: C | CourtId; bracketSlot?: number; red?: string; rdojo?: string; white?: string; wdojo?: string; ready?: boolean };
}

/**
 * Plans filling the bracket as data, repeating until nothing changes: a finished bout's
 * winner becomes its node's winner; a node with one entrant and an empty (bye) side
 * advances that entrant (a side fed by an undecided node, or a pending place, waits; one fed by a match with nobody in it is empty); other unfinished bouts
 * get their sides, round, court and slot. `winners` are assigned onto nodes[index].winner,
 * `updates[i].set` onto matches[index]; `missing` lists node ids without a Match Object
 * (once per pass, as the legacy code logged them).
 */
export function syncIndividualSingleElim<C extends string>(nodes: readonly SingleElimNode<C>[], matches: readonly SingleElimMatchLike[], comps: readonly (SingleElimEntrant | null | undefined)[], courtMode: C | 'split', moved?: (node: SingleElimNode<C>) => C | undefined): { winners: { index: number; winner: SingleElimWinner }[]; updates: SingleElimUpdate<C>[]; missing: string[] } {
  const work = nodes.map(n => ({ ...n }));
  const won = new Set<number>(), sets = new Map<number, SingleElimUpdate<C>['set']>(), missing: string[] = [];
  // A match whose two places are both empty (two No Shows) never has a winner: the match after it gets a bye, not a wait.
  const nobody = (id: string): boolean => {
    const at = work.findIndex(n => n.id === id), node = work[at];
    return !!node && !node.winner && !matches.some(m => m.singleElim && m.elimNodeId === id && m.done)
      && [node.left, node.right].every(s => !s || (s.ref ? nobody(s.ref) : !waits(s) && !indivSide(s, comps, work)));
  };
  const waits = (side: SingleElimSource | null): boolean => (!!side?.ref && !nobody(side.ref)) || (!!side?.team && isPendingPlace(comps[side.team - 1]));
  const setOf = (i: number) => { let s = sets.get(i); if (!s) sets.set(i, s = {}); return s; };
  let changed = true, guard = 0;
  while (changed && guard++ < 50) {
    changed = false;
    work.forEach((node, ni) => {
      const index = matches.findIndex(m => m.singleElim && m.elimNodeId === node.id);
      const match = matches[index];
      if (!match) { missing.push(node.id); return; }
      if (match.done) {
        const winner = winnerOf(match);
        if (winner && winner !== 'Hikiwake') {
          const next = winner === match.red ? { name: match.red, dojo: match.rdojo } : { name: match.white, dojo: match.wdojo };
          if (!node.winner || node.winner.name !== next.name) { node.winner = next; won.add(ni); changed = true; }
        }
        return;
      }
      const set = setOf(index);
      if (node.winner) { set.ready = false; return; }
      const red = indivSide(node.left, comps, work), white = indivSide(node.right, comps, work);
      if (red && !white && !waits(node.right)) { node.winner = red; won.add(ni); set.ready = false; changed = true; return; }
      if (white && !red && !waits(node.left)) { node.winner = white; won.add(ni); set.ready = false; changed = true; return; }
      set.position = node.round;
      set.court = moved?.(node) || singleElimCourtFor(courtMode, node);
      set.bracketSlot = node.slot || 0;
      set.red = red?.name || ''; set.rdojo = red?.dojo || '';
      set.white = white?.name || ''; set.wdojo = white?.dojo || '';
      set.ready = !!(red?.name && white?.name);
    });
  }
  return {
    winners: [...won].sort((a, b) => a - b).map(index => ({ index, winner: work[index]!.winner! })),
    updates: [...sets].sort((a, b) => a[0] - b[0]).map(([index, set]) => ({ index, set })),
    missing,
  };
}

/** Bracket label of a side: entrant name ('Entry n' if missing, 'Winner of <division>' for a pending place), feeder winner or 'Winner <node id>', 'BYE', 'TBD'. */
export function sideLabelGeneric(side: SingleElimSource | null | undefined, comps: readonly (SingleElimEntrant | null | undefined)[], nodes: readonly SingleElimNode[]): string {
  if (!side) return 'BYE';
  if (side.team) { const c = comps[side.team - 1]; return c ? placeLabel(c) : 'Entry ' + side.team; }
  if (side.ref) { const n = nodes.find(x => x.id === side.ref); return n && n.winner ? n.winner.name : 'Winner ' + side.ref; }
  return 'TBD';
}

/** The pending place a match's side is (`places`: drawPlaces()), or null: a bracket's by its node ('white': the right side), a pool's by its slot. */
function pendingPlaceOf(match: SlottedMatch, side: 'white' | 'red', places: readonly (PlacedEntrant | null | undefined)[], nodes: readonly SingleElimNode[]): PlacedEntrant | null {
  const node = match.singleElim ? nodes.find(n => n.id === match.elimNodeId) : null, source = side === 'white' ? node?.right : node?.left;
  const slot = match.singleElim ? null : side === 'white' ? match.whitePoolSlot : match.redPoolSlot;
  const c = source?.team ? places[source.team - 1] : slot ? places.find(p => p?.poolSlot === slot) : null;
  return c && isPendingPlace(c) ? c : null;
}

/** The divisions (keys) whose winners a match waits for on its own sides, Red's first; [] when none. */
export const pendingMatchSources = (match: SlottedMatch, places: readonly (PlacedEntrant | null | undefined)[], nodes: readonly SingleElimNode[]): string[] =>
  (['red', 'white'] as const).flatMap(side => pendingPlaceOf(match, side, places, nodes)?.winnerOf || []);

/** 'Winner of <division>' for a match's side that is a pending place, '' for any other. */
export function pendingMatchSideLabel(match: SlottedMatch, side: 'white' | 'red', places: readonly (PlacedEntrant | null | undefined)[] | null | undefined, nodes: readonly SingleElimNode[] | null | undefined): string {
  const c = pendingPlaceOf(match, side, places || [], nodes || []);
  return c ? placeLabel(c) : '';
}

// ---- "Winner of" places in a save conflict (#210) --------------------------------------------

/** One copy's draw: a bracket's entrants and nodes, or pools (the same places, by pool and slot). */
export interface PlacedDraw {
  matches?: readonly (PlacedMatch & { pool?: unknown; whitePoolSlot?: unknown; redPoolSlot?: unknown })[] | null | undefined;
  singleElimComps?: readonly (PlacedEntrant | null)[] | null | undefined;
  singleElimNodes?: readonly SingleElimNode[] | null | undefined;
  pools?: readonly { label?: unknown; players?: readonly (PlacedEntrant | null)[] | undefined }[] | null | undefined;
}
/** A place and who is put on it ('': nobody). `list`: 0 the bracket's entrants, n the n-th pool's players. */
export interface CarriedPlace { list: number; index: number; name: string; dojo: string }

/** A draw's places as a CarriedPlace names them: the bracket's entrants, then each pool's players. */
export const placeLists = (d: PlacedDraw) => [d.singleElimComps || [], ...(d.pools || []).map(p => p.players || [])];

/** Whether a match of `at`'s place has started with its player on that side, in `draw`. */
export function carriedPlaceStarted(draw: PlacedDraw, at: CarriedPlace): boolean {
  const pool = at.list ? draw.pools?.[at.list - 1] : null, slot = at.list ? poolPlayerSlot(pool?.players?.[at.index], at.index) : undefined;
  return placeStarted(at.index + 1, slot, at.name, (draw.matches || []).filter(m => !at.list || m.pool === pool?.label), draw.singleElimNodes || []);
}

/**
 * The "Winner of" places `server` has empty and `mine` has filled with a player whose match has started there (`started`
 * false: with any player). None unless both draws have the same places: the same sources, and the same players on the others.
 */
export function placesToCarry(server: PlacedDraw, mine: PlacedDraw, started = true): CarriedPlace[] {
  const theirs = placeLists(server), ours = placeLists(mine);
  if (!ours.some(hasWinnerSlots)) return [];
  const places = (d: PlacedDraw, lists: ReturnType<typeof placeLists>) => JSON.stringify([(d.pools || []).map(p => p.label),
    lists.map(l => l.map((c, i) => c && [c.winnerOf || [c.name, c.dojo], poolPlayerSlot(c, i)]))]);
  if (places(server, theirs) !== places(mine, ours)) return [];
  return ours.flatMap((l, list) => l.flatMap((c, index) => {
    if (!c?.winnerOf || !c.name || theirs[list]![index]!.name) return [];
    const at = { list, index, name: c.name, dojo: c.dojo };
    return !started || carriedPlaceStarted(mine, at) ? [at] : [];
  }));
}

/**
 * `draw` with `places` put on it: the entrants, the nodes (their winners found again, so a bye follows its place) and the
 * sides to write on its unfinished matches.
 */
export function putPlaces(draw: PlacedDraw, places: readonly CarriedPlace[]) {
  const matches = draw.matches || [], updates: { index: number; set: SingleElimUpdate['set'] }[] = [];
  const put = (l: readonly (PlacedEntrant | null)[], list: number) => l.map((c, i) => {
    const p = places.find(x => x.list === list && x.index === i);
    return p ? { ...c, name: p.name, dojo: p.dojo } : c;
  });
  const singleElimComps = put(draw.singleElimComps || [], 0), pools = (draw.pools || []).map((p, i) => ({ ...p, players: put(p.players || [], i + 1) }));
  // A node without a match (an old save) keeps its winner: there is no result to find it from.
  const nodes = (draw.singleElimNodes || []).map(n => ({ ...n, winner: matches.some(m => m.singleElim && m.elimNodeId === n.id) ? null : n.winner }));
  const plan = syncIndividualSingleElim(nodes, matches, singleElimComps, 'A');
  const singleElimNodes = nodes.map((n, i) => ({ ...n, winner: plan.winners.find(w => w.index === i)?.winner || n.winner }));
  // The sides only: a match's round and court are not this copy's to change.
  plan.updates.forEach(({ index, set: { position, court, bracketSlot, ...set } }) => updates.push({ index, set }));
  places.filter(p => p.list).forEach(p => {
    const pool = pools[p.list - 1]!, slot = poolPlayerSlot(pool.players[p.index], p.index);
    matches.forEach((m, index) => {
      if (m.done || m.pool !== pool.label) return;
      if (m.whitePoolSlot === slot) updates.push({ index, set: { white: p.name, wdojo: p.dojo } });
      if (m.redPoolSlot === slot) updates.push({ index, set: { red: p.name, rdojo: p.dojo } });
    });
  });
  return { singleElimComps, singleElimNodes, pools, updates };
}

/**
 * The bouts of a bracket that a withdrawal finished (`withdrawn` lost F F) with a player, of either side, who is no longer the
 * one the bracket sends, or is missing: the bout before was undone or won by the other player (#307). By index into the draw's
 * matches. The app reopens them, and the withdrawal is recorded again once the opponent is known. A bout with any other points is never one.
 */
export function movedFusenBouts(draw: PlacedDraw, withdrawn: readonly { name: string; dojo: string }[]): number[] {
  const matches = [...(draw.matches || [])], moved: number[] = [];
  const same = (a: { name: string; dojo?: string } | null, name?: string, dojo?: string) => !!a && a.name === name && (a.dojo || '') === (dojo || '');
  const fusen = (won?: readonly unknown[], lost?: readonly unknown[]) => won?.length === 2 && won.every(p => p === 'F') && !lost?.length;
  /** The entrants who can reach a side. */
  const from = (side: SingleElimSource | null | undefined, comps: readonly (PlacedEntrant | null)[], nodes: readonly SingleElimNode[]): (PlacedEntrant | null)[] => {
    if (side?.team) return [comps[side.team - 1] || null];
    const n = side?.ref ? nodes.find(x => x.id === side.ref) : null;
    return n ? [...from(n.left, comps, nodes), ...from(n.right, comps, nodes)] : [];
  };
  if (!withdrawn.length || !draw.singleElimComps?.length) return moved;
  for (;;) {
    // The winners from the results alone, without the bouts found so far: a later one may depend on them.
    const { singleElimComps, singleElimNodes } = putPlaces({ ...draw, matches }, []);
    const index = matches.findIndex(m => {
      const node = m.singleElim && m.done && !m.wt && !m.rt ? singleElimNodes.find(n => n.id === m.elimNodeId) : null;
      if (!node) return false;
      const sent = (side: SingleElimSource | null) => indivSide(side, singleElimComps, singleElimNodes);
      const [lost, name, dojo] = fusen(m.wp, m.rp) ? [node.left, m.red, m.rdojo] as const : fusen(m.rp, m.wp) ? [node.right, m.white, m.wdojo] as const : [null];
      // An Undo of the bout before empties the side of a player who withdrew after it: then it is one who could have got there.
      const byWithdrawal = !!lost && withdrawn.some(w => (name ? same(w, name, dojo) : from(lost, singleElimComps, singleElimNodes).some(c => same(c, w.name, w.dojo))));
      return byWithdrawal && !(same(sent(node.right), m.white, m.wdojo) && same(sent(node.left), m.red, m.rdojo));
    });
    if (index < 0) return moved;
    moved.push(index);
    matches[index] = { ...matches[index]!, done: false, wp: [], rp: [] };
  }
}
