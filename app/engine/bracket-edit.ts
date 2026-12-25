// Editing a single-elimination bracket's draw by hand, to match a draw made on paper (#118): two players swap places
// before the first match starts. Pure: it reads the stored places and nodes and returns new lists; nothing is applied here.
import { clubGroup } from './pools.ts';
import { matchStarted } from './match-courts.ts';
import type { SingleElimEntrant, SingleElimSource, SingleElimTemplateNode } from './single-elim.ts';

type Places<T> = readonly (T | null | undefined)[];

/** One side of a match in the editor: a place (1-based) and who is on it, or where its player comes from. */
export type BracketEditSide =
  | { kind: 'player'; place: number; name: string; dojo: string }
  /** A place left empty by a No Show or a removed player. */
  | { kind: 'empty'; place: number }
  | { kind: 'winner'; ref: string }
  | { kind: 'bye' };
/** A match with at least one player's place on it; `red` is the bracket's upper (left) side. */
export interface BracketEditMatch { id: string; round: string; red: BracketEditSide; white: BracketEditSide }

/** Whether the bracket can still be edited: none of its matches has a point, a hansoku or a result. */
export function bracketEditable(matches: readonly object[] | null | undefined): boolean {
  return !!matches?.length && !matches.some(matchStarted);
}

/** The matches players start in, in the bracket's order (play-ins first). */
export function bracketEditMatches(places: Places<SingleElimEntrant>, nodes: readonly SingleElimTemplateNode[]): BracketEditMatch[] {
  const side = (s: SingleElimSource | null): BracketEditSide => {
    if (s?.team) { const c = places[s.team - 1]; return c ? { kind: 'player', place: s.team, name: c.name, dojo: c.dojo || '' } : { kind: 'empty', place: s.team }; }
    return s?.ref ? { kind: 'winner', ref: s.ref } : { kind: 'bye' };
  };
  return nodes.filter(n => n.left?.team || n.right?.team).map(n => ({ id: n.id, round: n.round, red: side(n.left), white: side(n.right) }));
}

/** `places` with the players of places `a` and `b` (1-based) swapped; the same list when either place has no player or they are one place. */
export function swapBracketPlaces<T>(places: Places<T>, a: number, b: number): Places<T> {
  const x = places[a - 1], y = places[b - 1];
  if (!x || !y || a === b) return places;
  return places.map((c, i) => (i === a - 1 ? y : i === b - 1 ? x : c));
}

/** The matches where two players of one club (as the draw separates clubs) meet in their first match. */
export function sameClubMatches(matches: readonly BracketEditMatch[]): { id: string; red: string; white: string }[] {
  return matches.flatMap(({ id, red, white }) => (red.kind === 'player' && white.kind === 'player' && red.dojo.trim() && clubGroup(red.dojo.trim()) === clubGroup(white.dojo.trim())
    ? [{ id, red: red.name, white: white.name }] : []));
}

/** A bracket's draw: the places (null = empty) and the template that says which places meet where. */
export interface BracketDraw { places: Places<SingleElimEntrant>; nodes: readonly Pick<SingleElimTemplateNode, 'id' | 'left' | 'right'>[] }

/**
 * Whether the match of node `nodeId` is another match in the draw `now` than in `mine`, so a score of one is not the other's:
 * a player who can reach one side of it in one draw stands elsewhere in the other (swapped, drawn again, or moved by a
 * template of another size: with 9 players P1 is place 8 against 9, with 10 it is 7 against 8), a match on the way to it is
 * another one, one draw has a place where the other waits for a winner, or `now` has no such match. A player in only one of the draws (a corrected name, a No Show, a late entry)
 * does not count.
 */
export function bracketMatchRedrawn(mine: BracketDraw, now: BracketDraw, nodeId: string): boolean {
  const key = (c: SingleElimEntrant | null | undefined) => (c?.name ? JSON.stringify([c.name, c.dojo || '']) : '');
  const everyone = (d: BracketDraw) => new Set(d.places.map(key).filter(Boolean));
  const nodeOf = (d: BracketDraw, id: string) => d.nodes.find(n => n.id === id);
  /** The players who can come out of `s`, by the places that lead to it. */
  const reach = (d: BracketDraw, s: SingleElimSource | null | undefined, seen: string[] = []): string[] => {
    if (s?.team) return [key(d.places[s.team - 1])].filter(Boolean);
    const node = s?.ref && !seen.includes(s.ref) ? nodeOf(d, s.ref) : undefined;
    return node ? [node.left, node.right].flatMap(x => reach(d, x, [...seen, node.id])) : [];
  };
  const inMine = everyone(mine), inNow = everyone(now);
  const redrawn = (id: string, seen: string[] = []): boolean => {
    const a = seen.includes(id) ? undefined : nodeOf(mine, id), b = nodeOf(now, id);
    if (!a) return false;
    if (!b) return true;
    return (['left', 'right'] as const).some(side => {
      // A direct place in one draw, the winner of an earlier match in the other (a late entry made a play-in of it).
      if (!!a[side]?.team !== !!b[side]?.team) return true;
      const was = reach(mine, a[side]), is = reach(now, b[side]), ref = a[side]?.ref;
      return was.some(x => inNow.has(x) && !is.includes(x)) || is.some(x => inMine.has(x) && !was.includes(x)) || (!!ref && redrawn(ref, [...seen, id]));
    });
  };
  return redrawn(nodeId);
}
