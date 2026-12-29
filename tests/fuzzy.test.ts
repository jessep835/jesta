import { describe, expect, it } from 'vitest';
import { bestFieldMatch, damerau, frecency, fuzzyMatch, normalise, rank } from '../src/shared/fuzzy';

describe('fuzzyMatch', () => {
  it('returns no match for empty input', () => {
    expect(fuzzyMatch('', 'Firefox').score).toBe(0);
    expect(fuzzyMatch('a', '').score).toBe(0);
  });

  it('orders tiers: exact > prefix > word prefix > substring > subsequence', () => {
    const exact = fuzzyMatch('code', 'code').score;
    const prefix = fuzzyMatch('code', 'Codebase').score;
    const word = fuzzyMatch('code', 'Visual Studio Code').score;
    const sub = fuzzyMatch('code', 'Unicodeify').score;
    const subseq = fuzzyMatch('vsc', 'Visual Studio Code').score;
    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(word);
    expect(word).toBeGreaterThan(sub);
    expect(sub).toBeGreaterThan(0);
    expect(subseq).toBeGreaterThan(0);
  });

  it('is case and accent insensitive', () => {
    expect(fuzzyMatch('BEYONCE', 'Beyoncé').score).toBe(1000);
    expect(normalise('Crème Brûlée')).toBe('creme brulee');
  });

  it('matches acronyms of multi-word names', () => {
    expect(fuzzyMatch('tabs', 'Totally Accurate Battle Simulator').score).toBeGreaterThan(0);
    expect(fuzzyMatch('ps', 'Adobe Photoshop').score).toBeGreaterThan(0);
  });

  it('tolerates a small typo but rejects unrelated text', () => {
    expect(fuzzyMatch('spotfy', 'Spotify').score).toBeGreaterThan(0);
    expect(fuzzyMatch('warframe', 'Notepad').score).toBe(0);
  });

  it('reports highlight positions within the target', () => {
    const r = fuzzyMatch('stu', 'Visual Studio Code');
    expect(r.positions.length).toBe(3);
    expect('Visual Studio Code'.slice(r.positions[0], r.positions[0] + 3)).toBe('Stu');
  });
});

describe('damerau', () => {
  it('counts edits including transpositions', () => {
    expect(damerau('abc', 'abc')).toBe(0);
    expect(damerau('abc', 'acb')).toBe(1);
    expect(damerau('kitten', 'sitting')).toBe(3);
  });
});

describe('frecency and rank', () => {
  const now = Date.UTC(2026, 0, 31);
  it('prefers recent use over old use with the same count', () => {
    expect(frecency(5, now - 3600_000, now)).toBeGreaterThan(frecency(5, now - 60 * 86400_000, now));
    expect(frecency(0, now, now)).toBe(0);
  });
  it('prefers frequent use with equal recency', () => {
    expect(frecency(20, now - 1000, now)).toBeGreaterThan(frecency(2, now - 1000, now));
  });
  it('combines match quality, weight and usage', () => {
    expect(rank({ match: 0, weight: 2, frecency: 10 })).toBe(0);
    const unused = rank({ match: 600, weight: 1, frecency: 0 });
    const used = rank({ match: 600, weight: 1, frecency: 3 });
    expect(used).toBeGreaterThan(unused);
    expect(rank({ match: 600, weight: 1.2, frecency: 0 })).toBeGreaterThan(unused);
  });
  it('bestFieldMatch applies field multipliers', () => {
    const title = bestFieldMatch('report', [['Quarterly report', 1], [null, 1]]);
    const pathOnly = bestFieldMatch('report', [['notes.txt', 1], ['C:/report/notes.txt', 0.5]]);
    expect(title).toBeGreaterThan(pathOnly);
    expect(pathOnly).toBeGreaterThan(0);
  });
});

describe('fuzzyMatch with length-changing characters', () => {
  it('keeps positions aligned with the original text', () => {
    for (const target of ['\uFB01nance report', 'Cafe\u0301 Noir', 'Ⅻ Chapter', 'İstanbul Trip', 'Brand™ Guide']) {
      for (const q of ['fin', 'noir', 'chap', 'trip', 'guide', 'cn', 'xq']) {
        const r = fuzzyMatch(q, target);
        for (const p of r.positions) expect(p).toBeLessThan(target.length);
      }
    }
    expect(fuzzyMatch('istanbul', 'İstanbul Trip').score).toBeGreaterThan(0);
    expect(fuzzyMatch('cafe', 'Café').score).toBeGreaterThan(800);
  });
});
