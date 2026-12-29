// JESTA Movies: free, legal films streamed from the Internet Archive inside JESTA's own player.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '../lib/api';
import { useLive } from '../lib/hooks';
import { useApp } from '../stores/app';
import { usePlayer } from '../stores/player';
import { Icon } from '../components/Icon';
import { Button, EmptyState, IconButton, Skeleton, TextField, useLayer } from '../components/ui';
import type { Movie, MoviePlayback, MovieProgress } from '@shared/types';
import { pendingMovie } from '../lib/movies';
import { clock, locate } from '../lib/movie-time';
import './movies.css';

type Progress = Record<string, MovieProgress>;

const GENRES: { id: string; label: string; match: string[] }[] = [
  { id: 'comedy', label: 'Comedy', match: ['comedy'] },
  { id: 'horror', label: 'Horror', match: ['horror'] },
  { id: 'scifi', label: 'Sci-fi & fantasy', match: ['scifi', 'fantasy'] },
  { id: 'crime', label: 'Crime, noir & thrillers', match: ['crime', 'noir', 'thriller'] },
  { id: 'adventure', label: 'Adventure, action & war', match: ['adventure', 'action', 'war'] },
  { id: 'western', label: 'Westerns', match: ['western'] },
  { id: 'romance', label: 'Romance', match: ['romance'] },
  { id: 'drama', label: 'Drama', match: ['drama'] },
  { id: 'musical', label: 'Musicals', match: ['musical'] },
  { id: 'animation', label: 'Animation & family', match: ['animation', 'family'] },
  { id: 'documentary', label: 'Documentaries', match: ['documentary'] },
  { id: 'silent', label: 'Silent era', match: ['silent'] },
  { id: 'short', label: 'Short films', match: ['short'] },
];

/** Free, ad-supported services that need no account. They open as normal tabs. */
const FREE_SERVICES = [
  { name: 'Tubi', url: 'https://tubitv.com/', body: 'Thousands of recent films and series, free with ads.' },
  { name: 'Pluto TV', url: 'https://pluto.tv/', body: 'Live channels and on-demand films, free with ads.' },
];

export const runtime = (m: number | null) => (!m ? '' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim());
const openTab = (url: string) => invoke('tabs:navigate', { input: url, newTab: true }).then(() => useApp.getState().setSurface('browser'));
const matches = (f: Movie, g: (typeof GENRES)[number]) => f.genres.some((x) => g.match.includes(x));
const resumable = (p?: MovieProgress) => !!p && !p.finished && p.position + p.part > 0;

function useMovieState() {
  const { data } = useLive(() => invoke('movies:state'), ['movies:changed']);
  return data ?? { progress: {} as Progress, list: [] as string[] };
}


export default function Movies() {
  const { data: catalog, loading } = useLive(() => invoke('movies:catalog'), []);
  const { progress, list } = useMovieState();
  const [text, setText] = useState('');
  const [genre, setGenre] = useState<string | null>(null);
  const [details, setDetails] = useState<Movie | null>(null);
  const [playing, setPlaying] = useState<{ film: Movie; fromStart: boolean } | null>(null);
  const films = useMemo(() => catalog?.films ?? [], [catalog]);
  const byId = useMemo(() => new Map(films.map((f) => [f.id, f])), [films]);

  useEffect(() => {
    const take = () => {
      if (!pendingMovie.id || !byId.size) return;
      const f = byId.get(pendingMovie.id);
      pendingMovie.id = null;
      if (!f) return;
      if (pendingMovie.play) {
        setDetails(null);
        setPlaying({ film: f, fromStart: false });
      } else setDetails(f);
    };
    take();
    window.addEventListener('jesta:open-movie', take);
    return () => window.removeEventListener('jesta:open-movie', take);
  }, [byId]);

  const featured = useMemo(() => {
    const pool = films.filter((f) => f.poster && f.plot && f.minutes && f.minutes >= 60).slice(0, 40);
    return pool.length ? pool[Math.floor(Date.now() / 86_400_000) % pool.length] : null;
  }, [films]);

  const continueRow = useMemo(
    () => Object.entries(progress).filter(([, p]) => resumable(p)).sort((a, b) => b[1].updatedAt - a[1].updatedAt).map(([id]) => byId.get(id)).filter((f): f is Movie => !!f),
    [progress, byId],
  );
  const listRow = useMemo(() => list.map((id) => byId.get(id)).filter((f): f is Movie => !!f), [list, byId]);

  const q = text.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!q && !genre) return null;
    const g = GENRES.find((x) => x.id === genre);
    return films.filter((f) => (!g || matches(f, g)) && (!q || `${f.title} ${f.year ?? ''} ${f.directors.join(' ')} ${f.cast.join(' ')}`.toLowerCase().includes(q)));
  }, [films, q, genre]);

  const open = useCallback((f: Movie) => setDetails(f), []);
  const play = (f: Movie, fromStart = false) => {
    setDetails(null);
    setPlaying({ film: f, fromStart });
  };

  return (
    <div className="surface-scroll">
      <div className="surface-page movies-page">
        <div className="surface-header">
          <div>
            <h1 className="surface-title">Movies</h1>
            <p className="surface-subtitle">
              {catalog ? `${films.length.toLocaleString()} free films · no account, no ads · streamed from the Internet Archive` : 'Loading…'}
            </p>
          </div>
          <div className="surface-actions">
            <TextField icon="search" placeholder="Search films, directors, actors" value={text} onChange={(e) => setText(e.target.value)} style={{ width: 300 }} />
          </div>
        </div>

        <div className="mv-chips" role="toolbar" aria-label="Genres">
          <button className={`mv-chip ${!genre ? 'is-on' : ''}`} onClick={() => setGenre(null)}>All</button>
          {GENRES.map((g) => (
            <button key={g.id} className={`mv-chip ${genre === g.id ? 'is-on' : ''}`} onClick={() => setGenre(genre === g.id ? null : g.id)}>{g.label}</button>
          ))}
        </div>

        {loading && !catalog ? (
          <div className="mv-skeleton"><Skeleton h={320} r={16} /><Skeleton h={260} r={12} /></div>
        ) : !films.length ? (
          <EmptyState icon="clapperboard" title="The film catalog is missing" body="This copy of JESTA doesn't include its film list. Reinstalling JESTA restores it." />
        ) : filtered ? (
          <>
          {q.length >= 2 && (
            <button className="mv-tubi" onClick={() => openTab(`https://tubitv.com/search/${encodeURIComponent(text.trim())}`)}>
              <Icon name="search" size={15} /> Search Tubi for “{text.trim()}” <span className="mv-tubi-note">newer films, free with ads</span> <Icon name="external-link" size={13} />
            </button>
          )}
          {filtered.length ? (
            <>
              <div className="mv-count">{filtered.length.toLocaleString()} film{filtered.length === 1 ? '' : 's'}</div>
              <div className="mv-grid">{filtered.slice(0, 300).map((f) => <Card key={f.id} f={f} p={progress[f.id]} onOpen={open} />)}</div>
              {filtered.length > 300 && <p className="mv-more">Showing the 300 most popular. Narrow the search to see others.</p>}
            </>
          ) : (
            <EmptyState icon="search" title="Not in JESTA's free catalog" body="JESTA streams films that are free to watch legally, mostly from before 1931. For newer films, use the Tubi search above." />
          )}
          </>
        ) : (
          <>
            {featured && <Hero f={featured} p={progress[featured.id]} listed={list.includes(featured.id)} onPlay={() => play(featured)} onDetails={() => setDetails(featured)} />}
            {continueRow.length > 0 && <Row title="Continue watching" films={continueRow} progress={progress} onOpen={open} />}
            {listRow.length > 0 && <Row title="My list" films={listRow} progress={progress} onOpen={open} />}
            <section className="mv-free">
              <h2 className="mv-row-title">Newer films, free with ads</h2>
              <p className="mv-free-note">These services have recent films at no cost and need no account. They open in a tab, show their own ads, and are only available in some countries.</p>
              <div className="mv-free-grid">
                {FREE_SERVICES.map((s) => (
                  <button key={s.name} className="mv-free-card" onClick={() => invoke('tabs:navigate', { input: s.url, newTab: true }).then(() => useApp.getState().setSurface('browser'))}>
                    <span className="mv-free-name">{s.name}</span>
                    <span className="mv-free-body">{s.body}</span>
                    <span className="mv-free-go">Open {s.name} <Icon name="external-link" size={13} /></span>
                  </button>
                ))}
              </div>
            </section>
            <Row title="Most celebrated" films={films.slice(0, 30)} progress={progress} onOpen={open} />
            <Row title="In HD" films={films.filter((f) => f.quality >= 720).slice(0, 30)} progress={progress} onOpen={open} />
            {GENRES.map((g) => <Row key={g.id} title={g.label} films={films.filter((f) => matches(f, g)).slice(0, 30)} progress={progress} onOpen={open} onAll={() => setGenre(g.id)} />)}
            <p className="mv-credit">
              Films are listed when Wikidata records them as public domain in the United States, or they were released {catalog?.cutoffYear ?? 1930} or earlier. Video comes from the Internet Archive; summaries and posters from Wikipedia (CC BY-SA).
            </p>
          </>
        )}
      </div>
      {details && <Details f={details} p={progress[details.id]} listed={list.includes(details.id)} onClose={() => setDetails(null)} onPlay={(fromStart) => play(details, fromStart)} />}
      {playing && <Player film={playing.film} resume={playing.fromStart ? undefined : progress[playing.film.id]} onClose={() => setPlaying(null)} />}
    </div>
  );
}

function Poster({ f, className = '' }: { f: Movie; className?: string }) {
  const [ok, setOk] = useState(true);
  if (f.poster && ok) return <img className={`mv-poster ${className}`} src={f.poster} alt="" loading="lazy" draggable={false} onError={() => setOk(false)} />;
  return (
    <div className={`mv-poster mv-poster-blank ${className}`} aria-hidden>
      <span className="mv-blank-title">{f.title}</span>
      {f.year && <span className="mv-blank-year">{f.year}</span>}
    </div>
  );
}

const Card = memo(function Card({ f, p, onOpen }: { f: Movie; p?: MovieProgress; onOpen: (f: Movie) => void }) {
  const pct = resumable(p) && p!.total ? Math.min(100, (p!.position / p!.total) * 100) : 0;
  return (
    <button className="mv-card" onClick={() => onOpen(f)} aria-label={`${f.title}${f.year ? `, ${f.year}` : ''}`}>
      <div className="mv-card-art">
        <Poster f={f} />
        {f.quality >= 720 && <span className="mv-badge">HD</span>}
        {p?.finished && <span className="mv-badge mv-badge-seen"><Icon name="check" size={11} /> Watched</span>}
        {pct > 0 && <span className="mv-card-bar"><span style={{ width: `${pct}%` }} /></span>}
      </div>
      <span className="mv-card-title ellipsis">{f.title}</span>
      <span className="mv-card-meta tnum">{[f.year, runtime(f.minutes)].filter(Boolean).join(' · ')}</span>
    </button>
  );
});

function Row({ title, films, progress, onOpen, onAll }: { title: string; films: Movie[]; progress: Progress; onOpen: (f: Movie) => void; onAll?: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  if (!films.length) return null;
  const scroll = (d: number) => ref.current?.scrollBy({ left: d * (ref.current.clientWidth - 120), behavior: 'smooth' });
  return (
    <section className="mv-row">
      <div className="mv-row-head">
        <h2 className="mv-row-title">{title}</h2>
        <div className="mv-row-actions">
          {onAll && <Button size="sm" variant="ghost" iconRight="chevron-right" onClick={onAll}>See all</Button>}
          <IconButton icon="chevron-left" label="Scroll left" size="sm" onClick={() => scroll(-1)} />
          <IconButton icon="chevron-right" label="Scroll right" size="sm" onClick={() => scroll(1)} />
        </div>
      </div>
      <div className="mv-row-track" ref={ref}>{films.map((f) => <Card key={f.id} f={f} p={progress[f.id]} onOpen={onOpen} />)}</div>
    </section>
  );
}

function Meta({ f }: { f: Movie }) {
  return <span className="tnum">{[f.year, runtime(f.minutes), f.quality ? `${f.quality >= 720 ? 'HD' : 'SD'} · ${f.quality}p` : null].filter(Boolean).join(' · ')}</span>;
}

function ListButton({ f, listed, size = 'md' }: { f: Movie; listed: boolean; size?: 'md' | 'lg' }) {
  return (
    <Button size={size} variant="ghost" icon={listed ? 'check' : 'plus'} onClick={() => invoke('movies:setListed', { movieId: f.id, listed: !listed })}>
      My list
    </Button>
  );
}

function Hero({ f, p, listed, onPlay, onDetails }: { f: Movie; p?: MovieProgress; listed: boolean; onPlay: () => void; onDetails: () => void }) {
  return (
    <section className="mv-hero">
      {f.poster && <img className="mv-hero-bg" src={f.poster} alt="" draggable={false} />}
      <div className="mv-hero-shade" />
      <div className="mv-hero-body">
        <span className="mv-hero-label">Today’s pick</span>
        <h2 className="mv-hero-title">{f.title}</h2>
        <p className="mv-hero-meta"><Meta f={f} />{f.directors[0] && ` · ${f.directors[0]}`}</p>
        <p className="mv-hero-plot">{f.plot || f.blurb}</p>
        <div className="mv-hero-actions">
          <Button size="lg" variant="primary" icon="play" onClick={onPlay}>{resumable(p) ? 'Resume' : 'Play'}</Button>
          <ListButton f={f} listed={listed} size="lg" />
          <Button size="lg" variant="ghost" icon="info" onClick={onDetails}>Details</Button>
        </div>
      </div>
      {f.poster && <img className="mv-hero-poster" src={f.poster} alt="" draggable={false} />}
    </section>
  );
}

function Details({ f, p, listed, onClose, onPlay }: { f: Movie; p?: MovieProgress; listed: boolean; onClose: () => void; onPlay: (fromStart: boolean) => void }) {
  useLayer(true);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const canResume = resumable(p);
  return (
    <div className="mv-modal" role="dialog" aria-modal aria-label={f.title} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mv-details">
        <IconButton className="mv-details-close" icon="x" label="Close" onClick={onClose} />
        <Poster f={f} className="mv-details-poster" />
        <div className="mv-details-body">
          <h2 className="mv-details-title">{f.title}</h2>
          <p className="mv-details-meta"><Meta f={f} /></p>
          {f.genres.length > 0 && <p className="mv-details-genres">{f.genres.filter((g) => g !== 'short').map((g) => GENRES.find((x) => x.match.includes(g))?.label.split(/[ ,&]/)[0] ?? g).filter((v, i, a) => a.indexOf(v) === i).join(' · ')}</p>}
          <div className="mv-details-actions">
            <Button size="lg" variant="primary" icon="play" onClick={() => onPlay(false)}>{canResume ? `Resume from ${clock(p!.position)}` : 'Play'}</Button>
            {canResume && <Button size="lg" variant="ghost" icon="rotate-ccw" onClick={() => onPlay(true)}>Start over</Button>}
            <ListButton f={f} listed={listed} size="lg" />
          </div>
          <p className="mv-details-plot">{f.plot || f.blurb || 'No summary available.'}</p>
          <dl className="mv-details-facts">
            {f.directors.length > 0 && <><dt>Directed by</dt><dd>{f.directors.join(', ')}</dd></>}
            {f.cast.length > 0 && <><dt>Starring</dt><dd>{f.cast.join(', ')}</dd></>}
            <dt>Why it’s free</dt>
            <dd>{f.basis === 'pd' ? 'Recorded as public domain in the United States.' : `Released ${f.year ?? 'long ago'}, so its US copyright has expired.`}</dd>
          </dl>
          <div className="mv-details-links">
            {f.wiki && <Button size="sm" variant="ghost" icon="book-open" onClick={() => invoke('tabs:navigate', { input: f.wiki!, newTab: true }).then(() => useApp.getState().setSurface('browser'))}>Wikipedia</Button>}
            <Button size="sm" variant="ghost" icon="external-link" onClick={() => invoke('tabs:navigate', { input: `https://archive.org/details/${f.sources[0]}`, newTab: true }).then(() => useApp.getState().setSurface('browser'))}>Internet Archive</Button>
            {p && <Button size="sm" variant="ghost" icon="trash-2" onClick={() => invoke('movies:forget', { movieId: f.id })}>Remove from watch history</Button>}
          </div>
        </div>
      </div>
    </div>
  );
}

function Player({ film, resume, onClose }: { film: Movie; resume?: MovieProgress; onClose: () => void }) {
  useLayer(true);
  const video = useRef<HTMLVideoElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const trackEl = useRef<HTMLTrackElement>(null);
  const [pb, setPb] = useState<MoviePlayback | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [part, setPart] = useState(resume?.part ?? 0);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [paused, setPaused] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [volume, setVolume] = useState(() => usePlayer.getState().volume ?? 1);
  const [muted, setMuted] = useState(false);
  const [subs, setSubs] = useState<{ label: string; src: string } | null>(null);
  const [subMenu, setSubMenu] = useState(false);
  const [idle, setIdle] = useState(false);
  const [full, setFull] = useState(false);
  const [ended, setEnded] = useState(false);
  const startAt = useRef<number | null>(resume && !resume.finished ? resume.position : null);
  const lastSave = useRef(0);
  const ready = useRef(false);

  useEffect(() => {
    if (usePlayer.getState().playing) usePlayer.getState().toggle();
    invoke('movies:playback', { movieId: film.id }).then(setPb).catch((e) => setError(String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')));
  }, [film.id]);

  const parts = pb?.parts ?? [];
  const before = parts.slice(0, part).reduce((s, p) => s + p.seconds, 0);
  const partLen = dur || parts[part]?.seconds || 0;
  const total = parts.length > 1 ? parts.reduce((s, p, i) => s + (i === part ? partLen : p.seconds), 0) : partLen;
  const elapsed = before + t;

  const save = useCallback(
    (force = false) => {
      const v = video.current;
      // Nothing is saved until the video is loaded and sitting where it should be.
      if (!v || !pb || !total || !ready.current || !Number.isFinite(total) || !Number.isFinite(v.currentTime)) return;
      if (!force && Date.now() - lastSave.current < 10_000) return;
      lastSave.current = Date.now();
      invoke('movies:setProgress', { movieId: film.id, part, position: Math.min(v.currentTime, 86_400), total: Math.min(total, 86_400), elapsed: Math.min(before + v.currentTime, 86_400) }).catch(() => undefined);
    },
    [pb, total, film.id, part, before],
  );

  const close = useCallback(() => {
    save(true);
    if (document.fullscreenElement) void document.exitFullscreen();
    onClose();
  }, [save, onClose]);

  const seekTo = (at: number) => {
    const target = locate(parts.map((p, i) => ({ seconds: i === part ? partLen : p.seconds })), at);
    setEnded(false);
    if (target.part === part && video.current) video.current.currentTime = target.offset;
    else {
      ready.current = false;
      startAt.current = target.offset;
      setPart(target.part);
    }
  };
  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) void v.play();
    else v.pause();
  };
  const toggleFull = () => (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen());

  useEffect(() => {
    const onFs = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    const v = video.current;
    if (v) {
      v.volume = volume;
      v.muted = muted;
    }
  }, [volume, muted, pb, part]);

  // Keyboard, in capture phase so app shortcuts don't fire underneath the player.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const v = video.current;
      const map: Record<string, () => void> = {
        ' ': toggle, k: toggle, f: () => void toggleFull(), m: () => setMuted((x) => !x),
        ArrowLeft: () => seekTo(elapsed - 10), ArrowRight: () => seekTo(elapsed + 10), j: () => seekTo(elapsed - 10), l: () => seekTo(elapsed + 10),
        ArrowUp: () => setVolume((x) => Math.min(1, x + 0.1)), ArrowDown: () => setVolume((x) => Math.max(0, x - 0.1)),
        c: () => setSubMenu((x) => !x),
        Escape: () => (document.fullscreenElement ? void document.exitFullscreen() : close()),
      };
      const fn = map[e.key];
      if (!fn || !v) return;
      e.preventDefault();
      e.stopPropagation();
      fn();
      poke();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const idleTimer = useRef<number | null>(null);
  const poke = () => {
    setIdle(false);
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setIdle(true), 2800);
  };
  useEffect(() => () => {
    if (idleTimer.current) clearTimeout(idleTimer.current);
  }, []);

  useEffect(() => () => {
    if (subs) URL.revokeObjectURL(subs.src);
  }, [subs]);

  const chooseSubs = async (name: string | null) => {
    setSubMenu(false);
    if (!name || !pb) return setSubs(null);
    try {
      const vtt = await invoke('movies:subtitle', { movieId: film.id, source: pb.source, name });
      setSubs({ label: pb.subtitles.find((s) => s.name === name)?.label ?? 'Subtitles', src: URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' })) });
    } catch {
      setError('Couldn’t load those subtitles.');
    }
  };

  // Subtitles sit above the control bar while it shows, and drop lower once it hides.
  const controlsShown = !(idle && !paused);
  useEffect(() => {
    const el = trackEl.current;
    const tr = el?.track;
    if (!el || !tr) return;
    tr.mode = subs ? 'showing' : 'disabled';
    const place = () => {
      for (const c of Array.from(tr.cues ?? [])) {
        const cue = c as VTTCue;
        cue.snapToLines = false;
        cue.lineAlign = 'end';
        cue.line = controlsShown ? 84 : 93;
      }
    };
    place();
    el.addEventListener('load', place);
    return () => el.removeEventListener('load', place);
  }, [subs, controlsShown]);

  const pct = total ? (elapsed / total) * 100 : 0;
  const src = parts[part]?.url;

  return (
    <div className={`mv-player ${idle && !paused ? 'is-idle' : ''}`} ref={box} onMouseMove={poke} role="dialog" aria-modal aria-label={`Playing ${film.title}`}>
      {src && (
        <video
          ref={video}
          className="mv-video"
          src={src}
          autoPlay
          playsInline
          onClick={toggle}
          onDoubleClick={() => void toggleFull()}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            setDur(Number.isFinite(d) ? d : 0);
            if (startAt.current !== null) {
              e.currentTarget.currentTime = startAt.current;
              startAt.current = null;
            }
            ready.current = true;
          }}
          onTimeUpdate={(e) => {
            setT(e.currentTarget.currentTime);
            save();
          }}
          onPlay={() => {
            setPaused(false);
            poke();
          }}
          onPause={() => {
            setPaused(true);
            save(true);
          }}
          onWaiting={() => setBuffering(true)}
          onPlaying={() => setBuffering(false)}
          onCanPlay={() => setBuffering(false)}
          onEnded={() => {
            ready.current = false;
            if (part < parts.length - 1) {
              startAt.current = 0;
              setPart(part + 1);
            } else {
              ready.current = true;
              save(true);
              setEnded(true);
            }
          }}
          onError={() => setError('The Internet Archive didn’t send this video. It may be busy; try again in a minute.')}
        >
          {subs && <track ref={trackEl} kind="subtitles" label={subs.label} src={subs.src} default />}
        </video>
      )}

      {(buffering || !pb) && !error && !ended && <div className="mv-spinner" aria-label="Loading" />}
      {error && (
        <div className="mv-player-msg">
          <Icon name="circle-alert" size={28} />
          <p>{error}</p>
          <Button onClick={close}>Close</Button>
        </div>
      )}
      {ended && (
        <div className="mv-player-msg">
          <p className="mv-end-title">{film.title}</p>
          <p>The end.</p>
          <div className="mv-end-actions">
            <Button icon="rotate-ccw" onClick={() => seekTo(0)}>Watch again</Button>
            <Button variant="primary" onClick={close}>Back to Movies</Button>
          </div>
        </div>
      )}

      <div className="mv-top">
        <IconButton icon="arrow-left" label="Back to Movies" onClick={close} />
        <div className="mv-top-title">
          <span>{film.title}</span>
          <span className="mv-top-sub tnum">{[film.year, parts.length > 1 ? `Part ${part + 1} of ${parts.length}` : null].filter(Boolean).join(' · ')}</span>
        </div>
      </div>

      <div className="mv-controls">
        <div
          className="mv-seek"
          role="slider"
          aria-label="Position"
          aria-valuemin={0}
          aria-valuemax={Math.round(total)}
          aria-valuenow={Math.round(elapsed)}
          tabIndex={0}
          onMouseDown={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            seekTo(((e.clientX - r.left) / r.width) * total);
          }}
        >
          <div className="mv-seek-fill" style={{ width: `${pct}%` }} />
          <div className="mv-seek-knob" style={{ left: `${pct}%` }} />
        </div>
        <div className="mv-bar">
          <IconButton icon={paused ? 'play' : 'pause'} label={paused ? 'Play (Space)' : 'Pause (Space)'} onClick={toggle} />
          <IconButton icon="rotate-ccw" label="Back 10 seconds" onClick={() => seekTo(elapsed - 10)} />
          <IconButton icon="rotate-cw" label="Forward 10 seconds" onClick={() => seekTo(elapsed + 10)} />
          <IconButton icon={muted || volume === 0 ? 'volume-x' : volume < 0.5 ? 'volume-1' : 'volume-2'} label={muted ? 'Unmute (M)' : 'Mute (M)'} onClick={() => setMuted(!muted)} />
          <input className="mv-volume" type="range" min={0} max={1} step={0.05} value={muted ? 0 : volume} aria-label="Volume" onChange={(e) => { setVolume(Number(e.target.value)); setMuted(false); }} />
          <span className="mv-time tnum">{clock(elapsed)} / {clock(total)}</span>
          <span className="mv-spacer" />
          {pb && pb.subtitles.length > 0 && (
            <div className="mv-sub-wrap">
              <IconButton icon="captions" label="Subtitles (C)" active={!!subs} onClick={() => setSubMenu(!subMenu)} />
              {subMenu && (
                <div className="mv-sub-menu" role="menu">
                  <button role="menuitemradio" aria-checked={!subs} onClick={() => chooseSubs(null)}>Off</button>
                  {pb.subtitles.map((s) => <button key={s.name} role="menuitemradio" aria-checked={subs?.label === s.label} onClick={() => chooseSubs(s.name)}>{s.label}</button>)}
                </div>
              )}
            </div>
          )}
          <IconButton icon={full ? 'minimize' : 'maximize'} label={full ? 'Exit full screen (F)' : 'Full screen (F)'} onClick={() => void toggleFull()} />
        </div>
      </div>
    </div>
  );
}
