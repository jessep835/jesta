import { describe, expect, it } from 'vitest';
import { BUILTIN_ENGINES, buildSearchUrl, classifyInput, displayUrl, isAllowedScheme, originOf } from '../src/shared/omnibox';

const c = (s: string) => classifyInput(s, BUILTIN_ENGINES, 'duckduckgo');

describe('classifyInput', () => {
  it('treats bare domains as URLs', () => {
    expect(c('example.com')).toEqual({ kind: 'url', url: 'https://example.com' });
    expect(c('news.ycombinator.com/item?id=1')).toEqual({ kind: 'url', url: 'https://news.ycombinator.com/item?id=1' });
  });
  it('keeps explicit schemes', () => {
    expect(c('http://example.com')).toEqual({ kind: 'url', url: 'http://example.com' });
    expect(c('https:example.com')).toEqual({ kind: 'url', url: 'https://example.com' });
    expect(c('about:blank')).toEqual({ kind: 'url', url: 'about:blank' });
  });
  it('uses http for localhost and private IPs', () => {
    expect(c('localhost:5173')).toEqual({ kind: 'url', url: 'http://localhost:5173' });
    expect(c('192.168.1.10/admin')).toEqual({ kind: 'url', url: 'http://192.168.1.10/admin' });
  });
  it('turns Windows paths into file URLs, including paths with spaces', () => {
    expect(c('C:\\Users')).toEqual({ kind: 'url', url: 'file:///C:/Users' });
    expect(c('D:\\My Files\\a.pdf')).toEqual({ kind: 'url', url: 'file:///D:/My%20Files/a.pdf' });
  });
  it('treats phrases and unknown words as searches', () => {
    const r = c('how tall is everest');
    expect(r.kind).toBe('search');
    expect(c('typescript').kind).toBe('search');
    expect(c('file.unknownext').kind).toBe('search');
  });
  it('supports keyword engines and forced search', () => {
    const r = c('w quantum mechanics');
    expect(r).toMatchObject({ kind: 'search', query: 'quantum mechanics', engine: { id: 'wikipedia' } });
    expect(c('?example.com')).toMatchObject({ kind: 'search', query: 'example.com' });
  });
  it('does not treat unsupported schemes as URLs', () => {
    expect(c('javascript:alert(1)').kind).toBe('search');
  });
  it('falls back to the first engine when the default is unknown', () => {
    expect(classifyInput('cats and dogs', BUILTIN_ENGINES, 'nope')).toMatchObject({ engine: { id: 'jesta' } });
  });
});

describe('helpers', () => {
  it('builds encoded search URLs', () => {
    expect(buildSearchUrl(BUILTIN_ENGINES.find((e) => e.id === 'duckduckgo')!, 'a&b c')).toBe('https://duckduckgo.com/?q=a%26b%20c');
  });
  it('only allows safe schemes for navigation', () => {
    expect(isAllowedScheme('https://x.com')).toBe(true);
    expect(isAllowedScheme('javascript:alert(1)')).toBe(false);
    expect(isAllowedScheme('steam://run/1')).toBe(false);
    expect(isAllowedScheme('not a url')).toBe(false);
  });
  it('formats URLs for display', () => {
    expect(displayUrl('https://www.example.com/')).not.toContain('https://');
    expect(originOf('https://a.b.com/x?y')).toBe('https://a.b.com');
  });
});
