// The score of a finished match being corrected (#13, 1.8), as the editor changes it. The rules of a point are the court
// screen's: a second hansoku gives the other side an H, a Fusen-sho is two F and nothing else. Whether it can be saved, and
// what follows from it, is the command's answer (app/modules/commands/edit-result.ts).
export interface EditedScore { wp: string[]; rp: string[]; wt: number; rt: number }
export interface EditableResult { id: string; label: string; white: string; red: string; score: EditedScore; seen: string; winnerNeeded: boolean }
export interface ResultEditPreview { ok: boolean; text: string; changes: string[] }
export type EditSide = 'W' | 'R';

const POINTS = { W: 'wp', R: 'rp' } as const, FOULS = { W: 'wt', R: 'rt' } as const;
const other = (side: EditSide): EditSide => (side === 'W' ? 'R' : 'W');
const withoutLast = (points: string[], letter: string): string[] => { const at = points.lastIndexOf(letter); return at < 0 ? points : points.filter((_, i) => i !== at); };
const isFusen = (points: string[]): boolean => points.includes('F');

export const EDIT_POINTS = [['M', 'Men'], ['K', 'Kote'], ['D', 'Do'], ['T', 'Tsuki']] as const;
export const canAddPoint = (score: EditedScore, side: EditSide): boolean => score[POINTS[side]].length < 2 && !isFusen(score[POINTS[other(side)]]);

export function withPoint(score: EditedScore, side: EditSide, letter: string): EditedScore {
  return canAddPoint(score, side) ? { ...score, [POINTS[side]]: [...score[POINTS[side]], letter] } : score;
}
/** Takes a point away; an H goes with the two hansoku that gave it, a Fusen-sho goes whole. */
export function withoutPoint(score: EditedScore, side: EditSide, index: number): EditedScore {
  const points = score[POINTS[side]], letter = points[index], fouls = FOULS[other(side)];
  if (letter === 'F') return { ...score, [POINTS[side]]: [] };
  return { ...score, [POINTS[side]]: points.filter((_, i) => i !== index), ...(letter === 'H' ? { [fouls]: Math.max(0, score[fouls] - 2) } : {}) };
}
/** One hansoku more or less for `side`. */
export function withHansoku(score: EditedScore, side: EditSide, step: 1 | -1): EditedScore {
  const was = score[FOULS[side]], now = Math.max(0, was + step), theirs = POINTS[other(side)];
  if (now === was || (step === 1 && now % 2 === 0 && !canAddPoint(score, other(side)))) return score;
  const points = step === 1 && now % 2 === 0 ? [...score[theirs], 'H'] : step === -1 && was % 2 === 0 ? withoutLast(score[theirs], 'H') : score[theirs];
  return { ...score, [FOULS[side]]: now, [theirs]: points };
}
export const withFusen = (side: EditSide): EditedScore => ({ wp: side === 'W' ? ['F', 'F'] : [], rp: side === 'R' ? ['F', 'F'] : [], wt: 0, rt: 0 });
