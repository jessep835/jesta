// A deliberately small runtime validation library for IPC payloads.
// Every request crossing the preload boundary is checked against a schema
// in the main process before any handler runs.

export class ValidationError extends Error {
  constructor(public readonly path: string, message: string) {
    super(`${path || 'value'}: ${message}`);
    this.name = 'ValidationError';
  }
}

export interface Schema<T> {
  parse(value: unknown, path?: string): T;
  readonly optional?: boolean;
}

export type Infer<S> = S extends Schema<infer T> ? T : never;

function make<T>(parse: (value: unknown, path: string) => T): Schema<T> {
  return { parse: (value, path = '') => parse(value, path) };
}

export const v = {
  string(opts: { max?: number; min?: number; pattern?: RegExp } = {}): Schema<string> {
    const max = opts.max ?? 8192;
    return make((x, p) => {
      if (typeof x !== 'string') throw new ValidationError(p, 'expected string');
      if (x.length > max) throw new ValidationError(p, `string longer than ${max}`);
      if (opts.min !== undefined && x.length < opts.min) throw new ValidationError(p, `string shorter than ${opts.min}`);
      if (opts.pattern && !opts.pattern.test(x)) throw new ValidationError(p, 'string has invalid format');
      return x;
    });
  },
  number(opts: { min?: number; max?: number; int?: boolean } = {}): Schema<number> {
    return make((x, p) => {
      if (typeof x !== 'number' || !Number.isFinite(x)) throw new ValidationError(p, 'expected finite number');
      if (opts.int && !Number.isInteger(x)) throw new ValidationError(p, 'expected integer');
      if (opts.min !== undefined && x < opts.min) throw new ValidationError(p, `must be >= ${opts.min}`);
      if (opts.max !== undefined && x > opts.max) throw new ValidationError(p, `must be <= ${opts.max}`);
      return x;
    });
  },
  boolean(): Schema<boolean> {
    return make((x, p) => {
      if (typeof x !== 'boolean') throw new ValidationError(p, 'expected boolean');
      return x;
    });
  },
  literal<const T extends string | number | boolean>(lit: T): Schema<T> {
    return make((x, p) => {
      if (x !== lit) throw new ValidationError(p, `expected ${JSON.stringify(lit)}`);
      return lit;
    });
  },
  enum<const T extends readonly string[]>(values: T): Schema<T[number]> {
    return make((x, p) => {
      if (typeof x !== 'string' || !values.includes(x)) throw new ValidationError(p, `expected one of ${values.join(', ')}`);
      return x as T[number];
    });
  },
  array<T>(item: Schema<T>, opts: { max?: number } = {}): Schema<T[]> {
    const max = opts.max ?? 10000;
    return make((x, p) => {
      if (!Array.isArray(x)) throw new ValidationError(p, 'expected array');
      if (x.length > max) throw new ValidationError(p, `array longer than ${max}`);
      return x.map((el, i) => item.parse(el, `${p}[${i}]`));
    });
  },
  object<S extends Record<string, Schema<unknown>>>(shape: S): Schema<{ [K in keyof S as S[K] extends { optional: true } ? never : K]: Infer<S[K]> } & { [K in keyof S as S[K] extends { optional: true } ? K : never]?: Infer<S[K]> }> {
    return make((x, p) => {
      if (typeof x !== 'object' || x === null || Array.isArray(x)) throw new ValidationError(p, 'expected object');
      const src = x as Record<string, unknown>;
      for (const key of Object.keys(src)) {
        if (!(key in shape)) throw new ValidationError(p ? `${p}.${key}` : key, 'unexpected property');
      }
      const out: Record<string, unknown> = {};
      for (const [key, schema] of Object.entries(shape)) {
        const value = src[key];
        if (value === undefined) {
          if (schema.optional) continue;
          throw new ValidationError(p ? `${p}.${key}` : key, 'required');
        }
        out[key] = schema.parse(value, p ? `${p}.${key}` : key);
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return out as any;
    });
  },
  record<T>(value: Schema<T>, opts: { maxKeys?: number } = {}): Schema<Record<string, T>> {
    return make((x, p) => {
      if (typeof x !== 'object' || x === null || Array.isArray(x)) throw new ValidationError(p, 'expected object');
      const entries = Object.entries(x as Record<string, unknown>);
      if (entries.length > (opts.maxKeys ?? 500)) throw new ValidationError(p, 'too many keys');
      const out: Record<string, T> = {};
      for (const [k, val] of entries) {
        if (k === '__proto__' || k === 'constructor') throw new ValidationError(p, 'forbidden key');
        out[k] = value.parse(val, `${p}.${k}`);
      }
      return out;
    });
  },
  optional<T>(inner: Schema<T>): Schema<T | undefined> & { optional: true } {
    return { optional: true, parse: (x, p = '') => (x === undefined ? undefined : inner.parse(x, p)) };
  },
  nullable<T>(inner: Schema<T>): Schema<T | null> {
    return make((x, p) => (x === null ? null : inner.parse(x, p)));
  },
  union<T extends Schema<unknown>[]>(...options: T): Schema<Infer<T[number]>> {
    return make((x, p) => {
      for (const o of options) {
        try {
          return o.parse(x, p) as Infer<T[number]>;
        } catch {
          /* try next */
        }
      }
      throw new ValidationError(p, 'no union member matched');
    });
  },
  /** Any JSON-safe value (bounded depth). Use sparingly; prefer specific schemas. */
  json(maxDepth = 6): Schema<unknown> {
    const check = (x: unknown, p: string, depth: number): unknown => {
      if (depth > maxDepth) throw new ValidationError(p, 'too deep');
      if (x === null || typeof x === 'string' || typeof x === 'boolean') return x;
      if (typeof x === 'number') {
        if (!Number.isFinite(x)) throw new ValidationError(p, 'non-finite number');
        return x;
      }
      if (Array.isArray(x)) return x.map((e, i) => check(e, `${p}[${i}]`, depth + 1));
      if (typeof x === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, val] of Object.entries(x as Record<string, unknown>)) {
          if (k === '__proto__' || k === 'constructor') throw new ValidationError(p, 'forbidden key');
          out[k] = check(val, `${p}.${k}`, depth + 1);
        }
        return out;
      }
      throw new ValidationError(p, 'not JSON-serialisable');
    };
    return make((x, p) => check(x, p, 0));
  },
  void(): Schema<void> {
    return make((x, p) => {
      if (x !== undefined && x !== null) throw new ValidationError(p, 'expected no payload');
    });
  },
};

export const id = () => v.string({ min: 1, max: 64, pattern: /^[A-Za-z0-9_-]+$/ });
export const rowId = () => v.number({ int: true, min: 1 });
