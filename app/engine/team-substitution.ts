// Team substitutes (#216): change who fights for a team in the bouts that have not started, without a regenerate. Pure:
// callers pass the division's matches and the change in, and get the edits (and a plain-English preview) back; applying them
// to the store, the roster row and `teamElimTeams` is the caller's job. A bout that is done, has points, or is claimed by
// another device is never changed, so results, print and awards keep showing who actually fought.
import { slotLabel } from './teams.ts';
import type { TeamPosition } from './teams.ts';

/** One member change of a team: `to` is the new name (empty = no one named: the bout keeps the "<team> <Position>" placeholder). */
export interface SubstitutionChange { position: TeamPosition; to: string; /** Roster change: only bouts that still carry this name. Per match: leave out. */ from?: string }

/** The fields of a bout the planner reads. */
export interface SubstitutionBout {
  type?: string; white?: string; red?: string; teamWhite?: string; teamRed?: string; position?: string; teamPair?: string;
  done?: boolean; wp?: unknown[]; rp?: unknown[]; lineupW?: string[]; lineupR?: string[]; wIndex?: number; rIndex?: number;
  tiebreak?: boolean; roundRobinTiebreak?: boolean;
  /** Set by the court Lineup action (a per-match plan): a later roster change leaves this bout as the table set it. */
  lineupSet?: boolean;
}
export interface SubstitutionOptions {
  /** Per match: only the bouts of this pairing (`teamPair`). Omitted: every bout of the team in the division. */
  pair?: string;
  /** A bout another device is scoring right now (a fresh `scoredBy` claim). */
  claimed?: (bout: SubstitutionBout) => boolean;
}
/** `lineup`: the bout's lineup was set at the court (`lineupSet`), so a roster change does not reach it. */
export type KeptReason = 'done' | 'started' | 'claimed' | 'lineup';
export interface SubstitutionPlan {
  /** Field changes by index into `matches`. */
  edits: { index: number; patch: Record<string, unknown>; opponent: string }[];
  /** Bouts the change would have touched but that are kept as they are. */
  kept: { index: number; name: string; opponent: string; reason: KeptReason }[];
  /** The preview, one plain sentence per changed position. */
  sentences: string[];
}

const KACHINUKI_SLOTS: readonly TeamPosition[] = ['senpo', 'chuken', 'taisho'];

/** The name a position shows when no one is named. */
function placeholder(team: string, position: TeamPosition): string { return `${team} ${slotLabel(position)}`; }

function started(b: SubstitutionBout): boolean { return !!b.done || !!(b.wp && b.wp.length) || !!(b.rp && b.rp.length); }

/** Whether a position's name means no one is named: empty, or the "<team> <Position>" placeholder. */
export function isNoOneNamed(name: string | undefined | null, team: string, position: TeamPosition): boolean {
  return !name || name === placeholder(team, position);
}

/**
 * What changes if `team`'s members change as `changes` say (several changes apply together, so a swap works). The planner
 * is idempotent: applying its edits and planning again gives no edits.
 */
export function planTeamSubstitution(matches: readonly SubstitutionBout[], team: string, changes: readonly SubstitutionChange[], options: SubstitutionOptions = {}): SubstitutionPlan {
  const edits: SubstitutionPlan['edits'] = [], kept: SubstitutionPlan['kept'] = [];
  const byPosition = new Map(changes.map(c => [c.position, c] as const));
  const touched = new Map<TeamPosition, { changed: string[]; kept: number; was: string }>();
  const note = (position: TeamPosition, opponent: string, changed: boolean, was: string) => {
    const t = touched.get(position) || { changed: [], kept: 0, was };
    if (changed) t.changed.push(opponent); else t.kept++;
    touched.set(position, t);
  };
  // A per-match plan (the court Lineup action) marks what it changes; a roster change keeps what a lineup marked.
  const perMatch = options.pair !== undefined;
  const lineupKept = (b: SubstitutionBout, change: SubstitutionChange) => change.from !== undefined && !!b.lineupSet;
  matches.forEach((b, index) => {
    if (b.tiebreak || b.roundRobinTiebreak || b.type === 'teamPlayoff') return;
    if (options.pair !== undefined && b.teamPair !== options.pair) return;
    const white = b.teamWhite === team, red = b.teamRed === team;
    if (!white && !red) return;
    const opponent = (white ? b.teamRed : b.teamWhite) || '';
    const sideKey = white ? 'white' : 'red';
    if (b.type === 'kachinuki') {
      const lineup = [...((white ? b.lineupW : b.lineupR) || [])];
      const current = Number(white ? b.wIndex : b.rIndex) || 0;
      let changedAny = false;
      for (const [position, change] of byPosition) {
        const slot = KACHINUKI_SLOTS.indexOf(position);
        if (slot < 0 || slot >= lineup.length) continue;
        const name = lineup[slot]!, next = change.to || placeholder(team, position);
        if (name === next) continue;
        if (lineupKept(b, change)) {
          const reason: KeptReason = b.done || slot < current ? 'done' : (slot === current && started(b) ? 'started' : 'lineup');
          kept.push({ index, name, opponent, reason }); note(position, opponent, false, name); continue;
        }
        if (change.from !== undefined && name !== change.from) continue;
        // Members who already fought (before the current index) keep their place in the lineup.
        // A finished bout is never rewritten, whatever the slot (a chained bout keeps its own copy of the lineup);
        // in a bout still on, members who already fought keep their place and the one on now is kept once it has points.
        const reason: KeptReason | null = b.done || slot < current ? 'done' : (slot === current && started(b) ? 'started' : (options.claimed?.(b) ? 'claimed' : null));
        if (reason) { kept.push({ index, name, opponent, reason }); note(position, opponent, false, name); continue; }
        lineup[slot] = next; changedAny = true; note(position, opponent, true, name);
      }
      if (changedAny) {
        const patch: Record<string, unknown> = { [white ? 'lineupW' : 'lineupR']: lineup, [sideKey]: lineup[current], ...(perMatch ? { lineupSet: true } : {}) };
        edits.push({ index, patch, opponent });
      }
      return;
    }
    if (b.type !== 'teamPosition') return;
    const position = KACHINUKI_SLOTS.concat(['jiho', 'fukusho']).find(p => slotLabel(p) === b.position);
    const change = position && byPosition.get(position);
    if (!position || !change) return;
    const name = (white ? b.white : b.red) || '', next = change.to || placeholder(team, position);
    if (name === next) return;
    if (lineupKept(b, change)) {
      const reason: KeptReason = b.done ? 'done' : started(b) ? 'started' : 'lineup';
      kept.push({ index, name, opponent, reason }); note(position, opponent, false, name); return;
    }
    if (change.from !== undefined && name !== change.from) return;
    const reason: KeptReason | null = b.done ? 'done' : started(b) ? 'started' : options.claimed?.(b) ? 'claimed' : null;
    if (reason) { kept.push({ index, name, opponent, reason }); note(position, opponent, false, name); return; }
    edits.push({ index, patch: { [sideKey]: next, ...(perMatch ? { lineupSet: true } : {}) }, opponent }); note(position, opponent, true, name);
  });
  const sentences: string[] = [];
  for (const [position, t] of touched) {
    const change = byPosition.get(position)!, to = change.to || 'no one named';
    const parts = [`${slotLabel(position)}: ${t.was} -> ${to}.`];
    if (t.changed.length) parts.push(`${t.changed.length} upcoming bout${t.changed.length === 1 ? '' : 's'} change${t.changed.length === 1 ? 's' : ''} (${[...new Set(t.changed)].map(o => `vs ${o}`).join(', ')}).`);
    if (t.kept) parts.push(`${t.kept} bout${t.kept === 1 ? '' : 's'} already played or started keep${t.kept === 1 ? 's' : ''} ${t.was}.`);
    sentences.push(parts.join(' '));
  }
  return { edits, kept, sentences };
}

/** Apply a plan's edits to a copy of the matches (the pure half of what the store write does). */
export function applySubstitution<M extends SubstitutionBout>(matches: readonly M[], plan: SubstitutionPlan): M[] {
  const out = matches.map(m => ({ ...m }));
  for (const e of plan.edits) Object.assign(out[e.index]!, e.patch);
  return out;
}

/** A roster row as reconcileRosterFollow() reads it. */
export interface RosterTeam { id?: string; team?: string; teamDivisionId?: string; senpo?: string; jiho?: string; chuken?: string; fukusho?: string; taisho?: string }
const ROSTER_POSITIONS: readonly TeamPosition[] = ['senpo', 'jiho', 'chuken', 'fukusho', 'taisho'];

/**
 * After a save conflict's three-way merge (#216 PR B): the roster renames this device made (local differs from base) that
 * survived the merge (the merged row in `rebasedState.teams` has the local value) are followed again in the rebased copy's
 * bouts, as ksmFollowRosterEdit() did before the save. A bout that is done, started, claimed by another device or had its
 * lineup set at the court is not changed. Pure: returns a new `allMatches` (the input is not mutated) and the counts.
 */
export function reconcileRosterFollow<M extends SubstitutionBout>(
  rebasedState: { teams?: readonly RosterTeam[]; allMatches?: Record<string, readonly M[]> },
  localTeams: readonly RosterTeam[] | undefined, baseTeams: readonly RosterTeam[] | undefined,
  options: { claimed?: (bout: SubstitutionBout) => boolean } = {},
): { allMatches: Record<string, M[]>; changed: number; kept: number } {
  const byDivision = { ...(rebasedState.allMatches || {}) } as Record<string, M[]>;
  let changed = 0, kept = 0;
  const merged = new Map((rebasedState.teams || []).filter(t => t?.id).map(t => [t.id, t] as const));
  const base = new Map((baseTeams || []).filter(t => t?.id).map(t => [t.id, t] as const));
  for (const local of localTeams || []) {
    const was = local?.id ? base.get(local.id) : undefined, now = local?.id ? merged.get(local.id) : undefined;
    if (!was || !now || !now.team) continue;
    const team = now.team, div = now.teamDivisionId || 'Team Tournament', matches = byDivision[div];
    if (!Array.isArray(matches) || !matches.length) continue;
    const changes: SubstitutionChange[] = ROSTER_POSITIONS
      .filter(p => (local[p] || '') !== (was[p] || '') && (now[p] || '') === (local[p] || ''))
      .map(p => ({ position: p, to: local[p] || '', from: was[p] || placeholder(team, p) }));
    if (!changes.length) continue;
    const plan = planTeamSubstitution(matches, team, changes, options.claimed ? { claimed: options.claimed } : {});
    kept += plan.kept.length;
    if (!plan.edits.length) continue;
    byDivision[div] = applySubstitution(matches, plan);
    changed += plan.edits.length;
  }
  return { allMatches: byDivision, changed, kept };
}
