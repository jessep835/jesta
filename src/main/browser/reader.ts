// Reader-view extraction script. Runs in an isolated world inside the page, finds the
// densest article-like content block and returns a cleaned, allow-listed HTML fragment.
// The renderer sanitises the result again before display.

export const READER_SCRIPT = String.raw`(() => {
  const ALLOWED = new Set(['P','H1','H2','H3','H4','H5','H6','UL','OL','LI','BLOCKQUOTE','PRE','CODE','EM','STRONG','B','I','A','IMG','FIGURE','FIGCAPTION','TABLE','THEAD','TBODY','TR','TD','TH','BR','HR','SUP','SUB']);
  const DROP = 'script,style,noscript,iframe,form,nav,header,footer,aside,button,input,select,textarea,svg,canvas,video,audio,[role=navigation],[role=banner],[role=complementary],[aria-hidden=true],.share,.social,.comments,.advert,.ad,.ads,.newsletter,.related';
  const score = (el) => {
    const text = el.innerText || '';
    const ps = el.querySelectorAll('p').length;
    const links = Array.from(el.querySelectorAll('a')).reduce((n, a) => n + (a.innerText || '').length, 0);
    const density = text.length ? 1 - links / text.length : 0;
    return (text.length / 100 + ps * 3) * density;
  };
  let best = document.querySelector('article') || document.querySelector('main') || document.querySelector('[role=main]');
  if (!best || (best.innerText || '').length < 400) {
    let max = 0;
    for (const el of document.querySelectorAll('article, main, section, div')) {
      const s = score(el);
      if (s > max) { max = s; best = el; }
    }
  }
  if (!best) return null;
  const clone = best.cloneNode(true);
  clone.querySelectorAll(DROP).forEach((n) => n.remove());
  const clean = (node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) continue;
      if (child.nodeType !== 1) { child.remove(); continue; }
      const tag = child.tagName;
      if (!ALLOWED.has(tag)) {
        clean(child);
        while (child.firstChild) node.insertBefore(child.firstChild, child);
        child.remove();
        continue;
      }
      const keep = {};
      if (tag === 'A') { try { const u = new URL(child.getAttribute('href') || '', location.href); if (/^https?:$/.test(u.protocol)) keep.href = u.href; } catch {} }
      if (tag === 'IMG') {
        const src = child.currentSrc || child.getAttribute('src') || child.getAttribute('data-src') || '';
        try { const u = new URL(src, location.href); if (u.protocol === 'https:') keep.src = u.href; } catch {}
        keep.alt = child.getAttribute('alt') || '';
        if (!keep.src) { child.remove(); continue; }
      }
      for (const a of Array.from(child.attributes)) child.removeAttribute(a.name);
      for (const [k, v] of Object.entries(keep)) child.setAttribute(k, v);
      clean(child);
    }
  };
  clean(clone);
  const html = clone.innerHTML.replace(/\n{3,}/g, '\n\n');
  if (html.replace(/<[^>]+>/g, '').trim().length < 200) return null;
  const meta = (n) => (document.querySelector('meta[property="' + n + '"], meta[name="' + n + '"]') || {}).content || '';
  return {
    title: meta('og:title') || document.title || '',
    byline: meta('author') || meta('article:author') || '',
    siteName: meta('og:site_name') || location.hostname.replace(/^www\./, ''),
    html,
  };
})()`;
