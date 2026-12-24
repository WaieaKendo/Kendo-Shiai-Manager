// Setup's Grand Champion section (#86, #grandChampionSetup): one row per grand champion match,
// published by ksmRenderGrandChampionSetup() (app/js/01-grand-champion.js, from
// renderDivisionSetup()) as a GrandChampionSetupInput (ksm:setup-grand-champions). The legacy code
// decides everything (the rows, what is locked, who plays); this module turns it into what a row
// shows. Rules: app/engine/grand-champion.ts.
import { teamBracketNodesForCount } from '../../../engine/teams.ts';

export interface GrandChampionEntrantView {
  name: string;
  via: 'winner' | 'runner-up' | 'fusen-sho';
  /** The source division's display name. */
  source: string;
}

export interface GrandChampionRowInput {
  id: string;
  name: string;
  /** Source division keys, in bracket order (added in Setup's running order, then reordered by the director). */
  sources: string[];
  format: string;
  court: string;
  awardMode: string;
  move: { up: boolean; down: boolean };
  /** Why it cannot be drawn as set up, or null. */
  error: string | null;
  /** Sources (display names) not decided yet. */
  waiting: string[];
  /** Sources (display names) whose winner also won an earlier source. */
  duplicates: string[];
  /** Sources (display names) whose chosen runner-up is not there: choose again. */
  unavailable?: string[];
  /** Who plays for each source now (null: not decided). */
  entrants: (GrandChampionEntrantView | null)[];
  drawn: boolean;
  started: boolean;
  complete: boolean;
  champion: string | null;
  /** A source changed after the start: the director decides ("Decide…"). */
  decide: boolean;
  /** "Withdraw…" is offered. */
  canWithdraw: boolean;
}

export interface GrandChampionSetupInput {
  /** Some row has started, or is a drawn pool (its divisions, format and court are fixed): the Setup note says so. */
  locked: boolean;
  readOnly: boolean;
  /** The enabled individual divisions, in running order: the possible sources. */
  divisions: { key: string; name: string }[];
  rows: GrandChampionRowInput[];
}

export const EMPTY_GRAND_CHAMPION_SETUP: GrandChampionSetupInput = { locked: false, readOnly: false, divisions: [], rows: [] };

export const GC_TEXTS = {
  add: '＋ Add grand champion match',
  help: 'The winners of the chosen divisions meet for the Grand Champion award. The match fills in by itself when those divisions finish and joins its court.',
  none: 'No grand champion match.',
  nameLabel: 'Grand champion name',
  withdraw: 'Withdraw a player…',
  decide: 'Decide…',
  remove: '×',
  missing: '(not in use)',
  locked: 'A grand champion match that has started is fixed: its divisions, format and court. Its name and awards can still change.',
  enabledLabel: 'Grand champion',
  enabled: 'Enabled',
  disabled: 'Disabled',
  enabledFixedTip: 'The grand champion match has started: it can no longer be switched off.',
  sourcesLabel: 'Divisions',
  bracketLabel: 'Bracket',
  bracketHint: 'Tap a division, then another to swap their places.',
  bracketPicked: (name: string) => `Now tap the division to swap with ${name}.`,
  bracketBye: 'Bye',
  bracketSwapped: (a: string, b: string) => `Swapped ${a} and ${b}.`,
  sourceAdd: '＋ Add division',
  fixedTip: 'Fixed: this grand champion match has started. Its name and awards can still change.',
  fixedPoolTip: 'Fixed: this grand champion match is drawn (its divisions finished). Its name and awards can still change.',
  formatTwoTip: 'Two divisions always play one match: the format matters from three.',
} as const;
/**
 * Several grand champion matches are supported (data, engine, merge); Setup offers one for now (owner
 * decision): an Enabled/Disabled switch instead of the Add button, and no Order column. A tournament
 * that already has several still shows them all. Set to true to offer several again.
 */
export const GC_MULTIPLE = false;
export const GC_FORMAT_OPTIONS = [['Single Elimination', 'Single elimination'], ['Round Robin', 'Pool of winners']] as const;
export const GC_COURT_OPTIONS = [['A', 'Court A'], ['B', 'Court B']] as const;
export const GC_AWARD_OPTIONS = [['top1', 'Grand Champion only'], ['top2', 'Grand Champion + Runner-up']] as const;

export interface GrandChampionControls {
  name: boolean;
  sources: boolean;
  /** Two sources always play one match: the format only matters from three. */
  format: boolean;
  court: boolean;
  awards: boolean;
  remove: boolean;
}

type Fixable = Pick<GrandChampionRowInput, 'sources' | 'format' | 'drawn' | 'started'>;
const isPool = (row: Pick<GrandChampionRowInput, 'sources' | 'format'>) => row.format === 'Round Robin' && row.sources.length > 2;
/** The divisions, format and court are fixed: a bracket once its first match has started (#210), a pool of winners once it is drawn. */
export const grandChampionFixed = (row: Fixable): boolean => row.started || (row.drawn && isPool(row));
/** Why a fixed row's controls are disabled. */
export const grandChampionFixedTip = (row: Fixable): string => row.started ? GC_TEXTS.fixedTip : GC_TEXTS.fixedPoolTip;

/** Which controls of a row can be used (true: enabled). */
export function grandChampionControls(input: Pick<GrandChampionSetupInput, 'readOnly'>, row: Fixable): GrandChampionControls {
  const edit = !input.readOnly, structure = edit && !grandChampionFixed(row);
  return { name: edit, sources: structure, format: structure && row.sources.length > 2, court: structure, awards: edit, remove: structure };
}

/** The source options: the chosen sources in bracket order (one not in use is flagged), then the other divisions in use. */
export function grandChampionSourceOptions(input: Pick<GrandChampionSetupInput, 'divisions'>, row: Pick<GrandChampionRowInput, 'sources'>): { key: string; name: string; checked: boolean; missing: boolean }[] {
  const names = new Map(input.divisions.map(d => [d.key, d.name]));
  return [
    ...row.sources.map(s => ({ key: s, name: names.get(s) ?? s, checked: true, missing: !names.has(s) })),
    ...input.divisions.filter(d => !row.sources.includes(d.key)).map(d => ({ key: d.key, name: d.name, checked: false, missing: false })),
  ];
}

const plays = (e: GrandChampionEntrantView) => e.via === 'runner-up' ? `${e.name} (for ${e.source}, runner-up)` : e.via === 'fusen-sho' ? `${e.name} (withdrew: Fusen-sho)` : e.name;

/** The row's status line: what the match is waiting for, who plays, or who won. */
export function grandChampionStatus(row: GrandChampionRowInput): { tone: 'info' | 'warn' | 'done'; text: string } {
  if (row.error) return { tone: 'warn', text: row.error };
  if (row.decide) return { tone: 'warn', text: 'A source division changed after this match started: decide whether it stands.' };
  if (row.complete && row.champion) return { tone: 'done', text: `Grand Champion: ${row.champion}` };
  if (row.unavailable?.length) return { tone: 'warn', text: `${row.unavailable.join(', ')}: the runner-up chosen to play is not there. Choose again (Withdraw a player…).` };
  if (row.duplicates.length) return { tone: 'warn', text: `The same person won ${row.duplicates.join(', ')} and an earlier division: choose who plays.` };
  if (row.drawn && row.waiting.length) return { tone: 'info', text: `On Court ${row.court}. Waiting for ${row.waiting.join(', ')}` };
  const entrants = row.entrants.filter((e): e is GrandChampionEntrantView => !!e);
  if (row.drawn) return { tone: 'info', text: `${row.started ? 'Playing' : 'Ready'} on Court ${row.court}: ${entrants.map(plays).join(' vs ')}` };
  if (row.waiting.length) {
    const known = entrants.length ? ` (so far: ${entrants.map(e => `${plays(e)} from ${e.source}`).join(', ')})` : '';
    return { tone: 'info', text: `Waiting for ${row.waiting.join(', ')}${known}` };
  }
  return { tone: 'info', text: `Fills in on Court ${row.court} when the divisions finish.` };
}

export const gcMoveLabel = (name: string, direction: 'up' | 'down') => `Move ${direction} — ${name}`;
export const gcRemoveLabel = (name: string) => `Remove — ${name}`;
export const gcSourceRemoveLabel = (division: string, name: string) => `Remove ${division} — ${name}`;
/** A bracket slot's label: where it is (number, match, who plays) and what tapping it does. */
export function gcSwapLabel(slot: { number: number; match: string; division: string; player?: string | null | undefined }, picked: string | null): string {
  const where = `${slot.number}. ${slot.division}${slot.player ? ` (${slot.player})` : ''}, ${slot.match}`;
  const does = picked ? (picked === slot.division ? 'picked: tap again to cancel' : `swap with ${picked}`) : 'pick to swap its place';
  return `${where}: ${does}`;
}

export type GcBracketSide =
  | { kind: 'source'; index: number; key: string; name: string; player: string | null }
  | { kind: 'winner'; ref: string }
  | { kind: 'bye' };
export interface GcBracketMatch { id: string; sides: [GcBracketSide, GcBracketSide] }
export interface GcBracketRound { round: string; matches: GcBracketMatch[] }

/**
 * The bracket the draw will make from the sources in their order (the same template as the draw:
 * entrant n is the nth source), by round; each source side names its division and, once known, who
 * plays for it. Null when there is no bracket to show: a pool of winners, or fewer than three sources.
 */
export function grandChampionBracket(input: Pick<GrandChampionSetupInput, 'divisions'>, row: Pick<GrandChampionRowInput, 'sources' | 'format' | 'entrants'>): GcBracketRound[] | null {
  if (row.sources.length < 3 || row.format !== 'Single Elimination') return null;
  const nodes = teamBracketNodesForCount(row.sources.length);
  if (!nodes?.length) return null;
  const names = new Map(input.divisions.map(d => [d.key, d.name]));
  const side = (s: { team?: number | undefined; ref?: string | null | undefined } | null): GcBracketSide => {
    if (s?.team) {
      const index = s.team - 1, key = row.sources[index]!;
      return { kind: 'source', index, key, name: names.get(key) ?? key, player: row.entrants[index]?.name ?? null };
    }
    return s?.ref ? { kind: 'winner', ref: s.ref } : { kind: 'bye' };
  };
  const rounds: GcBracketRound[] = [];
  for (const n of nodes) {
    let r = rounds.find(x => x.round === n.round);
    if (!r) rounds.push(r = { round: n.round, matches: [] });
    r.matches.push({ id: n.id, sides: [side(n.left), side(n.right)] });
  }
  return rounds;
}
