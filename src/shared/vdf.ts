// Parser for Valve's KeyValues text format (VDF / ACF), used by Steam's
// libraryfolders.vdf, appmanifest_*.acf and localconfig.vdf.

export type VdfValue = string | VdfObject;
export interface VdfObject { [key: string]: VdfValue }

export function parseVdf(input: string): VdfObject {
  let i = 0;
  const n = input.length;

  const skipWs = () => {
    while (i < n) {
      const c = input[i];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '\uFEFF') i++;
      else if (c === '/' && input[i + 1] === '/') {
        while (i < n && input[i] !== '\n') i++;
      } else break;
    }
  };

  const readToken = (): string | null => {
    skipWs();
    if (i >= n) return null;
    const c = input[i];
    if (c === '{' || c === '}') {
      i++;
      return c;
    }
    if (c === '"') {
      i++;
      let out = '';
      while (i < n && input[i] !== '"') {
        if (input[i] === '\\' && i + 1 < n) {
          const e = input[i + 1];
          out += e === 'n' ? '\n' : e === 't' ? '\t' : e;
          i += 2;
        } else out += input[i++];
      }
      i++; // closing quote
      return out;
    }
    // unquoted token
    let out = '';
    while (i < n && !/[\s{}"]/.test(input[i])) out += input[i++];
    // conditional like [$WIN32] — skip
    return out;
  };

  const parseObject = (root: boolean): VdfObject => {
    const obj: VdfObject = Object.create(null);
    for (;;) {
      skipWs();
      if (i >= n) {
        if (root) return obj;
        throw new Error('Unexpected end of VDF input');
      }
      if (input[i] === '}') {
        i++;
        if (root) continue;
        return obj;
      }
      const key = readToken();
      if (key === null) return obj;
      skipWs();
      // skip conditionals
      if (input[i] === '[') {
        while (i < n && input[i] !== ']') i++;
        i++;
        skipWs();
      }
      if (input[i] === '{') {
        i++;
        obj[key] = parseObject(false);
      } else {
        const value = readToken();
        if (value === null) throw new Error(`Missing value for key "${key}"`);
        obj[key] = value;
        skipWs();
        if (input[i] === '[') {
          while (i < n && input[i] !== ']') i++;
          i++;
        }
      }
    }
  };

  return parseObject(true);
}

/** Case-insensitive key lookup (Steam is inconsistent about key casing). */
export function vget(obj: VdfValue | undefined, ...keys: string[]): VdfValue | undefined {
  let cur: VdfValue | undefined = obj;
  for (const k of keys) {
    if (!cur || typeof cur === 'string') return undefined;
    const lower = k.toLowerCase();
    const found: string | undefined = Object.keys(cur).find((x) => x.toLowerCase() === lower);
    cur = found === undefined ? undefined : cur[found];
  }
  return cur;
}

export function vstr(obj: VdfValue | undefined, ...keys: string[]): string | undefined {
  const v = vget(obj, ...keys);
  return typeof v === 'string' ? v : undefined;
}
