// Understands a few plain-English requests typed into search, locally and deterministically:
// "12*7", "resume", "play something chill", "play hollow knight", "pause", "next song",
// and time phrases like "last week" for searching pages you've read. No network, no model.

// ── Maths ─────────────────────────────────────────────────────────────

/** Evaluate + - * / % ^ and brackets. Returns null unless the input is clearly a sum. */
export function evalMath(input: string): number | null {
  const src = input.replace(/\s+/g, '').replace(/[×x]/gi, '*').replace(/÷/g, '/').replace(/,(?=\d{3}\b)/g, '').replace(/^=/, '');
  if (!/^[\d.+\-*/%^()]+$/.test(src) || !/\d/.test(src) || !/[+\-*/%^]/.test(src.replace(/^-/, ''))) return null;
  let i = 0;
  const peek = () => src[i];
  const num = (): number => {
    const m = /^\d*\.?\d+(e[+-]?\d+)?/i.exec(src.slice(i));
    if (!m) throw new Error('number');
    i += m[0].length;
    return Number(m[0]);
  };
  const atom = (): number => {
    if (peek() === '-') {
      i++;
      return -atom();
    }
    if (peek() === '+') {
      i++;
      return atom();
    }
    if (peek() === '(') {
      i++;
      const v = expr();
      if (peek() !== ')') throw new Error('bracket');
      i++;
      return v;
    }
    return num();
  };
  const power = (): number => {
    const base = atom();
    if (peek() === '^') {
      i++;
      return base ** power();
    }
    return base;
  };
  const term = (): number => {
    let v = power();
    for (;;) {
      const op = peek();
      if (op !== '*' && op !== '/' && op !== '%') return v;
      i++;
      const r = power();
      v = op === '*' ? v * r : op === '/' ? v / r : v % r;
    }
  };
  const expr = (): number => {
    let v = term();
    for (;;) {
      const op = peek();
      if (op !== '+' && op !== '-') return v;
      i++;
      const r = term();
      v = op === '+' ? v + r : v - r;
    }
  };
  try {
    const v = expr();
    return i === src.length && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

export function formatNumber(n: number): string {
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return n.toLocaleString('en-US');
  return Number(n.toPrecision(12)).toString();
}

// ── Requests ──────────────────────────────────────────────────────────

/** Moods and genres → Radio Browser tags. */
export const MOODS: { words: string[]; tag: string; label: string }[] = [
  { words: ['chill', 'chilled', 'relaxing', 'relax', 'calm', 'mellow', 'chillout'], tag: 'chillout', label: 'chill' },
  { words: ['lofi', 'lo-fi', 'study', 'studying', 'focus', 'homework', 'work'], tag: 'lofi', label: 'lo-fi' },
  { words: ['sleep', 'sleepy', 'ambient', 'quiet'], tag: 'ambient', label: 'ambient' },
  { words: ['upbeat', 'happy', 'party', 'dance', 'energetic', 'hype'], tag: 'dance', label: 'upbeat dance' },
  { words: ['jazz', 'jazzy'], tag: 'jazz', label: 'jazz' },
  { words: ['classical', 'orchestra', 'piano'], tag: 'classical', label: 'classical' },
  { words: ['rock'], tag: 'rock', label: 'rock' },
  { words: ['pop'], tag: 'pop', label: 'pop' },
  { words: ['hip hop', 'hiphop', 'rap'], tag: 'hip hop', label: 'hip hop' },
  { words: ['electronic', 'edm', 'techno', 'house'], tag: 'electronic', label: 'electronic' },
  { words: ['metal'], tag: 'metal', label: 'metal' },
  { words: ['country'], tag: 'country', label: 'country' },
  { words: ['news', 'talk'], tag: 'news', label: 'news' },
  { words: ['gaming', 'game music', 'video game'], tag: 'videogame', label: 'video game' },
];

export type Intent =
  | { kind: 'resume-game' }
  | { kind: 'mood'; tag: string; label: string }
  | { kind: 'play'; what: string }
  | { kind: 'watch'; what: string }
  | { kind: 'media'; command: 'media.toggle' | 'media.next' | 'media.prev' };

export function parseIntent(input: string): Intent | null {
  const q = input.trim().toLowerCase().replace(/[.!?]+$/, '').replace(/\s+/g, ' ');
  if (!q) return null;
  if (/^(resume|continue|keep playing|back to)( (my|the|last))?( game| gaming| playing)?$/.test(q) || /^(resume|continue) (my|the) (last )?game$/.test(q)) return { kind: 'resume-game' };
  if (/^(pause|stop)( (the )?(music|song|radio|track))?$/.test(q) || /^(resume|unpause) (the )?(music|song|radio)$/.test(q)) return { kind: 'media', command: 'media.toggle' };
  if (/^(next|skip)( (song|track))?$/.test(q)) return { kind: 'media', command: 'media.next' };
  if (/^(previous|prev|last|back)( (song|track))$/.test(q) || q === 'previous song') return { kind: 'media', command: 'media.prev' };
  const w = /^(?:watch|stream|see)\s+(?:the (?:movie|film)\s+)?(.+)$/.exec(q);
  if (w && w[1].trim().length >= 2) return { kind: 'watch', what: w[1].trim() };
  const m = /^(?:play|put on|listen to)\s+(.+)$/.exec(q);
  const moodText = m ? m[1] : /(music|radio|songs|playlist|vibes)$/.test(q) ? q : null;
  if (moodText) {
    const t = moodText.replace(/^(some(thing)?|a bit of|me|the)\s+/g, '').replace(/\s+(music|radio|songs|tunes|vibes|stuff|station)$/, '').trim();
    const mood = MOODS.find((x) => x.words.includes(t));
    if (mood) return { kind: 'mood', tag: mood.tag, label: mood.label };
    if (m && t && t !== 'something' && t !== 'music') return { kind: 'play', what: m[1].trim() };
  }
  return null;
}

// ── Time phrases (for "the article I read last week") ──────────────────

export interface TimeRange { from: number; to: number; label: string }

const DAY = 86_400_000;
const startOfDay = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** Find a time phrase, returning the range and the query without it. */
export function parseTimeRange(input: string, now = Date.now()): { range: TimeRange | null; rest: string } {
  const today = startOfDay(now);
  const weekStart = today - ((new Date(today).getDay() + 6) % 7) * DAY;
  const rules: [RegExp, (m: RegExpExecArray) => TimeRange | null][] = [
    [/\btoday\b|\bthis morning\b|\bearlier today\b/, () => ({ from: today, to: now, label: 'today' })],
    [/\byesterday\b|\blast night\b/, () => ({ from: today - DAY, to: today, label: 'yesterday' })],
    [/\bthis week\b/, () => ({ from: weekStart, to: now, label: 'this week' })],
    [/\blast week\b/, () => ({ from: weekStart - 7 * DAY, to: weekStart, label: 'last week' })],
    [/\bthis month\b/, () => ({ from: new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1).getTime(), to: now, label: 'this month' })],
    [/\blast month\b/, () => {
      const d = new Date(now);
      return { from: new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime(), to: new Date(d.getFullYear(), d.getMonth(), 1).getTime(), label: 'last month' };
    }],
    [/\b(a|one|two|three|four|five|six|\d+) (day|week|month)s? ago\b/, (m) => {
      const n = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 }[m[1] as 'a'] ?? Number(m[1]);
      const span = m[2] === 'day' ? DAY : m[2] === 'week' ? 7 * DAY : 30 * DAY;
      const at = today - n * span;
      return { from: at - span / 2, to: at + span, label: m[0] };
    }],
    [/\b(?:in the )?(?:last|past) (\d+|few|couple of) days\b/, (m) => {
      const n = m[1] === 'few' ? 4 : m[1] === 'couple of' ? 2 : Number(m[1]);
      return { from: today - n * DAY, to: now, label: m[0] };
    }],
    [new RegExp(`\\b(?:on |last )?(${WEEKDAYS.join('|')})\\b`), (m) => {
      const want = WEEKDAYS.indexOf(m[1]);
      let back = (new Date(today).getDay() - want + 7) % 7;
      if (back === 0) back = 7;
      const from = today - back * DAY;
      return { from, to: from + DAY, label: m[1] };
    }],
    [new RegExp(`\\bin (${MONTHS.join('|')})\\b`), (m) => {
      const d = new Date(now);
      const mi = MONTHS.indexOf(m[1]);
      const year = mi > d.getMonth() ? d.getFullYear() - 1 : d.getFullYear();
      return { from: new Date(year, mi, 1).getTime(), to: new Date(year, mi + 1, 1).getTime(), label: m[1] };
    }],
  ];
  const lower = input.toLowerCase();
  for (const [re, make] of rules) {
    const m = re.exec(lower);
    if (!m) continue;
    const range = make(m);
    if (!range) continue;
    const rest = (input.slice(0, m.index) + input.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
    return { range, rest };
  }
  return { range: null, rest: input.trim() };
}

/** Drop the conversational parts of "that article about black holes I read" → "black holes". */
export function stripFiller(input: string): string {
  return input
    .toLowerCase()
    .replace(/\b(find|show me|search for|where( is| was)?|what was|look for|open)\b/g, ' ')
    .replace(/\b(the|that|this|a|an|some)\s+(article|page|post|site|website|blog|story|thing|video|recipe|tutorial|guide|link|one)\b(\s+(about|on|with|for|that|which|explaining))?/g, ' ')
    .replace(/\b(article|page|post|website|video)s?\s+(about|on)\b/g, ' ')
    .replace(/\b(that|which)?\s*i\s+(read|saw|visited|watched|opened|looked at|found|was reading|was watching)\b/g, ' ')
    .replace(/\b(i read|i saw)\b/g, ' ')
    .replace(/[?!.,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Looks like someone describing a page in words rather than typing a name or address. */
export function looksDescriptive(input: string): boolean {
  const words = input.trim().split(/\s+/);
  return words.length >= 3 || parseTimeRange(input).range !== null;
}
