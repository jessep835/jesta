// Builds data/movies.json: free films JESTA can stream legally.
//
// A film is included only when all of this holds:
//  • Wikidata links it to an Internet Archive item (P724),
//  • it is legally free in the United States: Wikidata marks it public domain (P6216 = Q19652)
//    and does not also mark it copyrighted, or it was first published at least 96 years ago,
//  • one of its Internet Archive items is available and holds a video Chromium can play.
// Plot summaries and posters come from English Wikipedia (CC BY-SA, credited in the app).
//
// Run: node scripts/build-movie-catalog.mjs   (takes a few minutes; needs internet)

import { writeFileSync } from 'node:fs';
import { build } from 'esbuild';

// Share the app's own file-picking code, so the catalog only lists what the player can play.
const bundled = await build({ entryPoints: [new URL('../src/main/movies/archive.ts', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')], bundle: true, format: 'esm', write: false, platform: 'node' });
const { pickVideo } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString('base64')}`);

const UA = 'JESTA-catalog/1.0 (https://github.com/jessep835/jesta)';
const PD_CUTOFF = new Date().getUTCFullYear() - 96;
const ADULT = /porn|sexploitation|nudie|stag film|erotic film|hardcore|softcore/i;

const LINKED = `
  ?film wdt:P724 ?ia; wdt:P31 wd:Q11424; wikibase:sitelinks ?links.`;
// Old enough to be public domain by age, notable, but with no Internet Archive link on Wikidata:
// these are matched against the Archive by title and year below.
const UNLINKED = `
  ?film wdt:P31 wd:Q11424; wikibase:sitelinks ?links; wdt:P577 ?d0.
  FILTER(YEAR(?d0) <= ${PD_CUTOFF} && ?links >= 8)
  FILTER NOT EXISTS { ?film wdt:P724 ?anyIa }
  ?enwiki schema:about ?film; schema:isPartOf <https://en.wikipedia.org/>.`;

const query = (pick) => `
SELECT ?film ?title ?article ?links
  (MIN(?y) AS ?year) (SAMPLE(?dur) AS ?minutes) (SAMPLE(?poster) AS ?commonsPoster) (SAMPLE(?imdb) AS ?imdbId) (SAMPLE(?desc) AS ?description)
  (GROUP_CONCAT(DISTINCT ?ia; separator="|") AS ?ias)
  (GROUP_CONCAT(DISTINCT ?genreL; separator="|") AS ?genres)
  (GROUP_CONCAT(DISTINCT ?dirL; separator="|") AS ?directors)
  (GROUP_CONCAT(DISTINCT ?castL; separator="|") AS ?cast)
  (SAMPLE(?pdq) AS ?pd)
WHERE {
  ${pick}
  OPTIONAL { ?film wdt:P724 ?ia }
  # Left out when recorded as still copyrighted in the United States (or with no country given).
  FILTER NOT EXISTS {
    ?film p:P6216 ?cst. ?cst ps:P6216 wd:Q50423863.
    FILTER NOT EXISTS { ?cst pq:P1001 ?cj. FILTER(?cj != wd:Q30) }
  }
  OPTIONAL {
    ?film p:P6216 ?pdst. ?pdst ps:P6216 wd:Q19652.
    # Public domain where JESTA's sources are (the United States), or with no country given.
    FILTER NOT EXISTS { ?pdst pq:P1001 ?j. FILTER(?j != wd:Q30) }
    BIND(1 AS ?pdq)
  }
  OPTIONAL { ?film wdt:P577 ?date. BIND(YEAR(?date) AS ?y) }
  FILTER(BOUND(?pdq) || (BOUND(?y) && ?y <= ${PD_CUTOFF}))
  ?film rdfs:label ?title. FILTER(LANG(?title) = "en")
  OPTIONAL { ?article schema:about ?film; schema:isPartOf <https://en.wikipedia.org/>. }
  OPTIONAL { ?film wdt:P2047 ?dur }
  OPTIONAL { ?film wdt:P3383 ?poster }
  OPTIONAL { ?film wdt:P345 ?imdb }
  OPTIONAL { ?film schema:description ?desc. FILTER(LANG(?desc) = "en") }
  OPTIONAL { ?film wdt:P136 ?g. ?g rdfs:label ?genreL. FILTER(LANG(?genreL) = "en") }
  OPTIONAL { ?film wdt:P57 ?d. ?d rdfs:label ?dirL. FILTER(LANG(?dirL) = "en") }
  OPTIONAL { ?film wdt:P161 ?c. ?c rdfs:label ?castL. FILTER(LANG(?castL) = "en") }
}
GROUP BY ?film ?title ?article ?links`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, tries = 4) {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(90_000) });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) return null;
      return await res.json();
    } catch (err) {
      if (i >= tries) throw err;
      await sleep(2000 * (i + 1));
    }
  }
}

async function pool(items, n, fn) {
  let next = 0;
  let done = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i], i);
      if (++done % 100 === 0) process.stdout.write(`  ${done}/${items.length}\n`);
    }
  }));
}

/** Wikipedia openings often carry native-language titles and pronunciations in brackets. */
export function cleanPlot(text) {
  let t = text.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 2; i++) {
    const m = /^(.{0,160}?)\s\(((?:[^()]|\([^()]*\))*)\)(?=,?\s(?:is|was|are|were|also)\b)/.exec(t);
    if (!m) break;
    t = m[1] + t.slice(m[0].length);
  }
  return t.slice(0, 900);
}

const fold = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const NOT_THE_FILM = /featurette|trailer|teaser|clip|excerpt|scene|review|making of|behind the scenes|tribute|commentary|remake|reading|audiobook|podcast|interview|colori[sz]ed/i;
const NOISE = new Set(['full', 'movie', 'film', 'silent', 'hd', 'restored', 'version', 'english', 'subtitles', 'subtitled', 'with', 'music', 'score', 'complete', 'feature', 'classic', 'dvd', 'rip', 'the']);

/** True when an Archive title names this film (allowing a year, the director, and "full movie" style words). */
export function titleMatches(archiveTitle, film) {
  if (NOT_THE_FILM.test(archiveTitle)) return false;
  const want = fold(film.title).split(' ').filter((w) => w !== 'the');
  const extra = new Set([...film.directors.flatMap((d) => fold(d).split(' ')), String(film.year), String(film.year + 1), String(film.year - 1)]);
  const got = fold(archiveTitle).split(' ').filter((w) => w && w !== 'the');
  // The film's title must appear as a run of words…
  const at = got.findIndex((_, i) => want.every((w, j) => got[i + j] === w));
  if (at < 0) return false;
  // …and anything else must be harmless: a year, the director, or words like "full movie".
  const rest = [...got.slice(0, at), ...got.slice(at + want.length)];
  return rest.every((w) => extra.has(w) || NOISE.has(w) || /^(19|20)\d\d$/.test(w) && Math.abs(Number(w) - film.year) <= 1 || w === 'by');
}

async function findOnArchive(f) {
  const q = `title:(${JSON.stringify(f.title.replace(/"/g, ''))}) AND mediatype:movies AND year:[${f.year - 1} TO ${f.year + 1}]`;
  const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&fl[]=year&sort[]=downloads+desc&rows=8&output=json`;
  const res = await get(url);
  return (res?.response?.docs ?? []).filter((d) => typeof d.identifier === 'string' && /^[A-Za-z0-9._-]{1,120}$/.test(d.identifier) && titleMatches(String(d.title ?? ''), f)).map((d) => d.identifier).slice(0, 4);
}

const BUCKETS = [
  ['comedy', /comed|slapstick|screwball/i], ['horror', /horror|zombie|vampire|monster/i], ['scifi', /science fiction|sci-fi/i],
  ['noir', /noir/i], ['crime', /crime|gangster|heist|detective|mystery/i], ['thriller', /thriller|suspense/i], ['western', /western/i],
  ['romance', /romance|romantic/i], ['drama', /drama|melodrama/i], ['animation', /animat|cartoon/i], ['adventure', /adventure|swashbuckler/i],
  ['war', /war film|war drama|world war/i], ['documentary', /documentary/i], ['musical', /musical|music/i], ['fantasy', /fantasy/i],
  ['action', /action/i], ['family', /children|family/i], ['silent', /silent/i],
];

const main = async () => {
  console.log(`Querying Wikidata (public domain, or published ${PD_CUTOFF} or earlier)…`);
  const linked = await get(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query(LINKED))}`);
  const unlinked = await get(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query(UNLINKED))}`);
  const films = new Map();
  for (const b of [...linked.results.bindings, ...unlinked.results.bindings]) {
    const id = b.film.value.split('/').pop();
    const genres = (b.genres?.value ?? '').split('|').filter(Boolean);
    if (genres.some((g) => ADULT.test(g))) continue;
    const prev = films.get(id);
    const year = b.year ? Number(b.year.value) : null;
    if (prev) {
      if (year && (!prev.year || year < prev.year)) prev.year = year;
      continue;
    }
    films.set(id, {
      id,
      title: b.title.value,
      year,
      minutes: b.minutes ? Math.round(Number(b.minutes.value)) : null,
      genresRaw: genres,
      directors: (b.directors?.value ?? '').split('|').filter(Boolean).slice(0, 3),
      cast: (b.cast?.value ?? '').split('|').filter(Boolean).slice(0, 6),
      imdb: b.imdbId?.value ?? null,
      description: b.description?.value ?? '',
      article: b.article ? decodeURIComponent(b.article.value.split('/wiki/').pop()) : null,
      commonsPoster: b.commonsPoster?.value ?? null,
      links: Number(b.links?.value ?? 0),
      ia: (b.ias?.value ?? '').split('|').filter((x) => /^[A-Za-z0-9._-]{1,120}$/.test(x)),
      pd: !!b.pd,
    });
  }
  console.log(`${films.size} candidate films. Checking Internet Archive copies…`);

  const list = [...films.values()];
  const searchable = list.filter((f) => !f.ia.length && f.year && f.year <= PD_CUTOFF);
  console.log(`${searchable.length} old films have no Archive link; searching the Archive by title and year…`);
  await pool(searchable, 6, async (f) => {
    f.ia = await findOnArchive(f).catch(() => []);
  });
  console.log(`  matched ${searchable.filter((f) => f.ia.length).length}`);
  await pool(list.filter((f) => f.ia.length), 8, async (f) => {
    const found = [];
    for (const ia of f.ia.slice(0, 6)) {
      const meta = await get(`https://archive.org/metadata/${encodeURIComponent(ia)}`).catch(() => null);
      const v = pickVideo(meta, (f.minutes ?? 0) * 60);
      if (!v) continue;
      found.push({ id: ia, height: v.height, length: v.seconds });
    }
    found.sort((a, b) => b.height - a.height || b.length - a.length);
    f.sources = found.map((s) => s.id);
    f.quality = found[0]?.height ?? 0;
    if (!f.minutes && found[0]?.length) f.minutes = Math.round(found[0].length / 60);
  });
  const playable = list.filter((f) => f.sources.length);
  console.log(`${playable.length} films have a playable copy. Fetching Wikipedia summaries…`);

  const withArticle = playable.filter((f) => f.article);
  for (let i = 0; i < withArticle.length; i += 20) {
    const batch = withArticle.slice(i, i + 20);
    const url = `https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=extracts|pageimages&exintro=1&explaintext=1&exlimit=20&piprop=thumbnail&pithumbsize=500&pilimit=20&titles=${encodeURIComponent(batch.map((f) => f.article).join('|'))}`;
    const res = await get(url);
    const norm = new Map();
    for (const n of [...(res?.query?.normalized ?? []), ...(res?.query?.redirects ?? [])]) norm.set(n.to, n.from);
    for (const p of res?.query?.pages ?? []) {
      let t = p.title;
      while (norm.has(t)) t = norm.get(t);
      const f = batch.find((x) => x.article.replace(/_/g, ' ') === t || x.article === t);
      if (!f) continue;
      f.plot = cleanPlot(p.extract ?? '');
      f.poster = p.thumbnail?.source ?? null;
      f.wiki = `https://en.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}`;
    }
    await sleep(150);
  }

  const out = playable.map((f) => {
    const genres = BUCKETS.filter(([, re]) => f.genresRaw.some((g) => re.test(g))).map(([k]) => k);
    if (f.minutes && f.minutes < 45 && !genres.includes('short')) genres.push('short');
    if (f.year && f.year < 1927 && !genres.includes('silent')) genres.push('silent');
    const poster = f.poster ?? (f.commonsPoster ? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(decodeURIComponent(f.commonsPoster.split('/').pop()))}?width=500` : null);
    return {
      id: f.id, title: f.title, year: f.year, minutes: f.minutes, genres, directors: f.directors, cast: f.cast,
      blurb: f.description, plot: f.plot ?? '', poster, wiki: f.wiki ?? null, imdb: f.imdb, popularity: f.links,
      sources: f.sources.slice(0, 3), quality: f.quality, basis: f.pd ? 'pd' : 'age',
    };
  }).sort((a, b) => b.popularity - a.popularity);
  writeFileSync(new URL('../data/movies.json', import.meta.url), JSON.stringify({ generated: new Date().toISOString(), cutoffYear: PD_CUTOFF, films: out }));
  console.log(`Wrote data/movies.json: ${out.length} films (${out.filter((f) => f.poster).length} with posters, ${out.filter((f) => f.plot).length} with summaries).`);
};

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('build-movie-catalog.mjs')) await main();
