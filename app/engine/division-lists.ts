// The division lists a rename rewrites and the standard divisions (#15 PR 9). No imports: the store's `tournament` slice
// (app/store, bundled on its own into app.js, docs/STORE.md section 5) uses these, and must not pull in the rest of the
// engine. app/engine/divisions.ts builds the whole rename on them (renamedDivisionState()). Pure.

import { type CourtId } from './courts.ts';

/** One rename, as recorded in state.divisionRenames. */
export interface DivisionRename { id: string; from: string; to: string }

/**
 * The standard divisions a new tournament starts with: name, format, court (#15 PR 9: here so the store's initial
 * `tournament` slice and app/modules/app-state.ts build the same values).
 */
export const DIVISION_PRESETS: readonly (readonly [string, string, CourtId])[] = [
  ['Yonenbu (11 years and under)', 'Round Robin', 'A'], ['Shonenbu (12–14 years old)', 'Round Robin', 'A'],
  ['Seinenbu (15+ years without dan)', 'Round Robin', 'A'], ['Women’s Open', 'Round Robin', 'B'],
  ['Yudansha 1–3 Dan', 'Round Robin', 'A'], ['Yudansha 4 Dan+', 'Round Robin', 'B'], ['Masters Open (50+ years old)', 'Round Robin', 'B'],
];

/** The division lists of a state (the part the store holds). */
export interface DivisionRecords {
  divisions?: string[] | undefined;
  divisionTypes?: Record<string, string> | undefined;
  divisionCourts?: Record<string, string> | undefined;
}

function renameKey<T>(record: Record<string, T>, from: string, to: string): Record<string, T> {
  if (!Object.hasOwn(record, from)) return record;
  // Rebuilt in key order, so the renamed key keeps its place (a stable JSON for the three-way merge).
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(record)) {
    if (k === from) { if (!Object.hasOwn(out, to) && !Object.hasOwn(record, to)) out[to] = v; }
    else out[k] = v;
  }
  return out;
}

/**
 * The running order, formats and courts with `from` renamed to `to` (the running order keeps the position; when `to`
 * already exists, the list keeps the first and the format and court of `to` stay). Only the lists `st` has.
 */
export function renamedDivisionRecords(st: DivisionRecords, from: string, to: string): DivisionRecords {
  const out: DivisionRecords = {};
  if (st.divisions) {
    const seen = new Set<string>();
    out.divisions = st.divisions.map(d => (d === from ? to : d)).filter(d => (seen.has(d) ? false : (seen.add(d), true)));
  }
  if (st.divisionTypes) out.divisionTypes = renameKey(st.divisionTypes, from, to);
  if (st.divisionCourts) {
    // The team court's entry stays (an individual division of that name, from a 4.0 save, gets its own key: the court it had; the team court's 'Both' is
    // not an individual court, so it becomes 'split', as loadedDivisionCourts() does on load).
    out.divisionCourts = from === TEAM_COURT_KEY && Object.hasOwn(st.divisionCourts, from) && !Object.hasOwn(st.divisionCourts, to)
      ? { ...st.divisionCourts, [to]: st.divisionCourts[from] === 'Both' ? 'split' : st.divisionCourts[from] as string }
      : renameKey(st.divisionCourts, from, to);
  }
  return out;
}

// ---- The division edits (#15 PR 9). Each returns only the lists it changes (assign them over the state; {} = nothing
// changes), never writes its input, and never touches the team court's entry (TEAM_COURT_KEY: the Setup's teamCourt).

/** The legacy team division's key, whose `divisionCourts` entry is the Setup's team court, never a division's court. */
export const TEAM_COURT_KEY = 'Team Tournament';

/** The division lists a division edit sets (the store's `tournament` slice holds them). */
export interface DivisionListsState extends DivisionRecords {
  hiddenPresets?: string[] | undefined;
  divisionRenames?: DivisionRename[] | undefined;
  /** #200: every division's place in the running order (individual names and team division ids); absent = the default order. */
  divisionOrder?: string[] | undefined;
  /** #13: a court's own order, by court, once staff changed it on Overview; a court without one follows the running order. */
  courtDivisionOrder?: Record<string, string[]> | undefined;
}
/** The lists a move reads and writes (#200): the division lists and the team divisions, whose `order` is their place among themselves. */
export interface RunningOrderState extends DivisionListsState {
  teamDivisions?: { id: string; order: number }[] | undefined;
}

/**
 * #200: `all` (the default running order: the individual divisions, then the generated team events, then any other
 * generated division) arranged by `order` (state.divisionOrder). Absent, empty or not a list = `all` unchanged, so a
 * tournament nobody reordered behaves as before. Read leniently: ids in `order` that are not in `all` (a removed
 * division) and repeats are skipped, and divisions `order` does not name keep their default order after the named ones.
 */
export function orderedDivisions(all: readonly string[], order?: readonly string[] | null): string[] {
  if (!Array.isArray(order) || !order.length) return [...all];
  const have = new Set(all), seen = new Set<string>(), out: string[] = [];
  for (const d of order) if (typeof d === 'string' && have.has(d) && !seen.has(d)) { seen.add(d); out.push(d); }
  for (const d of all) if (!seen.has(d)) { seen.add(d); out.push(d); }
  return out;
}

/**
 * #13: `all` in the order court `court` plays them: its own order (`courtOrders`), then, for the divisions that does not
 * name (drawn or moved to the court since), the running order.
 */
export function courtRunningOrder(all: readonly string[], order: readonly string[] | null | undefined, courtOrders: Record<string, readonly string[]> | null | undefined, court: string): string[] {
  return orderedDivisions(orderedDivisions(all, order), courtOrders?.[court]);
}

/** The divisions after `current` in a court's list, then those from the top: the order the court goes to them. */
export function divisionsAfter(list: readonly string[], current: string | null | undefined): string[] {
  const i = current ? list.indexOf(current) : -1;
  return i < 0 ? [...list] : [...list.slice(i + 1), ...list.slice(0, i)];
}

/**
 * #13: a court's new own order when `id` trades places with its neighbour in `coming` (the divisions the court has yet to
 * play, in order); null when it has none there. `list` is every drawn division of the court in its order now; those not in
 * `coming` (the one it is on, the finished ones) go first, so that the court goes on to `coming` from the top. (Divisions
 * without matches yet are left out by the caller: named here they would come before `coming` once they are drawn.)
 */
export function movedCourtOrder(list: readonly string[], coming: readonly string[], id: string, direction: 'up' | 'down'): string[] | null {
  const i = coming.indexOf(id), j = i + (direction === 'up' ? -1 : 1);
  if (i < 0 || j < 0 || j >= coming.length) return null;
  const next = [...coming];
  [next[i], next[j]] = [next[j] as string, next[i] as string];
  return [...list.filter(d => !coming.includes(d)), ...next];
}

/** `courts` with each named division's court set (null: forgotten), the team court's entry left alone. */
export function withDivisionCourts(courts: Record<string, string> | undefined, changes: Record<string, string | null>): Record<string, string> {
  const out: Record<string, string> = { ...(courts || {}) };
  for (const [division, court] of Object.entries(changes)) {
    if (division === TEAM_COURT_KEY) continue;
    if (court === null) delete out[division];
    else out[division] = court;
  }
  return out;
}

/** An individual division added at the end of the running order with its format and court; {} when it is there already. */
export function addedDivision(st: DivisionListsState, division: string, format: string, court: string): DivisionListsState {
  if ((st.divisions || []).includes(division)) return {};
  return {
    divisions: [...(st.divisions || []), division],
    divisionTypes: { ...(st.divisionTypes || {}), [division]: format },
    divisionCourts: withDivisionCourts(st.divisionCourts, { [division]: court }),
  };
}

/**
 * A division taken out of the running order: at `index` (removeDivision(i); a negative index counts from the end, as
 * Array#splice does) or wherever it is. Its format and court are forgotten unless `keepSettings` (a preset switched off).
 */
export function removedDivision(st: DivisionListsState, division: string, { index, keepSettings }: { index?: number | undefined; keepSettings?: boolean | undefined } = {}): DivisionListsState {
  const divisions = [...(st.divisions || [])];
  // Array#splice clamps a negative index below -length to 0; the removed name is read the same way, before the splice.
  const at = index === undefined ? undefined : index < 0 ? Math.max(0, divisions.length + index) : index;
  const gone = at === undefined ? division : divisions[at];
  if (index !== undefined) divisions.splice(index, 1);
  const out: DivisionListsState = { divisions: index !== undefined ? divisions : divisions.filter(d => d !== division) };
  // #200: the division leaves the combined order too (when there is one), whether or not its settings are kept.
  // An order left empty is dropped (undefined would still be an own key), so no key shows in the saved copy: the order is
  // then absent in effect; the caller's assign writes `[]`, which reads as "no order" (orderedDivisions()).
  if (st.divisionOrder && gone !== undefined && st.divisionOrder.includes(gone)) out.divisionOrder = st.divisionOrder.filter(d => d !== gone);
  if (gone !== undefined && Object.values(st.courtDivisionOrder || {}).some(list => list?.includes(gone))) {
    out.courtDivisionOrder = Object.fromEntries(Object.entries(st.courtDivisionOrder || {}).map(([court, list]) => [court, (list || []).filter(d => d !== gone)]));
  }
  if (keepSettings) return out;
  const types = { ...(st.divisionTypes || {}) };
  delete types[division];
  out.divisionTypes = types;
  out.divisionCourts = withDivisionCourts(st.divisionCourts, { [division]: null });
  return out;
}

/** A division moved one place up or down in the running order (#31); {} at either end or when it is not there. */
export function movedDivision(st: DivisionListsState, division: string, direction: 'up' | 'down'): DivisionListsState {
  const divisions = [...(st.divisions || [])], i = divisions.indexOf(division), j = i + (direction === 'up' ? -1 : 1);
  if (i < 0 || j < 0 || j >= divisions.length) return {};
  [divisions[i], divisions[j]] = [divisions[j] as string, divisions[i] as string];
  return { divisions };
}

/**
 * #200: the team divisions in running order: by `divisionOrder` when there is one, else (and for those it does not name) by
 * their own `order`. The two can disagree after two devices' moves merged field by field; the saved order is the truth.
 */
export function runningTeamDivisions<T extends { id: string; order: number }>(teamDivisions: readonly T[] | undefined, order?: readonly string[] | null): T[] {
  const rows = [...(teamDivisions || [])].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const place = new Map(orderedDivisions(rows.map(d => d.id), order).map((id, i) => [id, i]));
  return order?.length ? rows.sort((a, b) => (place.get(a.id) as number) - (place.get(b.id) as number)) : rows;
}

/**
 * #200: the whole running order: the individual divisions and every team division (drawn or not), arranged by `divisionOrder`.
 * An individual division with a team division's id (a 4.0 save) is listed once.
 */
export function runningOrder(st: RunningOrderState): string[] {
  const teams = runningTeamDivisions(st.teamDivisions).map(d => d.id);
  return orderedDivisions([...new Set([...(st.divisions || []), ...teams])], st.divisionOrder);
}

/** The running order as Setup's divisions table shows it: without the undrawn team divisions while teams are disabled. */
export function setupRunningOrder(st: RunningOrderState & { settings?: { teamEnabled?: string | undefined } | undefined; allMatches?: Record<string, readonly unknown[] | undefined> | undefined }): string[] {
  return runningOrder(st).filter(d => st.divisions?.includes(d) || st.settings?.teamEnabled !== 'Disabled' || !!st.allMatches?.[d]?.length);
}

/**
 * #200: the one move behind every up / down button: `id` trades places with its nearest neighbour in `visibleIds` (the
 * rows the pressed table shows; the others keep their place). Returns the lists that changed; {} when nothing moves.
 * With no order saved, a move among individual divisions changes only `divisions`, and one among team divisions only
 * their `order`, so such a tournament never gains a `divisionOrder`. Any other move writes the whole order, and puts the
 * two source lists in the same relative order (generation, the Registration selects and older app versions read those).
 */
export function movedRunningOrder<S extends RunningOrderState>(st: S, visibleIds: readonly string[], id: string, direction: 'up' | 'down'): Partial<Pick<S, 'divisions' | 'teamDivisions' | 'divisionOrder'>> {
  const order = runningOrder(st), visible = order.filter(d => visibleIds.includes(d));
  const at = visible.indexOf(id), other = at < 0 ? undefined : visible[at + (direction === 'up' ? -1 : 1)];
  if (other === undefined) return {};
  const individual = (d: string): boolean => !!st.divisions?.includes(d);
  const out: RunningOrderState = {};
  if (st.divisionOrder?.length || individual(id) !== individual(other)) out.divisionOrder = order;
  const i = order.indexOf(id), j = order.indexOf(other);
  order[i] = other;
  order[j] = id;
  const divisions = order.filter(individual);
  if (divisions.some((d, k) => d !== st.divisions?.[k])) out.divisions = divisions;
  const places = new Map(order.filter(d => st.teamDivisions?.some(t => t.id === d)).map((d, k) => [d, k]));
  const before = runningOrder({ teamDivisions: st.teamDivisions });
  if (before.some((d, k) => places.get(d) !== k)) out.teamDivisions = st.teamDivisions?.map(t => (t.order === places.get(t.id) ? t : { ...t, order: places.get(t.id) as number }));
  return out as Partial<Pick<S, 'divisions' | 'teamDivisions' | 'divisionOrder'>>;
}

/** Each listed division without a court (missing or empty) given `court` (renderDivisions(): 'A'); {} when none lacks one. */
export function defaultedDivisionCourts(st: DivisionListsState, divisions: readonly string[], court: string): DivisionListsState {
  const missing = divisions.filter(d => d !== TEAM_COURT_KEY && !st.divisionCourts?.[d]);
  return missing.length ? { divisionCourts: withDivisionCourts(st.divisionCourts, Object.fromEntries(missing.map(d => [d, court]))) } : {};
}
