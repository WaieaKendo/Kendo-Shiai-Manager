// What changed between two states, as short as the edit was (#184): a row added to a list is that row, not the list.
// Plain JSON in, plain JSON out; the states are never touched. applyChanges() is the way back (the replay, the tests).

/** At `p`: `v` the new value, `d` the key removed, or `s` a list's [index, how many removed, rows put in]. */
export interface Change { p: (string | number)[]; v?: unknown; d?: 1; s?: [number, number, unknown[]] }

const isPlainObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

function sameJson(a: any, b: any): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => sameJson(x, b[i]));
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  // A key holding undefined is no key: JSON drops it.
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) if (!sameJson(a[key], b[key])) return false;
  return true;
}

/** The changes from `before` to `after`, in the order applyChanges() makes them. `skip`: top-level keys left out. */
export function diffValues(before: any, after: any, skip?: ReadonlySet<string>): Change[] {
  const out: Change[] = [];
  const walk = (a: any, b: any, p: (string | number)[]) => {
    if (a === b) return;
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length === b.length) { a.forEach((x, i) => walk(x, b[i], [...p, i])); return; }
      const most = Math.min(a.length, b.length);
      let head = 0, tail = 0;
      while (head < most && sameJson(a[head], b[head])) head++;
      while (tail < most - head && sameJson(a[a.length - 1 - tail], b[b.length - 1 - tail])) tail++;
      out.push({ p, s: [head, a.length - head - tail, b.slice(head, b.length - tail)] });
    } else if (isPlainObject(a) && isPlainObject(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (!p.length && skip?.has(key)) continue;
        if (b[key] !== undefined) walk(a[key], b[key], [...p, key]);
        else if (a[key] !== undefined) out.push({ p: [...p, key], d: 1 });
      }
    } else out.push({ p, v: b });
  };
  walk(before, after, []);
  return out;
}

/** `value` with `changes` made, on a copy. */
export function applyChanges(value: any, changes: readonly Change[]): any {
  let root = structuredClone(value);
  for (const { p, v, d, s } of structuredClone(changes) as Change[]) {
    if (!p.length) { if (s) root.splice(s[0], s[1], ...s[2]); else root = v; continue; }
    const key = p[p.length - 1]!, at = p.slice(0, -1).reduce((x: any, k) => x[k], root);
    if (s) at[key].splice(s[0], s[1], ...s[2]);
    else if (d) delete at[key];
    else at[key] = v;
  }
  return root;
}
