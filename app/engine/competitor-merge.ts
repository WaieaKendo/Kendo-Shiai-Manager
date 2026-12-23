import type { CompetitorRow } from './generation.ts';

/**
 * Three-way merge of the registered competitors, `local` and `server` against the copy both started from (#287).
 * Stub: today's whole-list behaviour (a list changed on both sides keeps the server's, as one conflict).
 */
export function mergeCompetitorRows<C extends CompetitorRow>(
  server: C[], local: C[], base: C[], label: string, conflicts: string[],
): C[] {
  const same = (a: C[], b: C[]) => JSON.stringify(a) === JSON.stringify(b);
  if (same(local, base) || same(local, server)) return server;
  if (same(server, base)) return JSON.parse(JSON.stringify(local)) as C[];
  if (!conflicts.includes(label)) conflicts.push(label);
  return server;
}
