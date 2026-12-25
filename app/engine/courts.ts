// The tournament's courts (#119): the one list every screen, save and link goes by. A court is its letter.

/** Every court a tournament can have, in order. C is the optional third one (Setup's Center Court). */
export const COURTS = ['A', 'B', 'C'] as const;
export type CourtId = (typeof COURTS)[number];
/** The two courts every tournament has. "Split Between Courts" and a team event's "Both" are these two. */
export const MAIN_COURTS = ['A', 'B'] as const satisfies readonly CourtId[];
export const CENTER_COURT = 'C' satisfies CourtId;
export const CENTER_COURT_NAME = 'Center Court';

/** What the courts need of the Setup's settings. */
export interface CourtSettings { centerCourt?: unknown; centerCourtFinals?: unknown; court3Name?: unknown }

export const isCourt = (value: unknown): value is CourtId => (COURTS as readonly unknown[]).includes(value);

/** The courts in use: A and B, and the third one when Setup has it on. */
/** Every bracket's Final is played on the third court (#119). */
export const finalsOnCenterCourt = (settings: CourtSettings | null | undefined): boolean => settings?.centerCourt === 'Enabled' && settings.centerCourtFinals === 'Enabled';
export const activeCourts = (settings: CourtSettings | null | undefined): readonly CourtId[] => (settings?.centerCourt === 'Enabled' ? COURTS : MAIN_COURTS);

/** The court a letter names, upper or lower case; anything else is the first court. */
export function normalizeCourt(value: unknown): CourtId {
  const letter = String(value || '').toUpperCase();
  return isCourt(letter) ? letter : COURTS[0];
}

/** The courts of `among` other than `court`, in order. */
export const otherCourts = (court: unknown, among: readonly CourtId[] = COURTS): CourtId[] => among.filter(c => c !== court);

/** A court as people read it: "Court A", or the third court's own name. */
export function courtName(court: string, settings?: CourtSettings | null): string {
  return court === CENTER_COURT ? String(settings?.court3Name ?? '').trim() || CENTER_COURT_NAME : `Court ${court}`;
}

/** One value for each of the two main courts, as the saved maps start: the third court's entry is added when it is first used. */
export function byCourt<T>(value: (court: CourtId) => T): Record<'A' | 'B', T> & Partial<Record<CourtId, T>> {
  return Object.fromEntries(MAIN_COURTS.map(c => [c, value(c)])) as Record<'A' | 'B', T>;
}

/** Setup's settings of one court are saved under its number: court1RedSide is Court A's. */
export type CourtSetting = 'Refs' | 'RedSide' | 'TvRedSide' | 'TimerSound' | 'TimerEnabled';
const COURT_NUMBER = { A: 1, B: 2, C: 3 } as const satisfies Record<CourtId, number>;
export function courtSettingKey<S extends CourtSetting>(court: unknown, setting: S): `court${(typeof COURT_NUMBER)[CourtId]}${S}` {
  return `court${COURT_NUMBER[normalizeCourt(court)]}${setting}`;
}
