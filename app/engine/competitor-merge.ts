import type { CompetitorRow } from './generation.ts';
import { cloneJson } from './sync-helpers.ts';

// Rows have no id, but Registration only appends rows, edits them in place, removes one or replaces the
// list: it never reorders. So each side's rows are matched to the base's by aligning the lists in order,
// which also follows renames, blank rows and duplicates (a lookup by name would not).

/** A missing field and an empty one are the same value. */
const sameValue = (a: unknown, b: unknown) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '');
const nameOf = (row: CompetitorRow) => String(row.name ?? '').trim();
const entryOf = (row: CompetitorRow) => JSON.stringify([nameOf(row), row.dojo ?? '', row.division ?? '']);
/** The row's filled-in fields as text, whatever their order. */
const keyOf = (row: CompetitorRow) => JSON.stringify(Object.entries(row).filter(([, v]) => !sameValue(v, '')).sort(([a], [b]) => (a < b ? -1 : 1)));

// Alignment costs. Adding or removing a blank row costs next to nothing, so blanks never outweigh a match by name.
// A rename (20) costs the same as a removal plus an addition and wins only the tie, so it never pulls other rows out of
// place; typing into a blank (10) is cheaper than swapping it (11).
const ADD_OR_REMOVE = 10, ADD_OR_REMOVE_BLANK = 1, SAME_NAME = 5, RENAMED = 20;

/** For each base row, the index of the same row in `side` (-1: removed there). */
function alignRows(base: readonly CompetitorRow[], side: readonly CompetitorRow[]): number[] {
  const describe = (row: CompetitorRow) => ({ key: keyOf(row), name: nameOf(row), entry: entryOf(row), group: JSON.stringify([row.dojo ?? '', row.division ?? '']) });
  const from = base.map(describe), to = side.map(describe);
  const aloneCost = (row: { name: string }) => (row.name ? ADD_OR_REMOVE : ADD_OR_REMOVE_BLANK);
  const pairCost = (i: number, j: number) => {
    const a = from[i]!, b = to[j]!;
    if (a.key === b.key) return 0;
    if (!a.name) return aloneCost(b);
    if (a.name === b.name) return SAME_NAME;
    if (a.group !== b.group) return Infinity;
    return b.name ? RENAMED : ADD_OR_REMOVE; // no name any more: the name was cleared
  };
  // cost[i][j]: the cheapest way to match the base rows from i on with the side's rows from j on.
  const cost = Array.from({ length: from.length + 1 }, () => Array<number>(to.length + 1).fill(0));
  for (let i = from.length; i >= 0; i--) {
    for (let j = to.length; j >= 0; j--) {
      if (i === from.length && j === to.length) continue;
      cost[i]![j] = Math.min(
        i < from.length ? cost[i + 1]![j]! + aloneCost(from[i]!) : Infinity,
        j < to.length ? cost[i]![j + 1]! + aloneCost(to[j]!) : Infinity,
        i < from.length && j < to.length ? cost[i + 1]![j + 1]! + pairCost(i, j) : Infinity);
    }
  }
  const match = from.map(() => -1), used = new Set<number>();
  const pair = (i: number, j: number) => { used.delete(match[i]!); match[i] = j; used.add(j); };
  // On a tie the rows are paired where they stand, so identical rows keep their position.
  for (let i = 0, j = 0; i < from.length && j < to.length;) {
    if (cost[i]![j] === cost[i + 1]![j + 1]! + pairCost(i, j)) pair(i++, j++);
    else if (cost[i]![j] === cost[i + 1]![j]! + aloneCost(from[i]!)) i++;
    else j++;
  }
  const inOrder = [...match];
  // Removed and typed in again further down: still the same competitor.
  from.forEach((a, i) => {
    if (match[i]! >= 0 || !a.name) return;
    const j = to.findIndex((b, k) => !used.has(k) && b.entry === a.entry);
    if (j >= 0) pair(i, j);
  });
  // New rows go to the end, so a new row just before a kept blank is that blank filled in, and the blank
  // after it is a new one (a blank filled in and + 5 Rows pressed, in one save).
  let next = 0;
  inOrder.forEach((j, i) => {
    if (j < 0) return;
    if (!from[i]!.name) for (let k = next; k < j; k++) if (!used.has(k)) { pair(i, k); break; }
    next = match[i]! + 1;
  });
  return match;
}

/**
 * Three-way merge of the registered competitors, row by row (#287): `local` and `server` against the copy both
 * started from. Rows added on either side are all kept, and a row or field changed on one side only keeps that
 * change. What both sides changed differently (also removed here, edited there) keeps the server's version and
 * adds `label` to `conflicts`. Server order, then this device's new rows. The lists passed in are not changed.
 */
export function mergeCompetitorRows<C extends CompetitorRow>(
  server: C[], local: C[], base: C[], label: string, conflicts: string[],
): C[] {
  const sameRow = (a: C, b: C) => keyOf(a) === keyOf(b);
  const sameList = (a: C[], b: C[]) => a.length === b.length && a.every((row, i) => sameRow(row, b[i]!));
  if (sameList(local, base) || sameList(local, server)) return server;
  if (sameList(server, base)) return cloneJson(local);

  const conflict = () => { if (!conflicts.includes(label)) conflicts.push(label); };
  const mergeFields = (theirs: C, ours: C, before: Partial<CompetitorRow>): C => {
    const s = { ...theirs }, l = ours, b = before as Partial<C>;
    (Object.keys({ ...s, ...l }) as (keyof C)[]).forEach(k => {
      if (sameValue(l[k], b[k]) || sameValue(l[k], s[k])) return;
      if (sameValue(s[k], b[k])) s[k] = l[k];
      else conflict();
    });
    return s;
  };

  const sameDojo = (a: C, b: C) => sameValue(a.dojo, b.dojo);
  const samePerson = (a: C, b: C) => !!nameOf(a) && nameOf(a) === nameOf(b) && sameValue(a.division, b.division) && (sameDojo(a, b) || !a.dojo || !b.dojo);
  const toServer = alignRows(base, server), toLocal = alignRows(base, local);
  // Ben -> Dee looks like a rename, but when Dee is new on the other side too, Ben was removed and Dee added.
  // Both sides turning the same row into Dee stays a rename.
  const replacedRows = (side: C[], to: number[], other: C[], toOther: number[]) => {
    const notNew = new Set(toOther.filter((j, i) => j >= 0 && nameOf(other[j]!) === nameOf(base[i]!)));
    return [...base.keys()].filter(i => {
      const row = side[to[i]!], theirs = other[toOther[i]!];
      if (!row || !nameOf(base[i]!) || nameOf(row) === nameOf(base[i]!) || (theirs && samePerson(row, theirs))) return false;
      return other.some((o, k) => !notNew.has(k) && samePerson(row, o));
    });
  };
  const replacedThere = replacedRows(server, toServer, local, toLocal), replacedHere = replacedRows(local, toLocal, server, toServer);
  replacedThere.forEach(i => { toServer[i] = -1; });
  replacedHere.forEach(i => { toLocal[i] = -1; });
  const merged: (C | null)[] = [...server]; // by server position; null: removed
  const known = { server: new Set<number>(), local: new Set<number>() }; // rows that are not additions
  const fillsBlankAt = new Map<number, number>(); // a local row typed into a blank the server left alone: that blank's position
  base.forEach((before, i) => {
    const si = toServer[i]!, li = toLocal[i]!, theirs = server[si], ours = local[li];
    const theyChanged = !!theirs && !sameRow(theirs, before), weChanged = !!ours && !sameRow(ours, before);
    if (!nameOf(before)) {
      // A blank row is nobody yet: what each side typed into it is an addition, so two people are both kept.
      if (!theyChanged) known.server.add(si);
      if (!weChanged) known.local.add(li);
      if (theirs && !theyChanged && (weChanged || !ours)) merged[si] = null;
      if (theirs && !theyChanged && weChanged) fillsBlankAt.set(li, si);
      return;
    }
    known.server.add(si);
    known.local.add(li);
    if (theirs && ours) merged[si] = mergeFields(theirs, ours, before);
    else if (theyChanged || weChanged) conflict(); // removed on one side, edited on the other: the server's version
    else if (theirs) merged[si] = null;
  });

  // The same person added on both sides is one row.
  const theirNew = new Set([...server.keys()].filter(i => !known.server.has(i)));
  const ourNew = new Set([...local.keys()].filter(i => !known.local.has(i)));
  const tests = [sameRow, (a: C, b: C) => samePerson(a, b) && sameDojo(a, b), samePerson];
  tests.forEach(test => ourNew.forEach(li => {
    const si = [...theirNew].find(i => test(server[i]!, local[li]!));
    if (si === undefined) return;
    merged[si] = mergeFields(server[si]!, local[li]!, { status: 'Registered' }); // against a new, empty row
    theirNew.delete(si);
    ourNew.delete(li);
  }));

  const last: C[] = [];
  ourNew.forEach(li => {
    const row = cloneJson(local[li]!), at = fillsBlankAt.get(li);
    if (at === undefined) last.push(row);
    else merged[at] = row;
  });
  return [...merged.filter(row => row !== null), ...last];
}

type Row = Record<string, unknown>;
/** Rows of another list merged as competitors are: `to` renames a row's fields to a competitor's, `back` undoes it. */
function mergeRowsAs(to: Record<string, string>, server: Row[], local: Row[], base: Row[], label: string, conflicts: string[]): Row[] {
  const back = Object.fromEntries(Object.entries(to).map(([from, as]) => [as, from]));
  const renamed = (names: Record<string, string>) => (row: Row): Row => Object.fromEntries(Object.entries(row).map(([k, v]) => [names[k] || k, v]));
  const [s, l, b] = [server, local, base].map(list => list.map(renamed(to)) as unknown as CompetitorRow[]);
  return mergeCompetitorRows(s!, l!, b!, label, conflicts).map(row => renamed(back)(row as unknown as Row));
}
/** Exhibition matches (#331): White stands for the name, Red for the dojo, so the same White against another Red is another match. */
export const mergeExhibitionRows = (server: Row[], local: Row[], base: Row[], label: string, conflicts: string[]) =>
  mergeRowsAs({ white: 'name', red: 'dojo' }, server, local, base, label, conflicts);
/** Awards (#331): the award stands for the division, so one person can have two awards. An award without a name yet is a blank row. */
export const mergeAwardRows = (server: Row[], local: Row[], base: Row[], label: string, conflicts: string[]) =>
  mergeRowsAs({ award: 'division' }, server, local, base, label, conflicts);
