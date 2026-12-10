// Is a bracket in a state the rules cannot produce? (#215, problem 4.) A finished bracket match must have both sides, and
// each side's feeder match (the earlier round's match whose winner plays here) must be finished too. The 11/21 Final was
// finished with an empty red side while its semifinal was open (a stale merge, now guarded in #264): the app showed
// "DONE" and Results and the Grand Champion used it. This is the check that finds such a match, whatever the cause.
// Pure: callers pass the division's matches and nodes in; where the findings are shown is the caller's job.

/** The fields of a bracket match the check reads (individual single elimination and championship, and team brackets). */
export interface HealthMatch {
  done?: unknown; white?: unknown; red?: unknown; teamWhite?: unknown; teamRed?: unknown; position?: unknown;
  elimNodeId?: unknown; champNodeId?: unknown; teamNodeId?: unknown; tiebreak?: unknown;
}
/** A bracket node's two sides: `ref` names the feeder node whose winner plays here. */
export interface HealthNode { id: string; round?: string; left?: { ref?: string | null | undefined } | null; right?: { ref?: string | null | undefined } | null }
export interface BracketProblem {
  division: string; nodeId: string; kind: 'empty-side' | 'feeder-open';
  /** The finished match (index into the division's matches). */
  index: number; text: string;
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const nodeOf = (m: HealthMatch): string => text(m.elimNodeId) || text(m.champNodeId) || text(m.teamNodeId);
const label = (m: HealthMatch, node: HealthNode): string => text(m.position) || node.round || node.id;

/**
 * Finished matches of a bracket that cannot be right: a side is empty, or a feeder match is not finished. A feeder with
 * no match at all is a bye (nobody plays it) and is fine. Several bouts of one team match are checked as the match: it is
 * finished when all its bouts are, and its sides are the team names.
 */
export function findBracketProblems(division: string, matches: readonly HealthMatch[], nodes: readonly HealthNode[] | null | undefined): BracketProblem[] {
  const problems: BracketProblem[] = [];
  if (!nodes || !nodes.length || !Array.isArray(matches)) return problems;
  const byNode = new Map<string, { m: HealthMatch; index: number }[]>();
  matches.forEach((m, index) => {
    if (!m || typeof m !== 'object' || m.tiebreak) return;
    const id = nodeOf(m);
    if (id) byNode.set(id, [...(byNode.get(id) || []), { m, index }]);
  });
  const finished = (id: string): boolean => (byNode.get(id) || []).every(x => !!x.m.done);
  // A bracket creates a match for every node, so a bye node's match exists but is never played: unfinished, with no
  // names (or not yet ready). Only a feeder match that has both sides and is not finished is really open.
  const bothSides = (m: HealthMatch): boolean => !!(text(m.teamNodeId) ? text(m.teamWhite) && text(m.teamRed) : text(m.white) && text(m.red));
  const open = (id: string): boolean => (byNode.get(id) || []).some(x => !x.m.done && bothSides(x.m));
  for (const node of nodes) {
    const own = byNode.get(node.id) || [];
    if (!own.length || !finished(node.id)) continue;
    const first = own[0]!;
    const isTeam = !!text(first.m.teamNodeId);
    const white = text(isTeam ? first.m.teamWhite : first.m.white), red = text(isTeam ? first.m.teamRed : first.m.red);
    const name = label(first.m, node);
    if (!white || !red) {
      problems.push({ division, nodeId: node.id, kind: 'empty-side', index: first.index, text: `${division}: ${name} is finished but its ${!white && !red ? 'sides are' : (!white ? 'white side is' : 'red side is')} empty.` });
      continue;
    }
    for (const side of [node.left, node.right]) {
      const ref = side?.ref;
      if (!ref || !byNode.has(ref) || !open(ref)) continue;
      const feeder = nodes.find(n => n.id === ref);
      problems.push({ division, nodeId: node.id, kind: 'feeder-open', index: first.index, text: `${division}: ${name} is finished but ${feeder ? label(byNode.get(ref)![0]!.m, feeder) : ref} (which feeds it) is not.` });
    }
  }
  return problems;
}

/** Every division's bracket nodes, by division: individual single elimination, championship, team brackets. */
export interface BracketNodeSets {
  singleElimNodes?: Record<string, readonly HealthNode[] | null | undefined> | null;
  championshipNodes?: Record<string, readonly HealthNode[] | null | undefined> | null;
  teamBracketNodes?: Record<string, readonly HealthNode[] | null | undefined> | null;
}

/**
 * findBracketProblems() over every division of the tournament, in the order of `allMatches`. A division has one kind of
 * bracket (single elimination, championship after pools, or a team bracket); the first it has nodes for is checked.
 */
export function findAllBracketProblems(allMatches: Record<string, readonly HealthMatch[] | null | undefined> | null | undefined, sets: BracketNodeSets): BracketProblem[] {
  const out: BracketProblem[] = [];
  for (const division of Object.keys(allMatches || {})) {
    const nodes = [sets.singleElimNodes, sets.championshipNodes, sets.teamBracketNodes].map(s => s?.[division]).find(n => Array.isArray(n) && n.length);
    out.push(...findBracketProblems(division, allMatches![division] || [], nodes));
  }
  return out;
}
