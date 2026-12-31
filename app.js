import { openEngine, toUtf8 } from './engine.js';
import { BOM, csvLine, saveCsv } from './csv.js';
import { startZoom } from './zoom.js';
import { esc, nice, num, bars, matrix, plot } from './charts.js';
import { startChat } from './chat.js';
import { CALCS, calcsFor, calcTitle, adds, UNIT } from './calc.js';

const $ = id => document.getElementById(id);
const AGGS = { sum: 'Total', avg: 'Average', min: 'Lowest', max: 'Highest', count: 'Count', distinct: 'Count', median: 'Median', stdev: 'Spread of', calc: 'As the formula says' };
const TIME = ['year', 'quarter', 'month', 'week', 'day'];
const ORDERED = [...TIME, 'monthname', 'weekday', 'band', 'number'];
const S = { eng: null, M: null, tiles: [], filters: new Map(), kpis: [], past: [], tab: 'dash', page: 0, file: '', files: [], rules: new Map(), formulas: [], sig: '' };
let serial = 0;

// ── Reading files ──────────────────────────────────────────────────────────────────────────────

async function read(files) {
  $('err').hidden = true;
  $('dropmsg').textContent = 'Reading ' + (files.length > 1 ? files.length + ' files' : files[0].name) + '…';
  await new Promise(r => setTimeout(r, 30));
  try {
    const list = [], t = performance.now();
    for (const f of files) {
      if (/\.xls$/i.test(f.name)) throw new Error('This is the older .xls format. Save it as .xlsx in Excel and drop it again.');
      const bytes = f.raw ?? new Uint8Array(await f.arrayBuffer());
      if (!bytes.length) throw new Error(f.name + ' is empty.');
      list.push({ name: f.name.replace(/\.\w+$/, ''), bytes: toUtf8(bytes) });
    }
    let eng = await load(list, new Map());
    const sig = signature(eng.model), saved = recall(sig);
    if (saved?.rules?.length) { eng.close(); eng = await load(list, new Map(saved.rules)); }
    S.ms = performance.now() - t;
    S.eng?.close();
    S.eng = eng; S.files = list; S.sig = sig; S.rules = new Map(saved?.rules ?? []);
    S.file = files.length > 1 ? files.length + ' files' : files[0].title ?? files[0].name.replace(/\.\w+$/, '');
    adopt(saved);
    $('landing').hidden = true; $('app').hidden = false;
    scrollTo(0, 0);
    show('dash');
  } catch (e) {
    // A trap leaves the engine unusable, so the next file gets a new one.
    $('err').textContent = e instanceof WebAssembly.RuntimeError ? 'FeatherBI could not read this file. Try saving it again as .xlsx or .csv.' : e.message;
    $('err').hidden = false;
  }
  $('dropmsg').textContent = 'or drop an Excel workbook or CSV files here';
  $('file').value = '';
}

async function load(list, rules) {
  const eng = await openEngine();
  for (const f of list) eng.add(f.name, f.bytes);
  for (const [k, on] of rules) eng.rule(k, on);
  eng.build();
  return eng;
}

// ── Remembering a dashboard ────────────────────────────────────────────────────────────────────
// Only the set-up is kept, in this browser: which charts, formulas and repairs. Never the rows.
// Everything is named, not numbered, so it still fits next month's export of the same file.

const signature = M => M.tables.map(t => t.name + ':' + t.cols).sort().join('|').slice(0, 400);
const recall = sig => { try { return JSON.parse(localStorage.getItem('featherbi:' + sig)); } catch { return null; } };
const dimKey = i => S.M.tables[S.M.dims[i].table].title + '|' + S.M.dims[i].name;

function snapshot() {
  const M = S.M, d = i => i == null ? null : dimKey(i);
  return { v: 1, at: Date.now(), center: M.tables[M.fact].title, formulas: S.formulas, rules: [...S.rules],
    tiles: S.tiles.map(({ id, ...t }) => ({ ...t, m: M.measures[t.m].name, by: d(t.by), split: d(t.split) })),
    kpis: S.kpis.map(m => M.measures[m].name), filters: [...S.filters].map(([k, v]) => [d(k), [...v].map(c => M.dims[k].labels[c])]) };
}
let saving;
function save() {
  clearTimeout(saving);
  saving = setTimeout(() => {
    try {
      localStorage.setItem('featherbi:' + S.sig, JSON.stringify(snapshot()));
      const old = Object.keys(localStorage).filter(k => k.startsWith('featherbi:')).map(k => [k, JSON.parse(localStorage[k]).at]).sort((a, b) => b[1] - a[1]);
      for (const [k] of old.slice(20)) localStorage.removeItem(k);
    } catch { /* Private windows may refuse; the dashboard still works. */ }
  }, 300);
}
// Put a snapshot back on the current model, leaving out what the file no longer has.
function restore(p) {
  const at = new Map(S.M.dims.map((_, i) => [dimKey(i), i])), m = n => S.M.measures.findIndex(x => x.name === n);
  S.tiles = p.tiles.map(t => ({ ...t, id: ++serial, m: m(t.m), by: at.get(t.by) ?? -1, split: t.split == null ? null : at.get(t.split) ?? -1 })).filter(t => t.m >= 0 && t.by >= 0 && t.split !== -1);
  S.kpis = p.kpis.map(m).filter(i => i >= 0);
  S.filters = new Map();
  for (const [k, labels] of p.filters) { const i = at.get(k); if (i == null) continue; const set = new Set(labels.map(l => S.M.dims[i].labels.indexOf(l)).filter(c => c >= 0)); if (set.size) S.filters.set(i, set); }
}

async function setRule(key, on) {
  const p = snapshot(), rules = new Map([...S.rules, ...[key].flat().map(k => [k, on])]), eng = await load(S.files, rules);
  S.eng.close(); S.eng = eng; S.rules = rules;
  const c = eng.model.tables.findIndex(t => t.title === p.center);
  if (c >= 0 && c !== eng.model.fact) eng.build(c);
  eng.formulas(S.formulas);
  S.M = eng.model; S.past = []; S.page = 0;
  restore(p); render();
}

function setFormulas(list) {
  const p = snapshot(), bad = S.eng.formulas(list);
  if (Object.keys(bad).length) { S.eng.formulas(S.formulas); S.M = S.eng.model; return bad; }
  S.formulas = list; S.M = S.eng.model; S.past = [];
  restore(p);
  return null;
}

function adopt(saved) {
  S.M = S.eng.model; S.formulas = []; S.back = false;
  if (saved?.tiles) {
    try {
      const c = S.M.tables.findIndex(t => t.title === saved.center);
      if (c >= 0 && c !== S.M.fact) S.eng.build(c);
      const bad = S.eng.formulas(saved.formulas); S.formulas = saved.formulas.filter(f => !bad[f.name]);
      S.M = S.eng.model; S.past = []; S.page = 0;
      restore(saved); S.back = true;
      if (S.tiles.length) return chat.reset();
    } catch (e) { console.error(e); }
    S.back = false;
  }
  S.filters = new Map(); S.past = []; S.page = 0;
  S.tiles = plan(S.M);
  S.kpis = headline(S.M);
  chat.reset();
}

$('drop').onclick = e => e.target.closest('button,label,input') || $('file').click();
$('file').onchange = e => e.target.files.length && read([...e.target.files]);
for (const t of ['dragover', 'dragenter']) addEventListener(t, e => { e.preventDefault(); $('drop').classList.add('over'); });
for (const t of ['dragleave', 'drop']) addEventListener(t, e => { e.preventDefault(); if (t === 'drop' || !e.relatedTarget) $('drop').classList.remove('over'); });
addEventListener('drop', e => e.dataTransfer?.files.length && read([...e.dataTransfer.files]));
$('home').onclick = () => { $('app').hidden = true; $('landing').hidden = false; };

// ── First dashboard ────────────────────────────────────────────────────────────────────────────

const mainMeasure = M => Math.max(0, M.measures.findIndex(m => !m.weak));

function headline(M) {
  const good = M.measures.map((m, i) => ({ m, i })).filter(x => !x.m.weak);
  const first = mainMeasure(M), pick = [first];
  for (const f of [x => x.m.kind === 'distinct', x => x.m.agg === 'sum', x => x.m.pct, x => x.m.agg === 'avg', x => x.m.kind === 'count'])
    for (const x of good) if (pick.length < 5 && f(x) && !pick.includes(x.i)) pick.push(x.i);
  return pick;
}

function plan(M) {
  const m = mainMeasure(M), ms = M.measures[m], agg = ms.agg, dims = M.dims, tiles = [];
  const add = t => tiles.push({ id: ++serial, m, agg, by: null, split: null, type: 'bar', top: 10, w: 2, ...t });
  const size = d => d.labels.length - 1;
  const src = dims.find(d => TIME.includes(d.kind))?.source;
  const grain = k => dims.findIndex(d => d.source === src && d.kind === k && src);
  let time = -1;
  if (src) for (const k of ['month', 'quarter', 'year', 'week', 'day']) { const i = grain(k); if (i >= 0 && size(dims[i]) <= 40 && size(dims[i]) >= 4) { time = i; break; } }
  if (src && time < 0) time = [grain('day'), grain('year'), grain('month')].find(i => i >= 0) ?? -1;
  if (time >= 0) add({ by: time, type: 'line', w: 3 });
  const own = ms.name.replace(/ rate$/, '');
  const geo = /country|region|state|city|province/i;
  const score = d => {
    const n = size(d), arm = M.arms.find(a => a.table === d.table);
    if (d.detail || n < 2 || TIME.includes(d.kind) || d.kind === 'monthname' || d.name === own || d.kind === 'band' && d.name.startsWith(own)) return -1;
    let s = d.main ? 7 : d.kind === 'text' ? 3 : d.kind === 'weekday' ? .5 : d.kind === 'number' ? 1.5 : 1;
    if (/country/i.test(d.name)) s += arm.header ? 5 : /employee|supplier|staff/i.test(d.name) ? 0 : 4; else if (/region|state|category|segment|type|status|channel|department|sex|gender|class/i.test(d.name)) s += 3;
    if (n <= 12) s += 1; else if (n > 200 && !d.main) s -= 3;
    // Tables joined directly, or through an order header, say more than ones hanging off another dimension.
    if (arm.via !== M.fact && !M.arms.find(a => a.table === arm.via).header && !/category|segment|type|class|department/i.test(d.name)) s -= 3;
    if (d.blanks) s -= 2;
    if (/quantity per|home page|title/i.test(d.name)) s -= 3;
    if (arm.table === M.fact && d.kind === 'band' && M.arms.length > 1) s -= .8;
    return s;
  };
  let place = 0;
  const best = dims.map((d, i) => ({ d, i, s: score(d) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s).filter(x => !geo.test(x.d.name) || !place++);
  const cat = best.find(x => size(x.d) <= 12), year = grain('year');
  best.slice(0, 6).forEach(x => add({ by: x.i, type: ORDERED.includes(x.d.kind) && size(x.d) <= 12 ? 'column' : 'bar' }));
  if (cat && year >= 0 && size(dims[year]) <= 12) add({ by: cat.i, split: year, type: 'matrix', w: 3, top: 20 });
  else { const b = best.filter(x => size(x.d) <= 12); if (b.length > 1) add({ by: b[0].i, split: b[1].i, type: 'matrix', w: 3, top: 20 }); }
  if (tiles.length === 0) add({ by: dims.findIndex(d => size(d) > 1), w: 3 });
  // An even grid: a lone half-width chart at the end of a run becomes full width.
  const halves = tiles.filter(t => t.w === 2); if (halves.length % 2) halves.at(-1).w = 3;
  return tiles.filter(t => t.by != null && t.by >= 0);
}

// ── Asking the engine ──────────────────────────────────────────────────────────────────────────

export const measureName = (M, m, agg) => { const x = M.measures[m]; return x.kind !== 'num' || agg === 'sum' && x.agg === 'sum' || x.pct && agg === 'avg' && / rate$/.test(x.name) ? x.name : AGGS[agg] + ' ' + x.name[0].toLowerCase() + x.name.slice(1); };
const isPct = (m, agg) => S.M.measures[m].pct && agg !== 'sum';
const additive = (m, agg) => adds(S.M, m, agg);

const GRAIN = ['year', 'quarter', 'month', 'day'];

export function ask(t, filters = S.filters, cross = true) {
  const M = S.M, by = M.dims[t.by], split = t.split == null ? null : M.dims[t.split], calc = CALCS[calcsFor(M, t).includes(t.calc) ? t.calc : ''], timed = TIME.includes(by.kind);
  const own = cross && t.by != null ? [t.by] : [];
  // A change needs the period before, even when a date filter hides it: look past that filter, then hide again.
  const past = calc.back ? [...filters.keys()].filter(i => M.dims[i].source === by.source && GRAIN.includes(by.kind) && GRAIN.includes(M.dims[i].kind) && GRAIN.indexOf(M.dims[i].kind) <= GRAIN.indexOf(by.kind)) : [];
  let { out, used } = S.eng.query({ m: t.m, agg: t.agg, by: t.by, split: t.split, filters, skip: [...own, ...past] });
  const w = split ? split.labels.length : 1, chosen = cross ? filters.get(t.by) : null, last = by.labels.length - 1;
  const inOrder = ORDERED.includes(by.kind), sums = additive(t.m, t.agg);
  let raw = out;
  if (calc.kind) {
    const has = i => { for (let j = 0; j < w; j++) if (out[i * w + j] === out[i * w + j]) return true; return false; };
    let ids = [...by.labels.keys()].filter(i => !inOrder || i < last);
    if (timed) { const a = ids.findIndex(has), b = ids.findLastIndex(has); ids = a < 0 ? [] : ids.slice(a, b + 1); } else ids = ids.filter(has);
    const n = ids.length, across = split && inOrder && calc.across, grid = new Float64Array(n * w);
    ids.forEach((c, i) => { for (let j = 0; j < w; j++) grid[across ? j * n + i : i * w + j] = out[c * w + j]; });
    const starts = Array.from({ length: across ? w : n }, (_, i) => calc.yearly ? +by.labels[ids[i]].slice(0, 4) : 0);
    const k = t.calc === 'yoy' ? { month: 12, quarter: 4 }[by.kind] : t.calc === 'avg' ? t.k || 3 : 1;
    const done = n ? S.eng.window(grid, across ? n : w, starts, calc.kind, k, !inOrder, sums && timed && !across) : grid;
    out = new Float64Array(raw.length).fill(NaN);
    ids.forEach((c, i) => { for (let j = 0; j < w; j++) out[c * w + j] = done[across ? j * n + i : i * w + j]; });
    if (past.length) {
      const shown = S.eng.query({ m: t.m, agg: t.agg, by: t.by, filters, skip: own }).out;
      for (let i = 0; i <= last; i++) if (shown[i] !== shown[i]) out.fill(NaN, i * w, i * w + w);
    }
  }
  let cols = [];
  if (split) for (let j = 0; j < w; j++) { let tot = 0, any = false; for (let i = 0; i < by.labels.length; i++) { const v = out[i * w + j], r = raw[i * w + j]; if (v === v) any = true; if (r === r) tot += Math.abs(r); } if (any) cols.push({ j, tot, label: nice(split.labels[j], split.kind) }); }
  const seriesAll = cols.length, cap = t.type === 'matrix' ? 24 : t.type === 'bar' ? 1 : 6;
  if (split && !ORDERED.includes(split.kind) || cols.length > cap) { cols.sort((a, b) => b.tot - a.tot); cols = cols.slice(0, cap); if (ORDERED.includes(split.kind)) cols.sort((a, b) => a.j - b.j); }
  if (!split) cols = [{ j: 0, label: '' }];
  let rows = by.labels.map((l, i) => ({ c: i, label: nice(l, by.kind), vs: cols.map(c => out[i * w + c.j]), size: cols.reduce((a, c) => a + (raw[i * w + c.j] || 0), 0), on: !chosen?.size || chosen.has(i) }));
  const has = r => r.vs.some(v => v === v);
  if (timed) {
    // Keep quiet periods between the first and last one with data, so the line is not misleading.
    const a = rows.findIndex(has), b = rows.findLastIndex(has);
    rows = a < 0 ? [] : rows.slice(a, b + 1).filter(r => r.c < by.labels.length - 1 || has(r));
  } else rows = rows.filter(has);
  for (const r of rows) r.v = split ? r.vs.reduce((a, v) => a + (v || 0), 0) : r.vs[0];
  // Categories stay in order of the plain number, so ranks and running shares read from the top.
  if (!inOrder) rows.sort((a, b) => b.size - a.size);
  if (t.sort && t.type !== 'line') {
    // A chosen order: by name, by the total, or by one column. Blanks always go last.
    const { k, up } = t.sort, j = cols.findIndex(c => 's:' + c.label === k), val = r => j >= 0 ? r.vs[j] : split ? r.size : r.vs[0], way = up ? 1 : -1;
    if (k === 'name') rows.sort((a, b) => way * (inOrder ? a.c - b.c : a.label.localeCompare(b.label, undefined, { numeric: true })));
    else if (k === 'size' || j >= 0) rows.sort((a, b) => { const x = val(a), y = val(b); return x !== x ? (y !== y ? 0 : 1) : y !== y ? -1 : way * (x - y); });
  }
  const all = rows.length;
  if (!timed && t.top && rows.length > t.top) rows = rows.slice(0, t.top);
  return { rows, all, series: cols, seriesAll, used, pct: calc.pct ?? isPct(t.m, t.agg), signed: !!calc.signed, rank: calc.kind === 6, additive: calc.kind ? !!calc.stacks : sums, byName: by.name, title: tileName(t) };
}

const tileName = t => {
  const M = S.M, oneDate = new Set(M.dims.map(d => d.source).filter(Boolean)).size === 1, lower = d => oneDate && d.source ? d.name.slice(d.source.length + 1) : /^[A-Z][a-z]/.test(d.name) ? d.name[0].toLowerCase() + d.name.slice(1) : d.name;
  if (t.title) return t.title;
  return calcTitle(calcsFor(M, t).includes(t.calc) ? t.calc : '', measureName(M, t.m, t.agg), t, M) + ' by ' + lower(M.dims[t.by]) + (t.split != null ? ' and ' + lower(M.dims[t.split]) : '');
};
const one = (m, agg) => S.eng.query({ m, agg, filters: S.filters }).out[0];

// ── Drawing the page ───────────────────────────────────────────────────────────────────────────

function keep() { S.past.push({ tiles: S.tiles.map(t => ({ ...t })), kpis: [...S.kpis], filters: new Map([...S.filters].map(([k, v]) => [k, new Set(v)])) }); if (S.past.length > 50) S.past.shift(); }
$('undo').onclick = () => { const p = S.past.pop(); if (p) { Object.assign(S, p); render(); } };

export function show(tab) {
  S.tab = tab;
  for (const b of $('tabs').children) b.setAttribute('aria-selected', b.dataset.tab === tab);
  for (const id of ['dash', 'schema', 'rows', 'fix']) $(id).hidden = id !== tab;
  $('add').hidden = $('nums').hidden = $('calc').hidden = tab !== 'dash';
  $('filters').hidden = tab === 'schema' || tab === 'fix';
  render();
}
$('tabs').onclick = e => e.target.dataset.tab && show(e.target.dataset.tab);

export function render() {
  const M = S.M;
  $('name').textContent = S.file;
  const used = S.M.arms.length;
  $('sub').textContent = `${M.rows.toLocaleString('en-US')} ${M.tables.length > 1 ? M.arms[0].label.toLowerCase() : 'rows'} from ${M.tables.length > 1 ? used + ' joined tables' : 'one table'}` + '.';
  const made = M.repairs.filter(r => r.applied).length, wait = M.repairs.filter(r => !r.applied && !r.sure).length;
  $('fixn').textContent = wait || '';  $('fixn').hidden = !wait;
  if (made || wait) $('sub').textContent += ` ${[made && `${made} ${made > 1 ? 'repairs' : 'repair'} made`, wait && `${wait} ${wait > 1 ? 'need' : 'needs'} your yes`].filter(Boolean).join(', ')}.`;
  $('back').hidden = !S.back;
  save();
  $('undo').disabled = !S.past.length;
  drawFilters();
  if (S.tab === 'dash') { drawKpis(); drawTiles(); } else if (S.tab === 'schema') drawSchema(); else if (S.tab === 'fix') drawFixes(); else drawRows();
}

function drawFilters() {
  $('filters').innerHTML = [...S.filters].filter(([, v]) => v.size).map(([d, v]) => {
    const D = S.M.dims[d], names = [...v].slice(0, 3).map(c => nice(D.labels[c], D.kind)).join(', ');
    return `<span class="chip"><span>${esc(D.name)}: ${esc(names)}${v.size > 3 ? ' and ' + (v.size - 3) + ' more' : ''}</span><button data-un="${d}" aria-label="Remove filter ${esc(D.name)}">✕</button></span>`;
  }).join('') + '<button class="addf" data-add>Add filter</button>' + (S.filters.size > 1 ? '<button class="link" data-clear>Clear all</button>' : '');
}
$('filters').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if ('add' in b.dataset) return filterDialog();
  keep();
  if ('clear' in b.dataset) S.filters.clear(); else S.filters.delete(+b.dataset.un);
  S.page = 0; render();
};

function drawKpis() {
  const lead = S.tiles[0]?.m;
  $('kpis').innerHTML = S.kpis.map(m => {
    const x = S.M.measures[m], v = one(m, x.agg);
    return `<button class="kpi" data-m="${m}" aria-pressed="${S.tiles.length > 0 && S.tiles.every(t => t.m === m)}" data-tip="${esc(num(v, x.pct))}|Show every chart by this number${x.how ? '|= ' + esc(x.how) : ''}"><b>${esc(num(v, x.pct, true))}</b><span>${esc(measureName(S.M, m, x.agg))}</span></button>`;
  }).join('');
}
$('kpis').onclick = e => {
  const b = e.target.closest('.kpi'); if (!b) return;
  keep(); const m = +b.dataset.m;
  for (const t of S.tiles) { t.m = m; t.agg = S.M.measures[m].agg; delete t.title; }
  render();
};

const seen = new ResizeObserver(list => { for (const x of list) { const t = S.tiles.find(t => 't' + t.id === x.target.dataset.t); const w = Math.round(x.contentRect.width); if (t && +x.target.dataset.w !== w && w) { x.target.dataset.w = w; paint(t, x.target); } } });

function paint(t, el) {
  try {
    const d = ask(t);
    // Values with no date are not a month: they go in words under the line, not at its end.
    let lone = '';
    if (t.type === 'line' && TIME.includes(S.M.dims[t.by].kind) && d.rows.length > 1 && d.rows.at(-1).c === S.M.dims[t.by].labels.length - 1) {
      const v = d.rows.pop().vs[0];
      lone = d.series.length > 1 || v !== v || t.calc || !d.additive ? 'Rows with no date are left out of the line' : `${num(v, d.pct, true)} has no date and is left out of the line`;
      d.all--;
    }
    (t.type === 'matrix' && t.split != null ? matrix : t.type === 'bar' || t.type === 'matrix' ? bars : plot)(el, d, t.type);
    const M = S.M, foot = [], by = M.dims[t.by];
    const why = CALCS[calcsFor(M, t).includes(t.calc) ? t.calc : ''].note?.(t, by, M); if (why) foot.push(`<span>${esc(why)}</span>`);
    if (lone) foot.push(`<span>${esc(lone)}</span>`);
    if (d.all > d.rows.length) foot.push(`<span>${t.sort?.k === 'name' ? 'First' : t.sort?.up ? 'Lowest' : 'Top'} ${d.rows.length} of ${d.all}. <button class="link" data-all="${t.id}">Show all</button></span>`);
    if (d.seriesAll > d.series.length) foot.push(`<span>Largest ${d.series.length} of ${d.seriesAll} ${esc(M.dims[t.split].name.toLowerCase())} values</span>`);
    if (['month', 'quarter', 'year'].includes(by.kind) && d.rows.length) { const p = partial(by, d.rows.at(-1).c); if (p) foot.push(`<span>${esc(p)}</span>`); }
    if (M.measures[t.m].how && t === S.tiles.find(x => x.m === t.m)) foot.push(`<span>${esc(M.measures[t.m].name)} = ${esc(M.measures[t.m].how)}</span>`);
    const m = M.measures[t.m], arm = M.arms.find(a => a.table === m.table);
    if (m.kind === 'num' && arm.table !== M.fact && !isSame(arm, by)) foot.push(`<span>${esc(m.name)} is recorded once per ${esc(arm.label.toLowerCase())}, so it is split evenly across its rows</span>`);
    el.nextElementSibling.innerHTML = foot.join('');
  } catch (e) { el.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
}
const isSame = (arm, d) => d.table === arm.table;

// Says when the last period is cut short, so a drop at the end is not read as a fall.
function partial(by, code) {
  const day = S.M.dims.find(d => d.source === by.source && d.kind === 'day'); if (!day) return '';
  const last = day.labels.at(-2), l = by.labels[code]; if (code !== by.labels.length - 2) return '';
  const [y, m, d] = last.split('-').map(Number), endM = by.kind === 'month' ? m : by.kind === 'quarter' ? Math.ceil(m / 3) * 3 : 12;
  if (m === endM && d >= new Date(y, m, 0).getDate() - 2) return '';
  return `${nice(l, by.kind)} only runs to ${nice(last, 'day')}`;
}

function drawTiles() {
  seen.disconnect();
  $('tiles').innerHTML = S.tiles.map(t => `<article class="tile w${t.w}"><header><h3>${esc(tileName(t))}</h3><button class="icon" data-edit="${t.id}" aria-label="Edit chart" title="Edit"><svg width="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m4 13-1 4 4-1 9-9-3-3-9 9Z"/></svg></button><div class="menu"><button class="icon" data-menu="${t.id}" aria-label="More" title="More">⋯</button></div></header><div class="body" data-t="t${t.id}"></div><footer></footer></article>`).join('') || '<p class="empty">No charts yet. Use Add chart to make one.</p>';
  for (const el of $('tiles').querySelectorAll('.body')) { const t = S.tiles.find(t => 't' + t.id === el.dataset.t); el.dataset.w = Math.round(el.clientWidth); paint(t, el); seen.observe(el); }
}

export function toggle(d, c, more) {
  keep();
  const now = S.filters.get(d) ?? new Set();
  if (more) { now.has(c) ? now.delete(c) : now.add(c); if (now.size) S.filters.set(d, now); else S.filters.delete(d); }
  else if (now.size === 1 && now.has(c)) S.filters.delete(d);
  else S.filters.set(d, new Set([c]));
  S.page = 0; render();
}
$('tiles').onclick = e => {
  const hit = e.target.closest('[data-c]'), b = e.target.closest('button');
  if (hit) { const t = S.tiles.find(t => 't' + t.id === hit.closest('.body').dataset.t); hideTip(); return toggle(t.by, +hit.dataset.c, e.ctrlKey || e.metaKey || e.shiftKey); }
  if (!b) return;
  const id = +(b.dataset.edit ?? b.dataset.menu ?? b.dataset.all ?? b.parentElement.dataset.id), i = S.tiles.findIndex(t => t.id === id), t = S.tiles[i];
  if (b.dataset.edit) return editDialog(t);
  if (b.dataset.all) { keep(); t.top = 0; return render(); }
  if (b.dataset.menu) {
    const open = b.nextElementSibling; closeMenus(); if (open) return;
    const d = document.createElement('div'); d.dataset.id = id;
    d.innerHTML = '<button data-do="zoom"><svg width="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="8.5" cy="8.5" r="6"/><path d="m13 13 5 5M8.5 6v5M6 8.5h5"/></svg>Zoom in</button><button data-do="wide">' + (t.w === 3 ? 'Make half width' : 'Make full width') + '</button><button data-do="up">Move earlier</button><button data-do="down">Move later</button><button data-do="copy">Duplicate</button><button data-do="data">Copy data</button><button data-do="csv">Export to CSV</button><button data-do="del">Remove</button>';
    return b.after(d);
  }
  const act = b.dataset.do; if (!act) return;
  if (act === 'zoom') { closeMenus(); return zoom(t); }
  if (act === 'csv') return exportChart(t, b);
  if (act === 'data') { const d = ask(t); const txt = [[d.byName, ...(t.split != null ? d.series.map(s => s.label) : [tileName({ ...t, title: '' })])], ...d.rows.map(r => [r.label, ...r.vs.map(v => v === v ? v : '')])].map(r => r.join('\t')).join('\n'); navigator.clipboard.writeText(txt).then(() => { b.textContent = 'Copied. Paste into Excel'; }, () => { b.textContent = 'Copy was blocked'; }); return; }
  keep();
  if (act === 'wide') t.w = t.w === 3 ? 2 : 3;
  if (act === 'del') S.tiles.splice(i, 1);
  if (act === 'copy') S.tiles.splice(i + 1, 0, { ...t, id: ++serial });
  if (act === 'up' && i) S.tiles.splice(i - 1, 0, ...S.tiles.splice(i, 1));
  if (act === 'down') S.tiles.splice(i + 1, 0, ...S.tiles.splice(i, 1));
  render();
};
// Every line of a chart, not only the ones it has room for, in the order it shows them.
function exportChart(t, button, d = ask({ ...t, top: 0 })) {
  const by = S.M.dims[t.by], many = t.split != null && t.type !== 'bar';
  saveCsv(S.file + ' ' + tileName(t), [BOM, csvLine([by.name, ...(many ? d.series.map(s => s.label) : [tileName({ ...t, title: '' }).split(/,? by /)[0]])]), ...d.rows.map(r => csvLine([by.labels[r.c], ...r.vs]))], button);
}
const closeMenus = () => document.querySelectorAll('.menu>div').forEach(x => x.remove());
addEventListener('click', e => e.target.closest('.menu') || closeMenus());

// ── Star schema ────────────────────────────────────────────────────────────────────────────────

function drawSchema() {
  const M = S.M, spots = [[1, 1], [3, 1], [1, 2], [3, 2], [1, 3], [3, 3], [2, 1], [2, 3]];
  const own = i => { const srcs = new Set(); return M.arms[i].dims.filter(d => { const D = M.dims[d]; if (!D.source) return true; if (srcs.has(D.source)) return false; srcs.add(D.source); return true; }); };
  const li = d => `<li><button data-d="${d}" title="Add a chart by ${esc(M.dims[d].name)}">${esc(M.dims[d].source ? M.dims[d].source + ' (year to day)' : M.dims[d].name)}</button></li>`;
  const out = i => `<button class="out" data-csv="${i}" aria-label="Export ${esc(M.tables[i].name)} to CSV" title="Export to CSV, with the repairs">CSV</button>`;
  const facts = M.measures.map((m, i) => ({ m, i })).filter(x => x.m.table === M.fact && x.m.kind === 'num');
  const nodes = M.arms.map((a, i) => {
    const t = M.tables[a.table];
    if (!i) return `<div class="node fact" style="grid-column:2;grid-row:2" data-n="0">${out(a.table)}<h3>${esc(a.label)}<small>Fact table: ${esc(t.name)}, ${t.rows.toLocaleString('en-US')} rows</small></h3><ul>${facts.map(x => `<li><button data-m="${x.i}" title="Show every chart by this number">${esc(x.m.name)}</button></li>`).join('')}${M.arms.length === 1 ? own(0).map(li).join('') : ''}</ul></div>`;
    const p = spots[i - 1] ?? [1 + (i - 9) % 3, 4 + Math.floor((i - 9) / 3)];
    const via = a.via !== M.fact ? ', joined through ' + M.arms.find(x => x.table === a.via).label.toLowerCase() : '';
    return `<div class="node" style="grid-column:${p[0]};grid-row:${p[1]}" data-n="${i}">${out(a.table)}<h3>${esc(a.label)}<small>${esc(t.name)}, ${t.rows.toLocaleString('en-US')} rows${esc(via)}</small></h3><ul>${own(i).map(li).join('')}</ul></div>`;
  }).join('');
  const spare = M.tables.filter(t => t.role === 'unused');
  $('schema').innerHTML = `<div class="wrap"><div class="map"><svg aria-hidden="true"></svg>${nodes}</div><div class="side"><h2>What to know about this file</h2><ul>${[...M.notes, ...(spare.length ? [`Not joined to anything: ${spare.map(t => t.name).join(', ')}.`] : [])].map(n => `<li>${esc(n)}</li>`).join('') || '<li>No problems were found.</li>'}</ul>${M.links.length ? `<h2>How the tables join</h2><ul>${M.links.map(l => `<li>${esc(M.tables[l.from].name)} › ${esc(l.col)} matches ${esc(M.tables[l.to].name)} › ${esc(l.key)}: ${num(l.matched, true)} of rows</li>`).join('')}</ul>` : ''}${M.tables.length > 1 ? `<label class="lab">Table in the middle<select id="center">${M.tables.map((t, i) => `<option value="${i}"${i === M.fact ? ' selected' : ''}>${esc(t.name)} (${t.rows.toLocaleString('en-US')} rows)</option>`).join('')}</select></label>` : ''}</div></div>`;
  wires();
}
function wires() {
  const map = document.querySelector('#schema .map'); if (!map) return;
  const o = map.getBoundingClientRect(), f = map.querySelector('.fact').getBoundingClientRect(), cx = f.x + f.width / 2 - o.x, cy = f.y + f.height / 2 - o.y;
  map.querySelector('svg').innerHTML = [...map.querySelectorAll('.node:not(.fact)')].map(n => { const r = n.getBoundingClientRect(); return `<path d="M${cx} ${cy}L${r.x + r.width / 2 - o.x} ${r.y + r.height / 2 - o.y}"/>`; }).join('');
}
const mapSize = new ResizeObserver(wires); mapSize.observe($('schema'));
$('schema').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.csv) return saveCsv(S.M.tables[+b.dataset.csv].name, [S.eng.table(+b.dataset.csv)], b);
  if (b.dataset.m) { keep(); const m = +b.dataset.m; for (const t of S.tiles) { t.m = m; t.agg = S.M.measures[m].agg; } return show('dash'); }
  if (b.dataset.d) editDialog(null, +b.dataset.d);
};
$('schema').onchange = e => { if (e.target.id === 'center') { try { const old = S.formulas; S.eng.build(+e.target.value); adopt(); const bad = S.eng.formulas(old); S.formulas = old.filter(f => !bad[f.name]); S.M = S.eng.model; render(); } catch (x) { console.error(x); } } };

// ── Rows ───────────────────────────────────────────────────────────────────────────────────────

const PAGE = 100;
// A figure from a joined table repeats on every row that uses it, so its heading says what it belongs to.
const perName = m => m.table === S.M.fact ? m.name : `${m.name} (per ${S.M.arms.find(a => a.table === m.table).label.toLowerCase()})`;
function rowColumns() {
  const M = S.M, seenSrc = new Set();
  const cols = M.dims.map((d, i) => ({ d, i })).filter(({ d }) => { if (d.kind === 'band') return false; if (d.source) { if (d.kind !== 'day' && !(d.kind === 'month' && !M.dims.some(x => x.source === d.source && x.kind === 'day')) || seenSrc.has(d.source)) return false; seenSrc.add(d.source); return true; } return !d.detail || /ID$/.test(d.name) && M.arms.find(a => a.table === d.table).header || M.tables.length === 1; });
  // Order number, date and names first, because those identify a row.
  if (M.tables.length > 1) { const rank = c => /ID$/.test(c.d.name) ? 0 : c.d.source ? 1 : c.d.main ? 2 : M.arms.find(a => a.table === c.d.table).header ? 3 : 4; cols.sort((a, b) => rank(a) - rank(b)); }
  cols.length = Math.min(cols.length, 14);
  const ms = M.measures.map((m, i) => ({ m, i })).filter(x => x.m.kind === 'num' && !(x.m.weak && M.tables.length > 1) && !cols.some(c => c.d.name === x.m.name)).slice(0, 8);
  return { cols, ms, ids: [...cols.map(c => c.i), ...ms.map(x => 1e6 + x.i)] };
}
function drawRows() {
  const M = S.M, { cols, ms, ids } = rowColumns(), k = ids.length;
  const { out, used } = S.eng.rows(S.filters, ids, S.page * PAGE, PAGE), n = Math.min(PAGE, used - S.page * PAGE);
  let body = '';
  for (let r = 0; r < n; r++) body += '<tr>' + ids.map((id, c) => { const v = out[r * k + c]; return id < 1e6 ? `<td>${esc(nice(M.dims[id].labels[v], M.dims[id].kind))}</td>` : `<td class="n">${esc(num(v, false))}</td>`; }).join('') + '</tr>';
  $('rows').innerHTML = `<div class="rhead"><p>${used.toLocaleString('en-US')} ${S.filters.size ? 'rows match the filters' : 'rows'}</p><button class="btn ghost" data-csv>Export to CSV</button></div><div class="scroll" style="max-height:none"><table><thead><tr>${cols.map(c => `<th>${esc(c.d.source || c.d.name)}</th>`).join('')}${ms.map(x => `<th class="n">${esc(perName(x.m))}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div><div class="acts" style="justify-content:start;align-items:center"><button class="btn ghost" data-p="-1"${S.page ? '' : ' disabled'}>Previous</button><span>${used ? (S.page * PAGE + 1).toLocaleString('en-US') + ' to ' + (S.page * PAGE + n).toLocaleString('en-US') : '0'} of ${used.toLocaleString('en-US')} rows</span><button class="btn ghost" data-p="1"${(S.page + 1) * PAGE < used ? '' : ' disabled'}>Next</button></div>`;
}
// All matching rows go out, in blocks so that a large file does not need them all at once.
function exportRows(button) {
  const M = S.M, { cols, ms, ids } = rowColumns(), k = ids.length, BLOCK = 100000, parts = [BOM, csvLine([...cols.map(c => c.d.source || c.d.name), ...ms.map(x => perName(x.m))])];
  for (let at = 0, used = 1; at < used; at += BLOCK) {
    const x = S.eng.rows(S.filters, ids, at, BLOCK); used = x.used; let text = '';
    for (let r = 0; r < Math.min(BLOCK, used - at); r++) text += csvLine(ids.map((id, c) => { const v = x.out[r * k + c]; if (id >= 1e6) return v; const L = M.dims[id].labels; return v === L.length - 1 ? '' : L[v]; }));
    parts.push(text);
  }
  saveCsv(S.file + ' rows', parts, button);
}
$('rows').onclick = e => { if ('csv' in e.target.dataset) return exportRows(e.target); const p = e.target.dataset.p; if (p) { S.page += +p; render(); } };

// ── Dialogs ────────────────────────────────────────────────────────────────────────────────────

const dlg = $('dlg');
dlg.onclick = e => { if (e.target === dlg) dlg.close(); };
const dimOptions = (sel, blank) => (blank ? `<option value="">${blank}</option>` : '') + S.M.arms.map(a => a.dims.length ? `<optgroup label="${esc(a.label)}">${a.dims.map(i => `<option value="${i}"${i === sel ? ' selected' : ''}>${esc(S.M.dims[i].name)}</option>`).join('')}</optgroup>` : '').join('');

function editDialog(t, by) {
  const M = S.M, isNew = !t, first = mainMeasure(M);
  const d0 = by ?? M.dims.findIndex(d => !d.detail && d.labels.length > 2);
  const v = t ? { ...t } : { id: ++serial, m: S.tiles[0]?.m ?? first, agg: S.tiles[0]?.agg ?? M.measures[first].agg, by: d0, split: null, type: TIME.includes(M.dims[d0].kind) ? 'line' : 'bar', top: 10, w: 2 };
  const draw = () => {
    const ms = M.measures[v.m], aggs = ms.kind === 'num' ? ['sum', 'avg', 'median', 'min', 'max', 'stdev'] : [ms.agg];
    if (!aggs.includes(v.agg)) v.agg = ms.agg;
    const calcs = calcsFor(M, v); if (!calcs.includes(v.calc ?? '')) v.calc = '';
    dlg.innerHTML = `<form method="dialog"><h2>${isNew ? 'Add a chart' : 'Edit chart'}</h2><div class="form">
<label>Show<select id="e-m">${M.measures.map((m, i) => `<option value="${i}"${i === v.m ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>
<label>As<select id="e-agg">${aggs.map(a => `<option value="${a}"${a === v.agg ? ' selected' : ''}>${a === 'stdev' ? 'Spread (standard deviation)' : AGGS[a]}</option>`).join('')}</select></label>
<label>Broken down by<select id="e-by">${dimOptions(v.by)}</select></label>
<label>And by<select id="e-split">${dimOptions(v.split, 'Nothing else')}</select></label>
<label class="full">Then show it as<select id="e-calc">${calcs.map(c => `<option value="${c}"${c === (v.calc ?? '') ? ' selected' : ''}>${esc(CALCS[c].label(v, M))}</option>`).join('')}</select></label>
${v.calc === 'avg' ? `<label class="full">Averaged over<select id="e-k">${[2, 3, 4, 6, 7, 12, 28].map(n => `<option value="${n}"${n === (v.k || 3) ? ' selected' : ''}>${n} ${UNIT[M.dims[v.by].kind]}s</option>`).join('')}</select></label>` : ''}
<label>Chart<select id="e-type">${[['bar', 'Bars'], ['column', 'Columns'], ['line', 'Line'], ['matrix', 'Table with shading']].map(([k, l]) => `<option value="${k}"${k === v.type ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
<label>How many<select id="e-top">${[5, 10, 20, 50, 0].map(n => `<option value="${n}"${n === v.top ? ' selected' : ''}>${n ? 'Top ' + n : 'All'}</option>`).join('')}</select></label>
<label class="full">Title<input type="text" id="e-title" maxlength="90" value="${esc(v.title ?? '')}" placeholder="${esc(tileName({ ...v, title: '' }))}"></label></div>
<div class="acts"><button class="btn ghost" value="no" type="button" id="e-no">Cancel</button><button class="btn" id="e-ok" type="button">${isNew ? 'Add chart' : 'Save'}</button></div></form>`;
  };
  draw();
  dlg.onchange = e => {
    const k = e.target.id.slice(2), x = e.target.value;
    if (k === 'm') { v.m = +x; v.agg = M.measures[v.m].agg; } else if (k === 'by') v.by = +x; else if (k === 'split') { v.split = x === '' ? null : +x; if (v.split != null && v.type === 'bar') v.type = 'matrix'; }
    else if (k === 'calc') v.calc = x; else if (k === 'k') v.k = +x; else if (k === 'top') v.top = +x; else if (k === 'type') { v.type = x; if (x === 'bar') v.split = null; } else if (k === 'title') { v.title = x.trim() || undefined; return; } else v.agg = x;
    draw(); $(e.target.id)?.focus();
  };
  dlg.oninput = dlg.onkeydown = null;
  dlg.onclick = e => {
    if (e.target === dlg || e.target.id === 'e-no') return dlg.close();
    if (e.target.id !== 'e-ok') return;
    v.title = $('e-title').value.trim() || undefined;
    if (v.split === v.by) v.split = null;
    keep();
    if (isNew) S.tiles.push(v); else S.tiles[S.tiles.findIndex(x => x.id === v.id)] = v;
    dlg.close(); show('dash');
    if (isNew) $('tiles').lastElementChild.scrollIntoView({ block: 'center' });
  };
  dlg.showModal();
}
$('add').onclick = () => editDialog(null);

$('nums').onclick = () => {
  dlg.innerHTML = `<h2>Numbers along the top</h2><div class="list">${S.M.measures.map((m, i) => `<label><input type="checkbox" value="${i}"${S.kpis.includes(i) ? ' checked' : ''}>${esc(measureName(S.M, i, m.agg))}</label>`).join('')}</div><div class="acts"><button class="btn" id="n-ok">Done</button></div>`;
  dlg.onchange = null;
  dlg.onclick = e => { if (e.target === dlg) return dlg.close(); if (e.target.id !== 'n-ok') return; keep(); const on = [...dlg.querySelectorAll(':checked')].map(x => +x.value); S.kpis = [...S.kpis.filter(k => on.includes(k)), ...on.filter(k => !S.kpis.includes(k))]; dlg.close(); render(); };
  dlg.showModal();
};

function filterDialog() {
  let d = S.M.dims.findIndex(x => !x.detail && x.labels.length > 2), find = '';
  let picked = new Set(S.filters.get(d) ?? []);
  const list = () => {
    const D = S.M.dims[d], hits = [];
    for (let i = 0; i < D.labels.length - (D.blanks ? 0 : 1) && hits.length < 300; i++) if (nice(D.labels[i], D.kind).toLowerCase().includes(find)) hits.push(i);
    $('f-list').innerHTML = hits.map(i => `<label><input type="checkbox" value="${i}"${picked.has(i) ? ' checked' : ''}>${esc(nice(D.labels[i], D.kind))}</label>`).join('') || '<p class="empty">Nothing matches.</p>';
  };
  dlg.innerHTML = `<h2>Add a filter</h2><label class="lab">Field<select id="f-d">${dimOptions(d)}</select></label><label class="lab" style="margin-top:12px">Find a value<input type="search" id="f-q"></label><div class="list" id="f-list"></div><div class="acts"><button class="btn ghost" id="f-no">Cancel</button><button class="btn" id="f-ok">Apply</button></div>`;
  list();
  dlg.oninput = e => { if (e.target.id === 'f-q') { find = e.target.value.toLowerCase(); list(); } };
  dlg.onchange = e => { if (e.target.id === 'f-d') { d = +e.target.value; picked = new Set(S.filters.get(d) ?? []); find = $('f-q').value = ''; list(); } else if (e.target.type === 'checkbox') e.target.checked ? picked.add(+e.target.value) : picked.delete(+e.target.value); };
  dlg.onclick = e => { if (e.target === dlg || e.target.id === 'f-no') return dlg.close(); if (e.target.id === 'f-ok') { keep(); if (picked.size) S.filters.set(d, picked); else S.filters.delete(d); S.page = 0; dlg.close(); render(); } };
  dlg.showModal();
}

// ── Formulas ───────────────────────────────────────────────────────────────────────────────────

$('calc').onclick = () => formulaDialog(S.formulas.length ? null : -1);

// `at` is the formula being edited, -1 for a new one, or null for the list.
function formulaDialog(at) {
  if (at === null) {
    dlg.innerHTML = `<h2>Your formulas</h2><ul class="flist">${S.formulas.map((f, i) => `<li><div><b>${esc(f.name)}</b><code>${esc(f.text)}</code></div><button class="link" data-e="${i}">Edit</button><button class="link" data-x="${i}">Remove</button></li>`).join('')}</ul><p id="g-err" class="bad" role="alert"></p><div class="acts"><button class="btn ghost" id="g-no">Close</button><button class="btn" data-e="-1">New formula</button></div>`;
    dlg.onchange = dlg.oninput = null;
    dlg.onclick = e => {
      if (e.target === dlg || e.target.id === 'g-no') return dlg.close();
      if (e.target.dataset.e) return formulaDialog(+e.target.dataset.e);
      if (!e.target.dataset.x) return;
      const i = +e.target.dataset.x, bad = setFormulas(S.formulas.filter((_, j) => j !== i));
      if (bad) return void ($('g-err').textContent = `${S.formulas[i].name} is used by ${Object.keys(bad).join(' and ')}, so remove that first.`);
      render(); S.formulas.length ? formulaDialog(null) : dlg.close();
    };
    if (!dlg.open) dlg.showModal();
    return;
  }
  const f = S.formulas[at] ?? { name: '', text: '', pct: false }, M = S.M, m = M.measures;
  const has = n => m.some(x => x.name === n), n0 = m[mainMeasure(M)].name, count = m.find(x => x.kind === 'distinct' && !x.weak)?.name;
  const text = M.dims.find(d => d.kind === 'text' && !d.detail && d.labels.length > 2), fact = m.find(x => x.kind === 'num' && x.table === M.fact && x.agg === 'sum')?.name ?? n0;
  const eg = [count && [`${n0} per ${count.replace('Number of ', '').replace(/ies$/, 'y').replace(/s$/, '')}`, `[${n0}] / [${count}]`], has('Freight') && has('Revenue') && ['Revenue after freight', '[Revenue] - [Freight]'], text && m.find(x => x.name === fact)?.kind === 'num' && [`${fact} from ${text.labels[0]}`, `sum(if([${text.name}] = "${text.labels[0]}", [${fact}], 0))`]].filter(Boolean);
  dlg.innerHTML = `<h2>${at < 0 ? 'New formula' : 'Edit formula'}</h2><div class="form">
<label class="full">Formula<textarea id="g-text" rows="3" spellcheck="false" placeholder="${esc(eg[0]?.[1] ?? '')}">${esc(f.text)}</textarea></label>
<label>Put in a field<select id="g-add"><option value="">Choose…</option><optgroup label="Numbers">${m.map(x => x.name).filter(n => n !== f.name).map(n => `<option>${esc(n)}</option>`).join('')}</optgroup><optgroup label="Categories">${M.dims.filter(d => d.kind === 'text' || d.kind === 'number' || d.kind === 'year').map(d => `<option>${esc(d.name)}</option>`).join('')}</optgroup></select></label>
<label>Name<input type="text" id="g-name" maxlength="60" value="${esc(f.name)}"></label>
<label class="full tick"><input type="checkbox" id="g-pct"${f.pct ? ' checked' : ''}> Show as a percentage</label></div>
<p id="g-out" class="result" aria-live="polite"></p>
${at < 0 && eg.length ? `<div class="eg">${eg.map((x, i) => `<button type="button" data-g="${i}">${esc(x[0])}<code>${esc(x[1])}</code></button>`).join('')}</div>` : ''}
<details><summary>What you can write</summary><p>Fields go in square brackets. A number on its own uses its usual total or average. To work row by row first, put the sum inside: <code>sum([Price] * [Quantity])</code>.</p><p>+ − * / and brackets; sum, avg, min, max, median, stdev, percentile(x, 90%), count, distinct([Field]), if(test, yes, no), ifblank, round, abs; = &lt;&gt; &lt; &gt; and, or, not, in ("A", "B"). Dividing by zero gives a blank.</p></details>
<div class="acts"><button class="btn ghost" id="g-no" type="button">Cancel</button><button class="btn" id="g-ok" type="button">Save formula</button></div>`;
  const now = () => ({ name: $('g-name').value.trim(), text: $('g-text').value.trim(), pct: $('g-pct').checked });
  // The engine answers the formula as it is typed; the real list goes back straight after.
  const check = () => {
    const x = now(), out = $('g-out'); out.className = 'result';
    if (!x.text) { out.textContent = ''; return false; }
    const list = S.formulas.slice(0, at < 0 ? undefined : at), bad = S.eng.formulas([...list, { ...x, name: '\u2063preview' }]), why = bad['\u2063preview'];
    let v; if (!why) v = S.eng.query({ m: S.eng.model.measures.length - 1, agg: 'calc', filters: S.filters }).out[0];
    S.eng.formulas(S.formulas); S.M = S.eng.model;
    if (why) { out.className = 'result bad'; out.textContent = why; return false; }
    out.innerHTML = `Result for ${S.filters.size ? 'the filtered rows' : 'the whole file'}: <b>${esc(num(v, x.pct))}</b>`;
    return true;
  };
  dlg.oninput = check;
  dlg.onchange = e => { if (e.target.id !== 'g-add' || !e.target.value) return; const a = $('g-text'); a.setRangeText(`[${e.target.value}]`, a.selectionStart, a.selectionEnd, 'end'); e.target.value = ''; a.focus(); check(); };
  dlg.onclick = e => {
    if (e.target === dlg || e.target.id === 'g-no') return dlg.close();
    const g = e.target.closest('[data-g]');
    if (g) { [$('g-name').value, $('g-text').value] = eg[g.dataset.g]; return check(); }
    if (e.target.id !== 'g-ok') return;
    const x = now(), out = $('g-out');
    if (!check()) return x.text ? 0 : $('g-text').focus();
    if (!x.name) { out.className = 'result bad'; out.textContent = 'Give the formula a name, so that you can find it in the charts.'; return $('g-name').focus(); }
    const old = S.formulas[at], list = at < 0 ? [...S.formulas, x] : S.formulas.map((f, i) => i === at ? x : f), renamed = old && old.name !== x.name;
    if (renamed) { const uses = snapshot(); if (uses.tiles.some(t => t.m === old.name)) { out.className = 'result bad'; out.textContent = `${old.name} is used in a chart, so its name has to stay.`; return; } }
    const bad = setFormulas(list);
    if (bad) { out.className = 'result bad'; out.textContent = Object.entries(bad).map(([n, w]) => n === x.name ? w : `${n}: ${w}`)[0]; return; }
    const i = S.M.measures.findIndex(m => m.name === x.name); if (!S.kpis.includes(i)) S.kpis.push(i);
    dlg.close(); render();
  };
  if (!dlg.open) dlg.showModal();
  check();
}

// ── Repairs ────────────────────────────────────────────────────────────────────────────────────

const UNITS = { total: 'row', copies: 'row', filler: 'cell', words: 'cell', nodate: 'cell' };
// The kinds of mistake people look for, with the counts and the repairs that belong to each.
const KINDS = [
  { name: 'Missing values', of: ['blank', 'filler', 'words'], done: 'Counted as blank. Never filled in.' },
  { name: 'Typos and different spellings', of: ['agree', 'country', 'slip'], done: 'Corrected where the file proves the right spelling.', miss: 'A typo in a name that appears only once cannot be proven, so it can stay.' },
  { name: 'Mixed date formats', of: ['formats', 'swap', 'order', 'dayfirst'], done: 'All read as the same kind of date.', count: ['formats'] },
  { name: 'Invalid dates', of: ['nodate', 'baddate'], done: 'Counted as blank.' },
  { name: 'Numbers stored as text', of: ['numtext', 'number'], done: 'Turned into numbers.' },
  { name: 'Spaces before or after', of: ['space'], done: 'Taken off.' },
  { name: 'Inconsistent capitals', of: ['case', 'caps'], done: 'Merged into the commonest spelling.' },
  { name: 'Repeated records', of: ['copies'], done: 'Extra copies left out.' },
  { name: 'Minus signs and total rows', of: ['minus', 'total'], done: 'Total row left out.', quiet: true },
];
const many = (n, w) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;
// One line per column: "ord › Freight, 13 empty cells, 7 cells with only spaces".
function byPlace(list) {
  const at = new Map();
  for (const f of list) { const x = at.get(f.place) ?? { place: f.place, kind: f.kind, count: 0, parts: [] }; x.count += f.count; x.parts.push(f); at.set(f.place, x); }
  return [...at.values()].map(x => ({ ...x, detail: x.parts.length > 1 ? x.parts.map(p => `${p.count.toLocaleString('en-US')} ${p.detail}`).join(', ') : x.parts[0].detail })).sort((a, b) => b.count - a.count);
}
function drawFixes() {
  const M = S.M, open = S.kinds ??= new Set();
  const card = r => `<li class="fix"><label><input type="checkbox" role="switch" data-key="${esc(r.key)}"${r.applied ? ' checked' : ''}><span><b>${esc(r.title)}</b><small>${esc(r.place)}, ${many(r.count, UNITS[r.kind] ?? 'value')}</small></span></label><p>${esc(r.why)}</p><table><thead><tr><th>In the file</th><th>${r.applied ? 'In the dashboard' : 'If switched on'}</th></tr></thead><tbody>${r.examples.map(x => `<tr><td>${esc(x.from.replace(/^ | $/g, '␣'))}</td><td>${esc(x.to)}</td></tr>`).join('')}</tbody></table></li>`;
  $('fix').innerHTML = `<section><h2>Mistakes found in this file</h2><p>Open a line to see where they are and what was done. Everything with a switch can be turned off or on.</p><div class="kinds">${KINDS.map((k, i) => {
    const F = byPlace(M.found.filter(f => k.of.includes(f.kind))), R = M.repairs.filter(r => k.of.includes(r.kind)).sort((a, b) => a.sure - b.sure || b.count - a.count);
    const n = [...F, ...R].filter(x => !k.count || k.count.includes(x.kind)).reduce((s, x) => s + x.count, 0), ask = R.filter(r => !r.sure && !r.applied);
    if (!F.length && !R.length) return k.quiet ? '' : `<div class="kind none"><b>${k.name}</b><span class="n">0</span><span>None found</span></div>`;
    const done = R.some(r => r.applied) || F.length ? k.done : '';
    return `<details class="kind" data-kind="${i}"${open.has(i) ? ' open' : ''}><summary><b>${k.name}</b><span class="n">${(n || R.reduce((s, r) => s + r.count, 0)).toLocaleString('en-US')}</span><span>${done}${ask.length ? ` <em>${ask.length === 1 ? '1 question' : ask.length + ' questions'} for you</em>` : ''}</span></summary>
<div>${k.miss ? `<p>${k.miss}</p>` : ''}${ask.length > 1 ? `<button class="soft" data-all="${esc(JSON.stringify(ask.map(r => r.key)))}">Yes to all ${ask.length} questions</button>` : ''}${F.length ? `<div class="wherebox" tabindex="0" role="region" aria-label="${k.name} by column"><table class="where"><tbody>${F.map(f => `<tr><th scope="row">${esc(f.place)}</th><td class="n">${f.count.toLocaleString('en-US')}</td><td>${esc(f.detail)}</td></tr>`).join('')}</tbody></table></div>` : ''}${R.length ? `<ul class="fixes">${R.map(card).join('')}</ul>` : ''}</div></details>`;
  }).join('')}</div></section>`
    + (M.notes.length ? `<section><h2>Left as it is</h2><p>The right value is not in the file, so nothing was filled in.</p><ul class="notes">${M.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul></section>` : '')
    + '<p class="fine">Repairs are fixed rules, not AI. They never invent a value, and your file itself is not changed.</p>';
  for (const d of $('fix').querySelectorAll('details')) d.ontoggle = () => open[d.open ? 'add' : 'delete'](+d.dataset.kind);
}
$('fix').onclick = async e => {
  const b = e.target.closest('[data-all]'); if (!b) return;
  b.disabled = true; b.textContent = 'Working…';
  await new Promise(r => setTimeout(r, 20));
  try { await setRule(JSON.parse(b.dataset.all), true); } catch (x) { console.error(x); render(); }
};
$('fix').onchange = async e => {
  const k = e.target.dataset.key; if (!k) return;
  const on = e.target.checked; for (const x of $('fix').querySelectorAll('input')) x.disabled = true;
  await new Promise(r => setTimeout(r, 20));
  try { await setRule(k, on); } catch (x) { console.error(x); render(); }
  [...$('fix').querySelectorAll('input')].find(x => x.dataset.key === k)?.focus();
};
$('fresh').onclick = () => { S.eng.formulas([]); adopt(); show('dash'); };

// ── Tooltips ───────────────────────────────────────────────────────────────────────────────────

const tip = $('tip'), hideTip = () => { tip.hidden = true; };
addEventListener('pointermove', e => {
  const x = e.target.closest?.('[data-tip]'); if (!x || e.pointerType === 'touch') return hideTip();
  const [a, ...b] = x.dataset.tip.split('|');
  tip.replaceChildren(Object.assign(document.createElement('b'), { textContent: a }), ...b.map(t => Object.assign(document.createElement('div'), { textContent: t })));
  tip.hidden = false;
  tip.style.left = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8) + 'px';
  tip.style.top = Math.max(8, e.clientY - tip.offsetHeight - 12) + 'px';
});
addEventListener('scroll', hideTip, true);

// ── The star on the front page ─────────────────────────────────────────────────────────────────

$('star').innerHTML = (() => {
  const box = (x, y, w, h, n, main) => `<g transform="translate(${x - w / 2} ${y - h / 2})"><rect width="${w}" height="${h}" rx="14" fill="var(--${main ? 'mark' : 'bg'})"/><text x="18" y="31" font-size="17" font-weight="600" fill="var(--${main ? 'onbar' : 'ink'})">${n}</text>${(main ? [118, 90, 104] : [84, 60]).map((l, i) => `<rect x="18" y="${48 + i * 16}" width="${l}" height="6" rx="3" fill="var(--${main ? 'onbar' : 'ink'})" opacity="${main ? .55 : .16}"/>`).join('')}</g>`;
  const ends = [[85, 70, 'Customers'], [435, 70, 'Products'], [85, 330, 'Dates'], [435, 330, 'Regions']];
  return ends.map(([x, y]) => `<path d="M260 200L${x} ${y}" stroke="var(--mark)" stroke-width="3"/>`).join('') + ends.map(([x, y, n]) => box(x, y, 138, 90, n)).join('') + box(260, 200, 176, 116, 'Your sales', true);
})();

// ── Chat ───────────────────────────────────────────────────────────────────────────────────────

const zoom = startZoom({ S, ask, tileName, measureName, dimOptions, keep, render, show, hideTip, tip, TIME, exportChart });
const chat = startChat({ S, ask, measureName, nice, setFormulas, addTile: t => { keep(); S.tiles.unshift({ id: ++serial, top: 10, w: 3, split: null, ...t }); show('dash'); } });
