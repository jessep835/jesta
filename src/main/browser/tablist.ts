// Pure tab-ordering rules, independent of Electron (unit tested in tests/tablist.test.ts).

export interface OrderedTab { id: string; pinned: boolean; groupId: string | null; openerId?: string | null; lastAccessed: number }

/** Keep pinned tabs first while preserving relative order. */
export function normaliseOrder<T extends OrderedTab>(tabs: T[]): T[] {
  return [...tabs.filter((t) => t.pinned), ...tabs.filter((t) => !t.pinned)];
}

/** Move a tab to `index`, clamped within its section (pinned or unpinned). */
export function moveTab<T extends OrderedTab>(tabs: T[], id: string, index: number): T[] {
  const from = tabs.findIndex((t) => t.id === id);
  if (from < 0) return tabs;
  const tab = tabs[from];
  const rest = tabs.filter((t) => t.id !== id);
  const pinnedCount = rest.filter((t) => t.pinned).length;
  const min = tab.pinned ? 0 : pinnedCount;
  const max = tab.pinned ? pinnedCount : rest.length;
  const to = Math.max(min, Math.min(max, index));
  rest.splice(to, 0, tab);
  return rest;
}

/** Index at which a new tab opened from `openerId` should be inserted (after opener and its earlier children). */
export function insertionIndex<T extends OrderedTab>(tabs: T[], openerId: string | null | undefined): number {
  if (!openerId) return tabs.length;
  const openerIdx = tabs.findIndex((t) => t.id === openerId);
  if (openerIdx < 0) return tabs.length;
  let i = openerIdx + 1;
  while (i < tabs.length && tabs[i].openerId === openerId) i++;
  return i;
}

/** Which tab becomes active when `closingId` closes. Prefers the opener if it opened this tab, then right, then left. */
export function nextActiveAfterClose<T extends OrderedTab>(tabs: T[], closingId: string): string | null {
  const idx = tabs.findIndex((t) => t.id === closingId);
  if (idx < 0) return null;
  const closing = tabs[idx];
  if (closing.openerId && tabs.some((t) => t.id === closing.openerId)) {
    // Only return to the opener if no sibling opened from it sits right after
    const right = tabs[idx + 1];
    if (!right || right.openerId !== closing.openerId) return closing.openerId;
  }
  if (tabs[idx + 1]) return tabs[idx + 1].id;
  if (tabs[idx - 1]) return tabs[idx - 1].id;
  return null;
}

/** Groups must be contiguous: after a move, pull members of a group together around the first member. */
export function compactGroups<T extends OrderedTab>(tabs: T[]): T[] {
  const out: T[] = [];
  const placed = new Set<string>();
  for (const t of tabs) {
    if (placed.has(t.id)) continue;
    if (t.groupId && !t.pinned) {
      for (const m of tabs) {
        if (m.groupId === t.groupId && !m.pinned && !placed.has(m.id)) {
          out.push(m);
          placed.add(m.id);
        }
      }
    } else {
      out.push(t);
      placed.add(t.id);
    }
  }
  return out;
}

export function cycleIndex(length: number, current: number, delta: number): number {
  if (length === 0) return -1;
  return (((current + delta) % length) + length) % length;
}
