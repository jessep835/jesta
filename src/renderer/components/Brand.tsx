/** The JESTA mark: a J-stroke meeting a square aperture — the web and the desktop joined. */
export function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="0.75" y="0.75" width="22.5" height="22.5" rx="6.25" fill="var(--bg-raised)" stroke="var(--line-strong)" strokeWidth="1" />
      <path d="M14.25 6.25v7.25a3.75 3.75 0 0 1-7.5 0" stroke="var(--accent)" strokeWidth="2.2" strokeLinecap="round" />
      <rect x="16.6" y="5.1" width="2.6" height="2.6" rx="0.7" fill="var(--text)" />
    </svg>
  );
}
