// #261: which saves are a stage of the tournament worth an automatic restore point. The tournament
// Durable Object (src-worker.js) calls stageChanges(stored payload, incoming payload) on every save
// and keeps one point per stage (tests/engine/checkpoints.test.mjs, tests/checkpoints-worker-test.mjs).
//   before-generate         the draw is made (generated false -> true), or a regenerate (the save is
//                           marked restorePoint: 'regenerate'): the point keeps the record before it;
//   division-start  <div>   a division's first match is marked done (keeps the record after it);
//   division-finish <div>   a division becomes complete, as the app's divisionComplete(): its
//                           championship Final is done, or every match of a team division (or of a
//                           division with no bracket) is.
// Plain data in, plain data out: no app state, so the Worker can bundle it.

export type Stage = { kind: 'before-generate' } | { kind: 'division-start' | 'division-finish'; division: string };

type Match = { done?: unknown; championship?: unknown; position?: unknown; type?: unknown } | null | undefined;
type Payload = { state?: { generated?: unknown; allMatches?: Record<string, unknown>; divisionTypes?: Record<string, unknown> } } | null | undefined;

function matchesOf(payload: Payload, division: string): Match[] {
  const list = payload?.state?.allMatches?.[division];
  return Array.isArray(list) ? list.filter(m => m && typeof m === 'object') : [];
}

const doneCount = (matches: Match[]) => matches.filter(m => m?.done).length;

function isTeamDivision(payload: Payload, division: string, matches: Match[]) {
  const type = String(payload?.state?.divisionTypes?.[division] || '');
  return /team|kachinuki/i.test(type) || (matches.length > 0 && matches.every(m => /^(team|kachinuki)/i.test(String(m?.type || ''))));
}

export function divisionComplete(payload: Payload, division: string) {
  const matches = matchesOf(payload, division);
  if (matches.some(m => m?.championship && m.position === 'Final' && m.done)) return true;
  const noBracket = !matches.some(m => m?.championship);
  return (isTeamDivision(payload, division, matches) || noBracket) && matches.length > 0 && matches.every(m => m?.done);
}

export function stageChanges(before: Payload, after: Payload, { regenerate = false }: { regenerate?: boolean } = {}): Stage[] {
  const stages: Stage[] = [];
  if (!before || !after) return stages;
  const generated = Boolean(after.state?.generated);
  if (generated && (regenerate || !before.state?.generated)) stages.push({ kind: 'before-generate' });
  if (!generated) return stages;
  for (const division of Object.keys(after.state?.allMatches || {})) {
    const now = matchesOf(after, division);
    if (doneCount(now) > 0 && doneCount(matchesOf(before, division)) === 0) stages.push({ kind: 'division-start', division });
    if (divisionComplete(after, division) && !divisionComplete(before, division)) stages.push({ kind: 'division-finish', division });
  }
  return stages;
}
