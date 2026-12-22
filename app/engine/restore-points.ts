// #261 part 2: the pure model behind the Director Danger zone's "Restore points" list
// (app/modules/sync/restore-points.ts). The list shows GET /api/tournaments/<id>/checkpoints; a restore
// is POST /restore-point { revision, restorePointId, checkpoint: true } (without the flag the server
// treats it as #129's Undo regenerate). Tests: tests/restore-points-model-test.mjs.

export type RestorePoint = { id?: string | number; kind?: string; division?: string; regenerate?: boolean; takenAt?: string; expiresAt?: string; finishedMatches?: number; revision?: number };
export type RestorePointOutcome =
  | { kind: 'restored' | 'changed'; record: any }
  | { kind: 'gone' | 'retry' | 'denied' | 'deleted' }
  | { kind: 'failed'; error: string };

export function restorePointLabel(point: RestorePoint): string {
  const division = String(point?.division || '');
  switch (point?.kind) {
    case 'before-generate': return 'Before Generate';
    case 'division-start': return `${division} started`;
    case 'division-finish': return `${division} finished`;
    case 'before-restore': return 'Before a restore';
    default: return division ? `Restore point (${division})` : 'Restore point';
  }
}

export function restorePointMatches(n?: number): string {
  const count = Number(n || 0);
  return `${count} finished ${count === 1 ? 'match' : 'matches'}`;
}

export function restorePointRequestBody(revision: unknown, point: RestorePoint) {
  return { revision: Number(revision || 0), restorePointId: String(point?.id ?? ''), checkpoint: true };
}

export function restorePointOutcome(status: number, body: any): RestorePointOutcome {
  if (status >= 200 && status < 300 && body?.payload) return { kind: 'restored', record: body };
  if (status === 409 && body?.record) return { kind: 'changed', record: body.record };
  if (status === 404) return { kind: 'gone' };
  if (status === 503) return { kind: 'retry' };
  if (status === 401 || status === 403) return { kind: 'denied' };
  if (status === 410 && body?.code === 'tournament-deleted') return { kind: 'deleted' };
  return { kind: 'failed', error: String(body?.error || `HTTP ${status}`) };
}
