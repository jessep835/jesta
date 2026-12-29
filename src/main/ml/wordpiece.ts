// BERT "uncased" WordPiece tokenizer, as used by all-MiniLM-L6-v2. Pure TypeScript, no network.

export interface Encoded { ids: number[]; mask: number[] }

const isPunct = (cp: number): boolean =>
  (cp >= 33 && cp <= 47) || (cp >= 58 && cp <= 64) || (cp >= 91 && cp <= 96) || (cp >= 123 && cp <= 126) || /\p{P}/u.test(String.fromCodePoint(cp));
const isCjk = (cp: number): boolean =>
  (cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0x20000 && cp <= 0x2a6df) || (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0x2f800 && cp <= 0x2fa1f);

export class WordPiece {
  private vocab = new Map<string, number>();
  readonly cls: number;
  readonly sep: number;
  readonly unk: number;
  readonly pad: number;

  constructor(vocabText: string) {
    vocabText.split(/\r?\n/).forEach((tok, i) => {
      if (tok) this.vocab.set(tok, i);
    });
    const need = (t: string) => {
      const id = this.vocab.get(t);
      if (id === undefined) throw new Error(`vocab is missing ${t}`);
      return id;
    };
    this.cls = need('[CLS]');
    this.sep = need('[SEP]');
    this.unk = need('[UNK]');
    this.pad = need('[PAD]');
  }

  /** Lower-case, strip accents, split on spaces and punctuation, and isolate CJK characters. */
  basic(text: string): string[] {
    const clean = text.toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '');
    const out: string[] = [];
    let cur = '';
    const flush = () => {
      if (cur) out.push(cur);
      cur = '';
    };
    for (const ch of clean) {
      const cp = ch.codePointAt(0)!;
      if (cp === 0 || cp === 0xfffd || /\p{Cc}/u.test(ch) && !/\s/.test(ch)) continue;
      if (/\s/.test(ch)) flush();
      else if (isPunct(cp) || isCjk(cp)) {
        flush();
        out.push(ch);
      } else cur += ch;
    }
    flush();
    return out;
  }

  wordPiece(word: string): number[] {
    if (word.length > 100) return [this.unk];
    const ids: number[] = [];
    let start = 0;
    while (start < word.length) {
      let end = word.length;
      let found = -1;
      while (start < end) {
        const piece = (start > 0 ? '##' : '') + word.slice(start, end);
        const id = this.vocab.get(piece);
        if (id !== undefined) {
          found = id;
          break;
        }
        end--;
      }
      if (found < 0) return [this.unk];
      ids.push(found);
      start = end;
    }
    return ids;
  }

  tokenize(text: string): number[] {
    return this.basic(text).flatMap((w) => this.wordPiece(w));
  }

  /** [CLS] tokens [SEP], cut to maxLen. */
  encode(text: string, maxLen = 128): Encoded {
    const body = this.tokenize(text).slice(0, maxLen - 2);
    const ids = [this.cls, ...body, this.sep];
    return { ids, mask: ids.map(() => 1) };
  }

  /** Split long text into passages of at most maxLen tokens each (by words, so no word is cut). */
  passages(text: string, maxLen = 128, max = 6): string[] {
    const words = text.split(/\s+/).filter(Boolean);
    const out: string[] = [];
    let cur: string[] = [];
    let n = 0;
    for (const w of words) {
      const t = this.tokenize(w).length;
      if (n + t > maxLen - 2 && cur.length) {
        out.push(cur.join(' '));
        if (out.length >= max) return out;
        cur = [];
        n = 0;
      }
      cur.push(w);
      n += t;
    }
    if (cur.length && out.length < max) out.push(cur.join(' '));
    return out;
  }
}
