// The tournament's courts (#119): the one list every screen, save and link goes by. A court is its letter.

export const COURTS = ['A', 'B'] as const;
export type CourtId = (typeof COURTS)[number];

export const isCourt = (value: unknown): value is CourtId => (COURTS as readonly unknown[]).includes(value);

/** The court a letter names, upper or lower case; anything else is the first court. */
export function normalizeCourt(value: unknown): CourtId {
  const letter = String(value || '').toUpperCase();
  return isCourt(letter) ? letter : COURTS[0];
}

/** The courts other than `court`, in order. */
export const otherCourts = (court: unknown): CourtId[] => COURTS.filter(c => c !== court);

export const courtName = (court: string): string => `Court ${court}`;

/** One value per court. */
export function byCourt<T>(value: (court: CourtId) => T): Record<CourtId, T> {
  return Object.fromEntries(COURTS.map(c => [c, value(c)])) as Record<CourtId, T>;
}

/** Setup's settings of one court are saved under its number: court1RedSide is Court A's. */
export type CourtSetting = 'RedSide' | 'TvRedSide' | 'TimerSound' | 'TimerEnabled';
const COURT_NUMBER = { A: 1, B: 2 } as const satisfies Record<CourtId, number>;
export function courtSettingKey<S extends CourtSetting>(court: unknown, setting: S): `court${(typeof COURT_NUMBER)[CourtId]}${S}` {
  return `court${COURT_NUMBER[normalizeCourt(court)]}${setting}`;
}
