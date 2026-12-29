// Allow-list HTML sanitiser for reader view. Content originates from arbitrary websites,
// so everything not explicitly permitted is removed before it touches the JESTA UI DOM.

const ALLOWED_TAGS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'CODE', 'EM', 'STRONG', 'B', 'I', 'A', 'IMG', 'FIGURE', 'FIGCAPTION', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'BR', 'HR', 'SUP', 'SUB']);
const ALLOWED_ATTRS: Record<string, Set<string>> = { A: new Set(['href']), IMG: new Set(['src', 'alt']) };

export function sanitizeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const walk = (node: Element) => {
    for (const child of Array.from(node.children)) {
      if (!ALLOWED_TAGS.has(child.tagName)) {
        // unwrap unknown elements but drop dangerous ones entirely
        if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'INPUT', 'TEMPLATE', 'LINK', 'META', 'SVG', 'MATH'].includes(child.tagName)) {
          child.remove();
          continue;
        }
        walk(child);
        child.replaceWith(...Array.from(child.childNodes));
        continue;
      }
      const allowed = ALLOWED_ATTRS[child.tagName] ?? new Set<string>();
      for (const attr of Array.from(child.attributes)) {
        if (!allowed.has(attr.name)) child.removeAttribute(attr.name);
      }
      if (child.tagName === 'A') {
        const href = child.getAttribute('href') ?? '';
        if (!/^https?:\/\//i.test(href)) child.removeAttribute('href');
      }
      if (child.tagName === 'IMG') {
        const src = child.getAttribute('src') ?? '';
        if (!/^https:\/\//i.test(src)) {
          child.remove();
          continue;
        }
        child.setAttribute('loading', 'lazy');
        child.setAttribute('referrerpolicy', 'no-referrer');
      }
      walk(child);
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}
