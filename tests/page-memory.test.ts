import { describe, expect, it } from 'vitest';
import { ftsQuery, PageMemory, snippetFor } from '../src/main/services/page-memory';
import { tempDb } from './helpers';

const long = (s: string) => `${s} `.repeat(8);

describe('remembering pages', () => {
  it('builds safe full-text queries', () => {
    expect(ftsQuery('Black holes!')).toBe('"black"* OR "holes"*');
    expect(ftsQuery('" OR 1=1 --')).toBeNull();
    expect(ftsQuery('"black" OR holes)')).toBe('"black"* OR "holes"*');
    expect(ftsQuery('the article about the government')).toBe('"government"*');
    expect(ftsQuery('the of and')).toBeNull();
    expect(ftsQuery('!!')).toBeNull();
  });

  it('finds pages by their words, with stemming and a time range', () => {
    const m = new PageMemory(tempDb().db);
    m.record('https://a.test/holes', 'Event horizons', long('What happens at the edge of a black hole, explained simply.'), 1000);
    m.record('https://b.test/cookies', 'Cookies', long('Brown butter chocolate chip cookies with sea salt.'), 5000);
    expect(m.keyword('black holes', null).map((h) => h.url)).toEqual(['https://a.test/holes']);
    expect(m.keyword('cookie', null)[0].url).toBe('https://b.test/cookies');
    expect(m.keyword('black hole', { from: 2000, to: 9000 })).toEqual([]);
    expect(m.count()).toEqual({ pages: 2, embedded: 0 });
  });

  it('ranks stored vectors by similarity and keeps the best passage', () => {
    const m = new PageMemory(tempDb().db);
    m.record('https://a.test/', 'A', long('alpha text for the first page'), 1);
    m.record('https://b.test/', 'B', long('beta text for the second page'), 2);
    m.setVectors('https://a.test/', [new Float32Array([1, 0, 0]), new Float32Array([0.6, 0.8, 0])]);
    m.setVectors('https://b.test/', [new Float32Array([0, 0, 1])]);
    const hits = m.nearest(new Float32Array([0, 1, 0]), null);
    expect(hits.map((h) => [h.url, Math.round(h.score * 10) / 10])).toEqual([['https://a.test/', 0.8], ['https://b.test/', 0]]);
    expect(m.count().embedded).toBe(2);
    expect(m.pending(10)).toEqual([]);
  });

  it('re-embeds a page whose text changed, and clears with history', () => {
    const { db } = tempDb();
    const m = new PageMemory(db);
    m.record('https://a.test/', 'A', long('first version of the text'), 1);
    m.setVectors('https://a.test/', [new Float32Array([1, 0])]);
    m.record('https://a.test/', 'A', long('second version of the text'), 2);
    expect(m.pending(5).map((p) => p.url)).toEqual(['https://a.test/']);
    m.clear();
    expect(m.count()).toEqual({ pages: 0, embedded: 0 });
    expect(m.keyword('version', null)).toEqual([]);
  });

  it('skips near-empty pages and makes snippets around the match', () => {
    const m = new PageMemory(tempDb().db);
    m.record('https://a.test/', 'A', 'too short', 1);
    expect(m.count().pages).toBe(0);
    expect(snippetFor('x '.repeat(100) + 'the quasar is bright', 'quasar')).toContain('quasar');
  });
});
