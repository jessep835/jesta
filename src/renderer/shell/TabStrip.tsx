import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useApp, NEW_TAB_URL } from '../stores/app';
import { invoke, isPrivateWindow } from '../lib/api';
import { runAction } from '../lib/actions';
import { Icon } from '../components/Icon';
import { Favicon, IconButton, Menu, type MenuItem } from '../components/ui';
import type { TabGroup, TabState } from '@shared/types';

const GROUP_COLORS = [
  { name: 'Amber', value: '#E2A55B' },
  { name: 'Sage', value: '#8FB79A' },
  { name: 'Azure', value: '#7FA8E8' },
  { name: 'Iris', value: '#A39BEF' },
  { name: 'Rose', value: '#E5909E' },
  { name: 'Teal', value: '#6CC4C0' },
];

export function TabStrip() {
  const tabs = useApp((s) => s.tabs.tabs);
  const groups = useApp((s) => s.tabs.groups);
  const activeId = useApp((s) => s.tabs.activeTabId);
  const surface = useApp((s) => s.surface);
  const scroller = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [drag, setDrag] = useState<{ id: string; over: string | null; after: boolean } | null>(null);
  const [groupMenu, setGroupMenu] = useState<{ group: TabGroup; anchor: HTMLElement } | null>(null);

  // Decide whether titles fit; tabs below ~84px show only their icon.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => {
      const unpinned = tabs.filter((t) => !t.pinned && !isCollapsed(t, groups)).length || 1;
      const pinnedW = tabs.filter((t) => t.pinned).length * 40;
      const avail = el.parentElement!.clientWidth - pinnedW - 80 - groups.length * 60;
      setNarrow(avail / unpinned < 84);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el.parentElement!);
    return () => ro.disconnect();
  }, [tabs, groups]);

  // Keep the active tab scrolled into view.
  useEffect(() => {
    const el = scroller.current?.querySelector<HTMLElement>('.tab.is-active');
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId]);

  const onWheel = (e: React.WheelEvent) => {
    if (scroller.current && Math.abs(e.deltaY) > Math.abs(e.deltaX)) scroller.current.scrollLeft += e.deltaY;
  };

  const drop = () => {
    if (!drag || !drag.over || drag.over === drag.id) return setDrag(null);
    const from = tabs.findIndex((t) => t.id === drag.id);
    let to = tabs.findIndex((t) => t.id === drag.over);
    if (drag.after) to += 1;
    if (from < to) to -= 1;
    invoke('tabs:move', { tabId: drag.id, index: Math.max(0, to) });
    setDrag(null);
  };

  const rendered: React.ReactNode[] = [];
  let lastGroup: string | null = null;
  for (const t of tabs) {
    const g = t.groupId ? groups.find((x) => x.id === t.groupId) : undefined;
    if (g && g.id !== lastGroup) {
      const count = tabs.filter((x) => x.groupId === g.id).length;
      rendered.push(
        <button
          key={`g-${g.id}`}
          className={`tab-group-chip ${g.collapsed ? 'is-collapsed' : ''}`}
          style={{ ['--group' as string]: g.color }}
          onClick={() => invoke('groups:update', { groupId: g.id, collapsed: !g.collapsed })}
          onContextMenu={(e) => {
            e.preventDefault();
            setGroupMenu({ group: g, anchor: e.currentTarget });
          }}
          data-tip={g.collapsed ? 'Expand group' : 'Collapse group'}
        >
          <span className="tab-group-dot" />
          {g.name ? <span className="ellipsis">{g.name}</span> : null}
          {(g.collapsed || !g.name) && <span className="tab-group-count tnum">{count}</span>}
        </button>,
      );
    }
    lastGroup = g?.id ?? null;
    if (g?.collapsed && t.id !== activeId) continue;
    rendered.push(
      <Tab
        key={t.id}
        tab={t}
        active={t.id === activeId && surface === 'browser'}
        selected={t.id === activeId}
        narrow={narrow && !t.pinned}
        group={g}
        dragState={drag?.over === t.id ? (drag.after ? 'after' : 'before') : drag?.id === t.id ? 'dragging' : null}
        onDragStart={() => setDrag({ id: t.id, over: null, after: false })}
        onDragOver={(after) => drag && setDrag({ ...drag, over: t.id, after })}
        onDrop={drop}
        onDragEnd={() => setDrag(null)}
      />,
    );
  }

  const groupItems: MenuItem[] = groupMenu
    ? [
        { id: 'rename', label: 'Name group…', icon: 'pencil', onSelect: async () => {
          const name = await useApp.getState().prompt({ title: 'Name tab group', initial: groupMenu.group.name, confirmLabel: 'Save' });
          if (name !== null) invoke('groups:update', { groupId: groupMenu.group.id, name: name.trim() });
        } },
        { id: 'collapse', label: groupMenu.group.collapsed ? 'Expand' : 'Collapse', icon: groupMenu.group.collapsed ? 'chevron-down' : 'chevron-up', onSelect: () => invoke('groups:update', { groupId: groupMenu.group.id, collapsed: !groupMenu.group.collapsed }) },
        { id: 's1', label: '', separator: true },
        ...GROUP_COLORS.map((c) => ({ id: c.value, label: c.name, checked: groupMenu.group.color === c.value, onSelect: () => invoke('groups:update', { groupId: groupMenu.group.id, color: c.value }) })),
        { id: 's2', label: '', separator: true },
        { id: 'new', label: 'New tab in group', icon: 'plus', onSelect: () => invoke('tabs:create', { groupId: groupMenu.group.id, index: tabs.map((t) => t.groupId).lastIndexOf(groupMenu.group.id) + 1 }) },
        { id: 'ungroup', label: 'Ungroup', icon: 'layers', onSelect: () => invoke('groups:ungroup', { groupId: groupMenu.group.id }) },
        { id: 'close', label: 'Close group', icon: 'x', danger: true, onSelect: () => invoke('groups:close', { groupId: groupMenu.group.id }) },
      ]
    : [];

  return (
    <div className="tabstrip" onDoubleClick={(e) => e.target === e.currentTarget && runAction('tab.new')}>
      {isPrivateWindow && (
        <span className="private-badge">
          <Icon name="venetian-mask" size={13} /> Private
        </span>
      )}
      <div className="tabs-scroll" ref={scroller} onWheel={onWheel} role="tablist" aria-label="Tabs" onDragOver={(e) => e.preventDefault()}>
        {rendered}
        <IconButton className="tab-new" icon="plus" label="New tab" shortcut="Ctrl+T" size="sm" onClick={() => runAction('tab.new')} />
      </div>
      <div className="tabstrip-drag" onDoubleClick={() => runAction('tab.new')} />
      <Menu anchor={groupMenu?.anchor ?? null} open={!!groupMenu} onClose={() => setGroupMenu(null)} items={groupItems} />
    </div>
  );
}

function isCollapsed(t: TabState, groups: TabGroup[]) {
  return !!t.groupId && !!groups.find((g) => g.id === t.groupId)?.collapsed;
}

interface TabProps {
  tab: TabState;
  active: boolean;
  selected: boolean;
  narrow: boolean;
  group?: TabGroup;
  dragState: 'before' | 'after' | 'dragging' | null;
  onDragStart(): void;
  onDragOver(after: boolean): void;
  onDrop(): void;
  onDragEnd(): void;
}

const Tab = memo(function Tab({ tab, active, selected, narrow, group, dragState, onDragStart, onDragOver, onDrop, onDragEnd }: TabProps) {
  const title = tab.url === NEW_TAB_URL ? 'New tab' : tab.title || tab.url;
  const select = () => {
    invoke('tabs:activate', { tabId: tab.id });
    useApp.getState().setSurface('browser');
  };
  return (
    <div
      role="tab"
      aria-selected={selected}
      tabIndex={-1}
      className={[
        'tab',
        active && 'is-active',
        tab.pinned && 'is-pinned',
        narrow && 'is-narrow',
        group && 'in-group',
        dragState === 'dragging' && 'is-dragging',
        dragState === 'before' && 'is-drop-before',
        dragState === 'after' && 'is-drop-after',
      ].filter(Boolean).join(' ')}
      style={group ? { ['--group' as string]: group.color } : undefined}
      data-tip={tab.pinned || narrow ? title : undefined}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/uri-list', tab.url);
        onDragStart();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        onDragOver(e.clientX > r.left + r.width / 2);
      }}
      onDrop={(e) => {
        e.preventDefault();
        onDrop();
      }}
      onDragEnd={onDragEnd}
      onMouseDown={(e) => {
        if (e.button === 0) select();
      }}
      onAuxClick={(e) => {
        if (e.button === 1) invoke('tabs:close', { tabId: tab.id });
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        invoke('menu:tab', { tabId: tab.id });
      }}
    >
      <span className="tab-fav">{tab.crashed ? <Icon name="triangle-alert" size={14} className="tab-crash" /> : <Favicon src={tab.url === NEW_TAB_URL ? null : tab.favicon} url={tab.url} loading={tab.loading && !tab.discarded} />}</span>
      {!tab.pinned && <span className="tab-title">{title}</span>}
      {!tab.pinned && (tab.audible || tab.muted) && (
        <button
          className="tab-audio"
          aria-label={tab.muted ? 'Unmute tab' : 'Mute tab'}
          data-tip={tab.muted ? 'Unmute' : 'Mute'}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => invoke('tabs:command', { tabId: tab.id, command: 'toggleMute' })}
        >
          <Icon name={tab.muted ? 'volume-x' : 'volume-2'} size={13} />
        </button>
      )}
      {!tab.pinned && (
        <IconButton
          className="tab-close"
          icon="x"
          label="Close tab"
          size="xs"
          shortcut="Ctrl+W"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => invoke('tabs:close', { tabId: tab.id })}
        />
      )}
    </div>
  );
});
