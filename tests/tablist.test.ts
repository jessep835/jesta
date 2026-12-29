import { describe, expect, it } from 'vitest';
import { compactGroups, cycleIndex, insertionIndex, moveTab, nextActiveAfterClose, normaliseOrder, type OrderedTab } from '../src/main/browser/tablist';

const t = (id: string, extra: Partial<OrderedTab> = {}): OrderedTab => ({ id, pinned: false, groupId: null, openerId: null, lastAccessed: 0, ...extra });
const ids = (l: OrderedTab[]) => l.map((x) => x.id).join(',');

describe('tab ordering', () => {
  it('keeps pinned tabs first', () => {
    expect(ids(normaliseOrder([t('a'), t('p', { pinned: true }), t('b')]))).toBe('p,a,b');
  });

  it('moves tabs within their section only', () => {
    const tabs = [t('p1', { pinned: true }), t('p2', { pinned: true }), t('a'), t('b'), t('c')];
    expect(ids(moveTab(tabs, 'c', 2))).toBe('p1,p2,c,a,b');
    expect(ids(moveTab(tabs, 'c', 0))).toBe('p1,p2,c,a,b');
    expect(ids(moveTab(tabs, 'p1', 10))).toBe('p2,p1,a,b,c');
    expect(ids(moveTab(tabs, 'a', 99))).toBe('p1,p2,b,c,a');
    expect(moveTab(tabs, 'missing', 0)).toBe(tabs);
  });

  it('opens child tabs next to their opener, after earlier children', () => {
    const tabs = [t('a'), t('a1', { openerId: 'a' }), t('a2', { openerId: 'a' }), t('b')];
    expect(insertionIndex(tabs, 'a')).toBe(3);
    expect(insertionIndex(tabs, 'b')).toBe(4);
    expect(insertionIndex(tabs, null)).toBe(4);
    expect(insertionIndex(tabs, 'gone')).toBe(4);
  });

  it('chooses the next active tab sensibly on close', () => {
    const tabs = [t('a'), t('b'), t('child', { openerId: 'a' }), t('d')];
    expect(nextActiveAfterClose(tabs, 'child')).toBe('a');
    expect(nextActiveAfterClose(tabs, 'b')).toBe('child');
    expect(nextActiveAfterClose(tabs, 'd')).toBe('child');
    expect(nextActiveAfterClose([t('only')], 'only')).toBeNull();
    const siblings = [t('a'), t('c1', { openerId: 'a' }), t('c2', { openerId: 'a' })];
    expect(nextActiveAfterClose(siblings, 'c1')).toBe('c2');
  });

  it('keeps group members contiguous', () => {
    const tabs = [t('a', { groupId: 'g' }), t('b'), t('c', { groupId: 'g' }), t('d')];
    expect(ids(compactGroups(tabs))).toBe('a,c,b,d');
  });

  it('cycles with wrap-around', () => {
    expect(cycleIndex(3, 2, 1)).toBe(0);
    expect(cycleIndex(3, 0, -1)).toBe(2);
    expect(cycleIndex(0, 0, 1)).toBe(-1);
  });
});
