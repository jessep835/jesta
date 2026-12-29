import { describe, expect, it } from 'vitest';
import { evalMath, formatNumber, parseIntent, parseTimeRange, stripFiller } from '../src/shared/intents';

describe('maths in search', () => {
  it('evaluates sums with precedence and brackets', () => {
    expect(evalMath('12*7')).toBe(84);
    expect(evalMath('2 + 3 × 4')).toBe(14);
    expect(evalMath('(2+3)*4')).toBe(20);
    expect(evalMath('2^10')).toBe(1024);
    expect(evalMath('-5 + 2')).toBe(-3);
    expect(evalMath('1,250 / 5')).toBe(250);
    expect(evalMath('10 % 3')).toBe(1);
  });
  it('ignores things that are not sums', () => {
    for (const s of ['2024', 'hello', '1-800-flowers', 'alert(1)', '2+', '()', '3x', '-7']) expect(evalMath(s)).toBeNull();
  });
  it('formats results', () => {
    expect(formatNumber(1234567)).toBe('1,234,567');
    expect(formatNumber(0.1 + 0.2)).toBe('0.3');
  });
});

describe('requests', () => {
  it('understands resume, media control and moods', () => {
    expect(parseIntent('resume')).toEqual({ kind: 'resume-game' });
    expect(parseIntent('continue my game')).toEqual({ kind: 'resume-game' });
    expect(parseIntent('pause')).toEqual({ kind: 'media', command: 'media.toggle' });
    expect(parseIntent('next song')).toEqual({ kind: 'media', command: 'media.next' });
    expect(parseIntent('play something chill')).toEqual({ kind: 'mood', tag: 'chillout', label: 'chill' });
    expect(parseIntent('jazz music')).toEqual({ kind: 'mood', tag: 'jazz', label: 'jazz' });
    expect(parseIntent('play some lofi')).toEqual({ kind: 'mood', tag: 'lofi', label: 'lo-fi' });
    expect(parseIntent('play hollow knight')).toEqual({ kind: 'play', what: 'hollow knight' });
  });
  it('leaves ordinary searches alone', () => {
    for (const s of ['youtube', 'minecraft', 'how to play chess', 'resume template']) expect(parseIntent(s)).toBeNull();
  });
});

describe('time phrases', () => {
  // Wednesday 2026-12-16 15:00 local time
  const now = new Date(2026, 11, 16, 15, 0).getTime();
  const day = (y: number, m: number, d: number) => new Date(y, m, d).getTime();
  it('finds ranges and removes the phrase', () => {
    expect(parseTimeRange('black holes last week', now)).toEqual({ range: { from: day(2026, 11, 7), to: day(2026, 11, 14), label: 'last week' }, rest: 'black holes' });
    expect(parseTimeRange('recipe yesterday', now).range).toMatchObject({ from: day(2026, 11, 15), to: day(2026, 11, 16) });
    expect(parseTimeRange('that thing on monday', now).range).toMatchObject({ from: day(2026, 11, 14), to: day(2026, 11, 15) });
    expect(parseTimeRange('taxes in march', now).range).toMatchObject({ from: day(2026, 2, 1), to: day(2026, 3, 1) });
    expect(parseTimeRange('black holes', now)).toEqual({ range: null, rest: 'black holes' });
  });
  it('strips conversational filler', () => {
    expect(stripFiller('that article about black holes I read')).toBe('black holes');
    expect(stripFiller('the recipe with brown butter')).toBe('brown butter');
    expect(stripFiller('find the video about rust lifetimes')).toBe('rust lifetimes');
  });
});
