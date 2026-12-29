// Fuzzy matching and relevance scoring used by universal search.
// Pure functions — unit tested in tests/fuzzy.test.ts.

export interface MatchResult {
  /** 0 = no match; larger is better. Roughly 0..1000 before boosts. */
  score: number;
  /** Indices in `target` that matched, for highlighting. */
  positions: number[];
}

const NO_MATCH: MatchResult = { score: 0, positions: [] };

export function normalise(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Like `normalise`, but guaranteed to keep the string's length so that match
 * positions index straight into the original text (for highlighting and
 * boundary checks). Characters that expand (ligatures) keep their first letter;
 * characters that vanish (lone combining marks) are kept as-is.
 */
function normaliseAligned(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const n = normalise(ch);
    out += n.length === 1 ? n : n.length === 0 ? ch : n[0];
  }
  return out;
}

function isBoundary(target: string, i: number): boolean {
  if (i <= 0) return true;
  const prev = target[i - 1];
  const cur = target[i];
  if (prev === undefined || cur === undefined) return false;
  if (/[\s_\-./\\:()[\]]/.test(prev)) return true;
  // camelCase boundary
  return prev.toLowerCase() === prev && cur.toUpperCase() === cur && cur.toLowerCase() !== cur;
}

/**
 * Score how well `query` matches `target`.
 * Ranking tiers: exact > prefix > word-prefix > substring > acronym/subsequence > typo-tolerant.
 */
export function fuzzyMatch(query: string, target: string): MatchResult {
  const q = normalise(query.trim());
  if (!q) return NO_MATCH;
  const tRaw = target;
  const t = normaliseAligned(target);
  if (!t) return NO_MATCH;

  if (t === q) return { score: 1000, positions: range(0, q.length) };
  if (t.startsWith(q)) return { score: 900 - Math.min(100, t.length - q.length), positions: range(0, q.length) };

  // Multi-token query: every token must match somewhere (word prefix preferred)
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length > 1) {
    let total = 0;
    const positions: number[] = [];
    for (const tok of tokens) {
      const r = fuzzyMatch(tok, tRaw);
      if (r.score === 0) return NO_MATCH;
      total += r.score;
      positions.push(...r.positions);
    }
    return { score: Math.round((total / tokens.length) * 0.92), positions: [...new Set(positions)].sort((a, b) => a - b) };
  }

  // word-prefix
  for (let i = 1; i < t.length; i++) {
    if (isBoundary(tRaw, i) && t.startsWith(q, i)) {
      return { score: 800 - Math.min(80, i), positions: range(i, i + q.length) };
    }
  }

  const sub = t.indexOf(q);
  if (sub >= 0) return { score: 650 - Math.min(100, sub * 2), positions: range(sub, sub + q.length) };

  // subsequence with boundary bonuses (handles acronyms like "vsc" → "Visual Studio Code")
  const seq = subsequence(q, t, tRaw);
  if (seq) return seq;

  // typo tolerance for short-ish queries against each word
  if (q.length >= 4) {
    const words = t.split(/[\s_\-./\\]+/);
    let best = 0;
    for (const w of words) {
      const cut = w.slice(0, q.length + 1);
      const d = damerau(q, cut.length > q.length ? cut.slice(0, q.length) : cut);
      const allowed = q.length >= 7 ? 2 : 1;
      if (d <= allowed) best = Math.max(best, 300 - d * 80);
    }
    if (best > 0) return { score: best, positions: [] };
  }
  return NO_MATCH;
}

function subsequence(q: string, t: string, tRaw: string): MatchResult | null {
  const positions: number[] = [];
  let ti = 0;
  let score = 0;
  let consecutive = 0;
  for (let qi = 0; qi < q.length; qi++) {
    const c = q[qi];
    // prefer next boundary occurrence if one exists before a non-boundary one is "much" earlier
    let found = -1;
    for (let j = ti; j < t.length; j++) {
      if (t[j] === c) {
        if (found === -1) found = j;
        if (isBoundary(tRaw, j)) {
          found = j;
          break;
        }
        if (qi > 0 && j === positions[positions.length - 1] + 1) {
          found = j;
          break;
        }
      }
    }
    if (found === -1) return null;
    const boundary = isBoundary(tRaw, found);
    const adjacent = positions.length > 0 && found === positions[positions.length - 1] + 1;
    consecutive = adjacent ? consecutive + 1 : 0;
    score += boundary ? 30 : adjacent ? 18 + consecutive * 4 : 6;
    positions.push(found);
    ti = found + 1;
  }
  const span = positions[positions.length - 1] - positions[0] + 1;
  const density = q.length / span;
  const base = 280 + score + density * 120 - Math.min(80, positions[0] * 2) - Math.min(60, t.length - q.length);
  return { score: Math.max(40, Math.min(600, Math.round(base))), positions };
}

function range(a: number, b: number): number[] {
  const out: number[] = [];
  for (let i = a; i < b; i++) out.push(i);
  return out;
}

/** Optimal-string-alignment Damerau–Levenshtein distance. */
export function damerau(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  const d: number[][] = Array.from({ length: m + 1 }, (_, i) => {
    const row = new Array<number>(n + 1).fill(0);
    row[0] = i;
    return row;
  });
  for (let j = 0; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[m][n];
}

/**
 * Frecency: blends frequency with recency so that something used often
 * recently ranks above something used often long ago.
 */
export function frecency(count: number, lastUsedMs: number, now = Date.now()): number {
  if (!count || !lastUsedMs) return 0;
  const days = Math.max(0, (now - lastUsedMs) / 86_400_000);
  const recency = days < 1 ? 1 : days < 4 ? 0.8 : days < 14 ? 0.6 : days < 31 ? 0.4 : days < 90 ? 0.2 : 0.1;
  return Math.log2(1 + count) * recency;
}

export interface RankInput {
  match: number;
  /** Source-specific weight (applications > files, etc.) */
  weight: number;
  frecency: number;
  /** Extra boost, e.g. favourite or pinned. */
  boost?: number;
}

/** Final ranking score combining textual match quality with usage signals. */
export function rank({ match, weight, frecency: f, boost = 0 }: RankInput): number {
  if (match <= 0) return 0;
  return Math.round(match * weight + f * 60 + boost);
}

/** Best match across several fields with per-field multipliers (e.g. title 1.0, path 0.6). */
export function bestFieldMatch(query: string, fields: [string | null | undefined, number][]): number {
  let best = 0;
  for (const [value, mult] of fields) {
    if (!value) continue;
    const r = fuzzyMatch(query, value);
    if (r.score * mult > best) best = r.score * mult;
  }
  return Math.round(best);
}
