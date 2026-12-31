// Thin wrapper around engine.wasm, which is written in Blood. No calculation happens here.
const enc = new TextEncoder(), dec = new TextDecoder();
const AGG = { count: 0, sum: 1, avg: 2, distinct: 3, min: 4, max: 5, median: 6, stdev: 7, calc: 0 };
let compiled;

export async function openEngine() {
  compiled ??= fetch('engine.wasm').then(r => { if (!r.ok) throw new Error('The engine did not load (' + r.status + ').'); return r.arrayBuffer(); }).then(b => WebAssembly.compile(b));
  const x = (await WebAssembly.instantiate(await compiled, {})).exports;
  x.__wasm_call_ctors?.();
  const seed = crypto.getRandomValues(new BigUint64Array(2));
  const h = x.fb_open(BigInt.asIntN(64, seed[0]), BigInt.asIntN(64, seed[1]));

  const grab = n => { const p = x.blood_alloc(Math.max(n, 8), 16) >>> 0; if (!p) throw new Error('This file needs more memory than the browser allows.'); return p; };
  const free = (p, n) => x.blood_free(p, Math.max(n, 8));
  const put = v => { const p = grab(v.byteLength); new Uint8Array(x.memory.buffer, p, v.byteLength).set(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)); return p; };
  const text = n => { const p = grab(n); x.fb_read(h, p, n); const s = dec.decode(new Uint8Array(x.memory.buffer, p, n)); free(p, n); return s; };
  const numbers = (n, run) => {
    const p = grab(n * 8), used = run(p);
    const out = new Float64Array(x.memory.buffer.slice(p, p + n * 8));
    free(p, n * 8);
    if (used < 0) throw new Error(used === -2 ? 'That breakdown is too large.' : 'The engine refused that question.');
    return { used, out };
  };
  const eng = {
    model: null,
    add(name, bytes) {
      const nm = enc.encode(name), a = put(nm), b = put(bytes);
      const n = x.fb_add(h, a, nm.length, b, bytes.length);
      free(a, nm.length); free(b, bytes.length);
      if (n) throw new Error(n > 0 ? text(n) : 'The file could not be read.');
    },
    build(center) {
      const n = center == null ? x.fb_model(h) : x.fb_center(h, center);
      if (n <= 0) throw new Error('No table with rows was found in this file.');
      return eng.model = JSON.parse(text(n));
    },
    // Repairs to switch on or off; the names come from the model. Say so before build().
    rule(key, on) { const k = enc.encode(key), p = put(k); x.fb_rule(h, p, k.length, on ? 1 : 0); free(p, k.length); },
    // Replace every formula. Returns { name: what is wrong } for those that could not be read.
    formulas(list) {
      const bad = {}, add = (name, body, pct) => { const a = enc.encode(name), b = enc.encode(body), p = put(a), q = put(b); const n = x.fb_formula(h, p, a.length, q, b.length, pct ? 1 : 0); free(p, a.length); free(q, b.length); return n > 0 ? text(n) : n < 0 ? 'This formula could not be read.' : ''; };
      add('', '', false);
      for (const f of list) { const why = add(f.name, f.text, f.pct); if (why) bad[f.name] = why; }
      eng.model = JSON.parse(text(x.fb_describe(h)));
      return bad;
    },
    // Window functions over a grid of rows by `w` series, worked out in place by the engine.
    window(vals, w, starts, kind, k, ranked, fill) {
      const p = put(vals), g = new Uint32Array(starts), q = put(g);
      const r = x.fb_window(p, vals.length, w, q, g.length, kind, k, ranked ? 1 : 0, fill ? 1 : 0);
      const out = new Float64Array(x.memory.buffer.slice(p, p + vals.byteLength));
      free(p, vals.byteLength); free(q, g.byteLength);
      if (r < 0) throw new Error('The engine refused that calculation.');
      return out;
    },
    // One table as CSV text, with the repairs in it.
    table(i) { const n = x.fb_table(h, i); if (n < 0) throw new Error('This table could not be exported.'); const p = grab(n); x.fb_read(h, p, n); const bytes = new Uint8Array(x.memory.buffer.slice(p, p + n)); free(p, n); return bytes; },
    // filters: Map of dimension index to a Set of allowed value numbers.
    spec(filters, skip = []) {
      const s = [];
      for (const [d, vals] of filters) if (vals.size && !skip.includes(d)) s.push(d, vals.size, ...vals);
      return new Uint32Array(s);
    },
    query({ m, agg, by = null, split = null, filters = new Map(), skip = [] }) {
      const w = d => d == null ? 1 : eng.model.dims[d].labels.length, f = eng.spec(filters, skip), p = put(f);
      const r = numbers(w(by) * w(split), o => x.fb_query(h, by ?? -1, split ?? -1, m, AGG[agg], p, f.length, o, w(by) * w(split)));
      free(p, f.byteLength);
      return r;
    },
    rows(filters, cols, skip, take) {
      const f = eng.spec(filters), c = new Uint32Array(cols), p = put(f), q = put(c);
      const r = numbers(take * cols.length, o => x.fb_rows(h, p, f.length, q, c.length, skip, o, take * cols.length));
      free(p, f.byteLength); free(q, c.byteLength);
      return r;
    },
    close() { try { x.fb_close(h); } catch {} },
  };
  return eng;
}

// Old Excel exports are often Windows-1252 or UTF-16; the engine wants UTF-8.
export function toUtf8(bytes) {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return bytes;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return enc.encode(new TextDecoder('utf-16le').decode(bytes));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return enc.encode(new TextDecoder('utf-16be').decode(bytes));
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return bytes; }
  catch { return enc.encode(new TextDecoder('windows-1252').decode(bytes)); }
}
