// Fixed-row virtualisation for large collections (tens of thousands of files).

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export interface VirtualGridProps {
  count: number;
  /** Height of one row in px (including gap). */
  rowHeight: number;
  /** Minimum column width; columns are computed from available width. Use 0 for a single-column list. */
  minColumnWidth: number;
  gap?: number;
  overscan?: number;
  padding?: number;
  header?: ReactNode;
  renderItem: (index: number, style: React.CSSProperties) => ReactNode;
  onRange?: (start: number, end: number) => void;
  className?: string;
}

export function VirtualGrid({ count, rowHeight, minColumnWidth, gap = 12, overscan = 4, padding = 0, header, renderItem, onRange, className = '' }: VirtualGridProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [headerH, setHeaderH] = useState(0);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setWidth(el.clientWidth - padding * 2);
      setHeight(el.clientHeight);
      setHeaderH(headerRef.current?.offsetHeight ?? 0);
    });
    ro.observe(el);
    if (headerRef.current) ro.observe(headerRef.current);
    return () => ro.disconnect();
  }, [padding]);

  const columns = minColumnWidth ? Math.max(1, Math.floor((width + gap) / (minColumnWidth + gap))) : 1;
  const colWidth = columns > 0 ? (width - gap * (columns - 1)) / columns : width;
  const rows = Math.ceil(count / columns);
  const top = Math.max(0, scrollTop - headerH);
  const firstRow = Math.max(0, Math.floor(top / rowHeight) - overscan);
  const lastRow = Math.min(rows - 1, Math.ceil((top + height) / rowHeight) + overscan);
  const start = firstRow * columns;
  const end = Math.min(count, (lastRow + 1) * columns);

  useEffect(() => {
    onRange?.(start, end);
  }, [start, end, onRange]);

  const items: ReactNode[] = [];
  for (let i = start; i < end; i++) {
    const r = Math.floor(i / columns);
    const c = i % columns;
    items.push(
      renderItem(i, {
        position: 'absolute',
        top: r * rowHeight,
        left: c * (colWidth + gap),
        width: colWidth,
        height: rowHeight - (minColumnWidth ? gap : 0),
      }),
    );
  }

  return (
    <div ref={scroller} className={`virtual ${className}`} style={{ overflowY: 'auto', position: 'relative', flex: 1, minHeight: 0, padding: `0 ${padding}px` }} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
      <div ref={headerRef}>{header}</div>
      <div style={{ position: 'relative', height: rows * rowHeight }}>{items}</div>
    </div>
  );
}
