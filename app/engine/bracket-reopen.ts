// Reopen a finished bracket match (#215, "edit result"): the director put a wrong result in, or the match was finished by
// mistake. Reopening resets that match and every later round it feeds, so the bracket can be played on from there. Nothing
// new is saved: the fields below are only reset on matches that already exist. Pure; applying the plan is the caller's job.
import { matchSyncIdentity } from './integrity.ts';
import type { HealthMatch, HealthNode } from './bracket-health.ts';

/** The fields a finished match gets back to "not played yet". `completedResult` is removed, not set. */
export const REOPEN_SET = Object.freeze({ done: false, winner: '', wp: [] as string[], rp: [] as string[], wt: 0, rt: 0 });
/** `scoredBy` (the scorer's claim) goes too: an in-progress later match loses its claim with its points. */
export const REOPEN_REMOVE = Object.freeze(['completedResult', 'scoredBy']);

export interface ReopenStep {
  /** The match's index in the division's list. */
  index: number; nodeId: string;
  /** For the confirmation: "Semifinal 1" and the two sides as they are now. */
  label: string; white: string; red: string;
  /** A later match that was already being scored (points or a scorer's claim, not finished): reset with the rest. */
  inProgress: boolean;
}
export interface ReopenPlan {
  /** The reopened match first, then later rounds. Finished matches, and later matches already being scored. */
  steps: ReopenStep[];
  /** The target node and every later node it feeds: their stored winners (single elimination) are cleared. */
  nodeIds: string[];
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
/** Points, a timer or a scorer's claim on a match that is not finished: somebody is already scoring it. */
const started = (m: HealthMatch): boolean => {
  const x = m as { wp?: unknown; rp?: unknown; wt?: unknown; rt?: unknown; scoredBy?: unknown };
  return (Array.isArray(x.wp) && x.wp.length > 0) || (Array.isArray(x.rp) && x.rp.length > 0) || Number(x.wt) > 0 || Number(x.rt) > 0 || !!x.scoredBy;
};
const nodeOf = (m: HealthMatch): string => text(m.elimNodeId) || text(m.champNodeId);

/**
 * What reopening the finished match of `nodeId` resets: that match, plus the finished matches of every later node that
 * (directly or through other nodes) takes its winner. Returns null when there is nothing to reopen: no such node, the
 * node has no match, or its match is not finished. Team brackets (several bouts per node) are not planned here.
 */
export function planReopen(matches: readonly (HealthMatch & { type?: unknown })[], nodes: readonly HealthNode[] | null | undefined, nodeId: string): ReopenPlan | null {
  if (!nodes || !Array.isArray(matches) || !nodes.some(n => n.id === nodeId)) return null;
  const at = (id: string) => matches.findIndex(m => !!m && typeof m === 'object' && !m.tiebreak && nodeOf(m) === id);
  const own = at(nodeId);
  if (own < 0 || !matches[own]!.done || text((matches[own] as { teamNodeId?: unknown }).teamNodeId)) return null;
  const set: string[] = [nodeId];
  // Later rounds: a node that has a set node as a side's feeder, until nothing new joins (a bracket is shallow).
  for (let grew = true; grew;) {
    grew = false;
    for (const n of nodes) {
      if (set.includes(n.id)) continue;
      if ([n.left, n.right].some(side => side?.ref && set.includes(side.ref))) { set.push(n.id); grew = true; }
    }
  }
  const steps: ReopenStep[] = [];
  for (const id of set) {
    const index = at(id), node = nodes.find(n => n.id === id)!;
    if (index < 0) continue;
    const m = matches[index]!;
    const inProgress = !m.done && id !== nodeId && started(m);
    if (!m.done && !inProgress) continue;
    steps.push({ index, nodeId: id, label: text(m.position) || node.round || id, white: text(m.white), red: text(m.red), inProgress });
  }
  return { steps, nodeIds: set };
}

/** What a score changes besides its own match: the open match and its pad (`matches` is the open division's list again), and the bracket. */
const FOLLOWS_A_SCORE = new Set(['matches', 'score', 'current', 'currentDivision', 'currentByDivision', 'courtState', 'courtActiveDivision', 'singleElimNodes', 'championshipNodes']);
/** The fields of a later match that the winner before it fills. */
const ADVANCED_FIELDS = new Set(['white', 'red', 'wdojo', 'rdojo', 'ready']);

/**
 * One court's Undo or Redo list without the parts that touch the reopened matches (`ids`: their matchSyncIdentity, `indexes`:
 * their places in the division's list). Undo of a score on a reopened match would land on a result that no longer exists
 * (a Redo of "Finish" would bring back the old winner). A patch is theirs by the match's identity, or by its index when it
 * carries none. An entry's matchOps for the division keeps its inserts and removes of other matches and only loses the
 * field patches of the reopened ones; an insert or remove of a reopened match itself drops the division's matchOps from
 * that entry. An entry left with only what followed from that score is dropped (#319: the winner in the next round, the court's
 * place, the score pad): its Undo would take a player out of a later match that has the reopened match's old winner again, and
 * put the old points on the pad. `keepSides` (a Reopen): the players of a reset match stay with the matches before it, which can
 * still be taken back. `corrected`: the ones of `ids` whose result was corrected (#13). The match stays, so an entry that made it
 * keeps doing so (or a save conflict would lose the bouts made with it), and an entry that scored it goes whole: what its finish
 * made is made again from the corrected result. Returns `stack` itself when nothing changes.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function forgetReopenedHistory(stack: any[], div: string, ids: readonly string[], indexes: readonly number[], keepSides = false, corrected: readonly string[] = []): any[] {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const mine = (p: any) => p?.path?.[0] === 'allMatches' && p.path[1] === div && (p.matchIdentity ? ids.includes(p.matchIdentity) : indexes.includes(Number(p.path[2])))
    && !(keepSides && ADVANCED_FIELDS.has(p.path[3]));
  const gone = (id: string) => ids.includes(id) && !corrected.includes(id);
  const touches = (op: any) => [...(op?.remove || []), ...(op?.insert || []).map((i: any) => matchSyncIdentity(i?.match))].some(gone);
  const scored = (a: any, op: any) => [...a.patches, ...(op?.patches || [])].some((p: any) => mine(p) && corrected.includes(p.matchIdentity));
  const emptyOp = (op: any) => !op || !((op.insert || []).length || (op.remove || []).length || (op.patches || []).length);
  const follows = (p: any) => FOLLOWS_A_SCORE.has(p?.path?.[0]) || (corrected.length > 0 && p?.path?.[0] === 'teamBracketNodes') || (p?.path?.[0] === 'allMatches' && ADVANCED_FIELDS.has(p.path[3]));
  const next = stack.map((a: any) => {
    if (!a || !Array.isArray(a.patches)) return a;
    const op = a.matchOps?.[div];
    if (!a.patches.some(mine) && !(op && (touches(op) || (op.patches || []).some(mine)))) return a;
    const { [div]: _gone, ...otherOps } = a.matchOps || {};
    const kept = op && (corrected.length || !touches(op)) ? { ...op, patches: (op.patches || []).filter((p: any) => !mine(p)) } : null;
    // A bout that a correction made needless goes from the entry that made it; what else that entry did can still be taken back.
    if (kept && touches(op)) {
      const stays = (i: any) => !gone(matchSyncIdentity(i?.match));
      Object.assign(kept, { insert: (op.insert || []).filter(stays), remove: (op.remove || []).filter((id: string) => !gone(id)), ...(op.restore ? { restore: op.restore.filter(stays) } : {}) });
    }
    const ops = kept && !emptyOp(kept) ? { ...otherOps, [div]: kept } : otherOps;
    const { matchOps: _old, ...rest } = a, patches = a.patches.filter((p: any) => !mine(p));
    if (patches.every(follows) && Object.values(ops).every((o: any) => (scored(a, op) || !o?.insert?.length && !o?.remove?.length) && (o?.patches || []).every(follows))) return { patches: [] };
    return { ...rest, patches, ...(Object.keys(ops).length ? { matchOps: ops } : {}) };
  }).filter((a: any) => !a || !Array.isArray(a.patches) || a.patches.length || Object.keys(a.matchOps || {}).length);
  return next.length !== stack.length || next.some((a: any, i: number) => a !== stack[i]) ? next : stack;
}

/**
 * One court's Undo or Redo list without `div`'s pool tiebreaks (#210): another player came into the pool, so they are gone and
 * are made again between others. In the Undo list only their parts go: the finish that made them can still be taken back. In
 * the Redo list (`redo`) that whole entry goes: the finish done again would leave the pool without its tiebreaks. Returns `stack` itself
 * when nothing changes.
 */
export function forgetTiebreakHistory(stack: any[], div: string, redo: boolean): any[] {
  const isTiebreak = (id: unknown) => String(id || '').startsWith('tiebreak:');
  const made = (list: any[] | undefined) => (list || []).filter((i: any) => isTiebreak(matchSyncIdentity(i?.match)));
  const mine = (p: any) => p?.path?.[0] === 'allMatches' && p.path[1] === div && isTiebreak(p.matchIdentity);
  const next = stack.flatMap((a: any) => {
    if (!a || !Array.isArray(a.patches)) return [a];
    const op = a.matchOps?.[div], makes = !!op && (made(op.insert).length > 0 || (op.remove || []).some(isTiebreak));
    if (makes && redo) return [];
    if (!makes && !a.patches.some(mine) && !(op?.patches || []).some(mine)) return [a];
    const { matchOps, ...rest } = a, { [div]: _was, ...ops } = matchOps || {};
    if (op) {
      const kept = { ...op, insert: (op.insert || []).filter((i: any) => !made([i]).length), remove: (op.remove || []).filter((id: string) => !isTiebreak(id)), patches: (op.patches || []).filter((p: any) => !mine(p)) };
      if (op.restore) kept.restore = op.restore.filter((i: any) => !made([i]).length);
      if (kept.insert.length || kept.remove.length || kept.patches.length) ops[div] = kept;
    }
    const patches = a.patches.filter((p: any) => !mine(p));
    return patches.length || Object.keys(ops).length ? [{ ...rest, patches, ...(Object.keys(ops).length ? { matchOps: ops } : {}) }] : [];
  });
  return next.length !== stack.length || next.some((a: any, i: number) => a !== stack[i]) ? next : stack;
}
/* eslint-enable @typescript-eslint/no-explicit-any */
