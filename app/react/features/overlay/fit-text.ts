// Fitting the stream overlay's text (#41), in design px so every resolution breaks the same way:
// shrink on one line, then two lines, then drop whole trailing words.

export interface FitRule {
  width: number;
  max: number;
  min: number;
  /** Allows a second line, with its own sizes. */
  twoLine?: { max: number; min: number };
}

export type Measure = (text: string, size: number) => number;

export interface Fit {
  size: number;
  lines: string[];
}

const SLACK = 1.02;

export function fitText(text: string, rule: FitRule, measure: Measure): Fit {
  const words = text.split(/\s+/).filter(Boolean);
  const full = words.join(' ');
  const fits = (line: string, size: number): boolean => measure(line, size) * SLACK <= rule.width;
  /** The most even of these line pairs, if both its lines fit. */
  const best = (pairs: [string, string][], size: number): [string, string] | null => {
    let found: [string, string] | null = null, width = Infinity;
    for (const pair of pairs) {
      const longer = Math.max(measure(pair[0], size), measure(pair[1], size));
      if (longer < width) { found = pair; width = longer; }
    }
    return found && fits(found[0], size) && fits(found[1], size) ? found : null;
  };
  // Two lines break at a space, or after a hyphen.
  const wrap = (kept: string[], tail: string, size: number): [string, string] | null => {
    const parts = kept.flatMap(word => word.split(/(?<=[^-]-)(?=[^-])/).map((part, i) => ({ part, space: i === 0 })));
    const join = (from: number, to: number): string => parts.slice(from, to).map((p, i) => (i && p.space ? ' ' : '') + p.part).join('');
    return best(parts.slice(1).map((_, i) => [join(0, i + 1), join(i + 1, parts.length) + tail]), size);
  };

  for (let size = rule.max; size >= rule.min; size--) if (fits(full, size)) return { size, lines: [full] };
  const two = rule.twoLine;
  if (two) {
    for (let size = two.max; size >= two.min; size--) {
      const lines = wrap(words, '', size);
      if (lines) return { size, lines };
    }
  }

  const smallest = two ? two.min : rule.min;
  for (let kept = words.length; kept > 0; kept--) {
    const head = words.slice(0, kept), tail = kept < words.length ? ' …' : '';
    const line = head.join(' ') + tail;
    if (fits(line, smallest)) return { size: smallest, lines: [line] };
    const lines = two ? wrap(head, tail, smallest) : null;
    if (lines) return { size: smallest, lines };
  }

  // The first word alone is too long: break it over the two lines, or keep shrinking.
  const word = words[0] ?? '', tail = words.length > 1 ? ' …' : '';
  const chars = [...word];
  for (let size = smallest; size > 1; size--) {
    if (two) {
      const lines = best(chars.slice(1).map((_, i) => [chars.slice(0, i + 1).join(''), chars.slice(i + 1).join('') + tail]), size);
      if (lines) return { size, lines };
    } else if (fits(word + tail, size)) {
      return { size, lines: [word + tail] };
    }
  }
  return { size: 1, lines: [word + tail] };
}
