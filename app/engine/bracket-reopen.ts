// Reopen a finished bracket match (#215, "edit result"): the director put a wrong result in, or the match was finished by
// mistake. Reopening resets that match and every later round it feeds, so the bracket can be played on from there. Nothing
// new is saved: the fields below are only reset on matches that already exist. Pure; applying the plan is the caller's job.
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
