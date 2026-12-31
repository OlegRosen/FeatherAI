// A closer look at one chart: every line in a table to sort and search, and one line at a time
// to follow, with its figures, a breakdown and the way to its rows. The engine answers it all.
import { adds } from './calc.js';
import { esc, nice, num, bars, plot, shade, show as say } from './charts.js';

export function startZoom({ S, ask, tileName, measureName, dimOptions, keep, render, show, hideTip, tip, TIME, exportChart }) {
  const box = document.getElementById('zoom'), $ = id => document.getElementById(id), MANY = 500;
  // `path` is the line in focus, then any deeper steps: [field, value] pairs.
  let t, d, find = '', path = [], by = null, sorted = false;

  function open(tile) {
    t = tile; find = ''; path = []; sorted = false;
    document.body.append(tip);
    box.innerHTML = `<header><h2 id="z-t"></h2><input type="search" id="z-q" placeholder="Find a line" aria-label="Find a line"><button class="btn ghost" id="z-o">Original order</button><button class="btn ghost" id="z-c">Copy</button><button class="btn ghost" id="z-e">Export to CSV</button><button class="icon" id="z-x" aria-label="Close" title="Close">✕</button></header><nav aria-label="Where you are"><ol class="trail"></ol></nav><div class="zb"><div class="zt" tabindex="-1"></div><div class="zs" aria-live="polite"></div></div>`;
    box.append(tip);
    box.showModal(); draw();
    box.querySelector('.zt').focus();
  }
  const shown = () => d.rows.filter(r => r.label.toLowerCase().includes(find));

  function draw() {
    // Every line, and none dimmed by a filter that this same chart set.
    d = ask({ ...t, top: 0, type: t.type === 'bar' ? 'bar' : t.split != null ? 'matrix' : t.type });
    $('z-t').textContent = tileName(t); $('z-o').hidden = !t.sort;
    table(); side();
  }

  const total = () => d.rows.reduce((a, r) => a + r.size, 0);
  function table() {
    const many = t.split != null && t.type !== 'bar', share = !many && !t.calc && d.additive && total() > 0, s = t.sort, all = total(), list = shown();
    const head = (k, label, n) => `<th scope="col"${n ? ' class="n"' : ''}${s?.k === k ? ` aria-sort="${s.up ? 'ascending' : 'descending'}"` : ''}><button data-k="${esc(k)}" title="Sort by ${esc(label)}">${esc(label)}${s?.k === k ? s.up ? ' ↑' : ' ↓' : ''}</button></th>`;
    const cell = many ? shade(d) : () => '', sel = path[0]?.[1];
    const zt = box.querySelector('.zt'), top = zt.scrollTop;
    zt.innerHTML = `<table><thead><tr>${head('name', d.byName)}${many ? d.series.map(x => head('s:' + x.label, x.label, true)).join('') : head('size', measureName(S.M, t.m, t.agg) === tileName({ ...t, title: '' }).split(' by ')[0] ? measureName(S.M, t.m, t.agg) : 'Shown value', true)}${many && d.additive ? head('size', 'All', true) : ''}${share ? '<th class="n"><button data-k="size" title="Sort by share">Share</button></th>' : ''}</tr></thead><tbody>${list.slice(0, MANY).map(r => `<tr data-c="${r.c}"${r.c === sel ? ' class="sel" aria-current="true"' : ''}><th scope="row"><button>${esc(r.label)}</button></th>${r.vs.map(v => `<td class="n" ${cell(v)}>${v === v ? esc(say(v, d)) : ''}</td>`).join('')}${many && d.additive ? `<td class="n">${esc(d.pct ? num(r.v, true) : num(r.size))}</td>` : ''}${share ? `<td class="n">${esc(num(r.size / all, true))}</td>` : ''}</tr>`).join('')}</tbody></table>${list.length ? list.length > MANY ? `<p>The first ${MANY} of ${list.length.toLocaleString('en-US')} lines. Search to reach the rest.</p>` : '' : '<p>No line matches.</p>'}`;
    zt.scrollTop = top;
  }

  // What to break a line down by first: a finer date, or the first main field not used yet.
  function nextField(used) {
    const D = S.M.dims, last = D[used.at(-1)];
    if (TIME.includes(last.kind)) for (const k of TIME.slice(TIME.indexOf(last.kind) + 1).filter(k => k !== 'week')) { const i = D.findIndex(x => x.source === last.source && x.kind === k); if (i >= 0) return i; }
    const free = D.map((x, i) => ({ x, i })).filter(({ x, i }) => !used.includes(i) && !x.detail && !x.source && x.labels.length > 2);
    return (free.find(f => f.x.main) ?? free.find(f => f.x.kind === 'text') ?? free[0] ?? { i: null }).i;
  }
  // The dashboard's filters, less one this chart set on its own field, plus the first `n` steps.
  const filters = (n = path.length) => { const f = new Map(S.filters); f.delete(t.by); for (const [k, c] of path.slice(0, n)) f.set(k, new Set([c])); return f; };
  const name = ([k, c]) => nice(S.M.dims[k].labels[c], S.M.dims[k].kind);

  // The way here, as a row of steps. Each shows its field, its value and how much of the step
  // before it is left; clicking one goes back to it. The last place offers the next step.
  function trail() {
    const M = S.M, pct = M.measures[t.m].pct && t.agg !== 'sum', sums = adds(M, t.m, t.agg);
    const at = n => S.eng.query({ m: t.m, agg: t.agg, filters: filters(n) }).out[0], vals = [at(0), ...path.map((_, i) => at(i + 1))];
    const step = (n, field, value) => {
      const here = n === path.length, part = sums && n && vals[n - 1] > 0 && vals[n] >= 0 ? vals[n] / vals[n - 1] : null;
      return `<li${here ? ' aria-current="step"' : ''}><button data-up="${n}"${here ? ' disabled' : ` title="Back to ${esc(value)}"`}><small>${esc(field)}</small><b>${esc(value)}</b><span>${esc(num(vals[n], pct))}${part == null ? '' : `<em>${esc(num(part, true))} of ${esc(n > 1 ? name(path[n - 2]) : 'all')}</em>`}</span>${part == null ? '' : `<i><u style="width:${(part * 100).toFixed(1)}%"></u></i>`}</button></li>`;
    };
    box.querySelector('.trail').innerHTML = step(0, M.dims[t.by].name, 'All ' + d.rows.length) + path.map((p, i) => step(i + 1, M.dims[p[0]].name, name(p))).join('')
      + (path.length ? by == null ? '' : `<li class="next"><label><small>Then break it down by</small><select id="z-by">${dimOptions(by)}</select></label></li>` : '<li class="next"><p>Pick a line to look closer</p></li>');
    const ol = box.querySelector('.trail'); ol.scrollLeft = ol.scrollWidth;
  }

  function side() {
    trail();
    const zs = box.querySelector('.zs'), wrap = box.querySelector('.zb'), grid = t.split != null && t.type !== 'bar';
    wrap.classList.toggle('focus', !!path.length);
    wrap.classList.toggle('one', !path.length && grid); zs.hidden = !path.length && grid;
    if (!path.length) {
      if (grid) return;
      zs.innerHTML = '<div class="chart body"></div>';
      (t.type === 'line' || t.type === 'column' ? plot : bars)(zs.firstChild, { ...d, rows: d.rows.slice(0, t.type === 'line' ? undefined : 40) }, t.type);
      return;
    }
    const f = filters(), used = S.eng.query({ m: t.m, agg: t.agg, filters: f }).used, row = d.rows.find(r => r.c === path[0][1]), figs = [], list = shown(), i = list.findIndex(r => r.c === path[0][1]);
    if (path.length === 1 && row) {
      if (t.calc && !grid) figs.push([say(row.v, d), tileName({ ...t, title: '' })]);
      else if (!grid) figs.push([`#${d.rows.filter(r => r.size > row.size).length + 1}`, `of ${d.rows.length} by size`]);
    }
    figs.push([used.toLocaleString('en-US'), used === 1 ? 'row behind it' : 'rows behind it']);
    const arrow = p => `<svg width="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${p}"/></svg>`;
    zs.innerHTML = `<div class="zf">${figs.map(([a, b]) => `<p><b>${esc(a)}</b> ${esc(b)}</p>`).join('')}<div>${path.length > 1 ? '' : `<button class="icon" data-step="-1" aria-label="Previous line" title="Previous line"${i > 0 ? '' : ' disabled'}>${arrow('m5 12 5-5 5 5')}</button><button class="icon" data-step="1" aria-label="Next line" title="Next line"${i >= 0 && i < list.length - 1 ? '' : ' disabled'}>${arrow('m5 8 5 5 5-5')}</button>`}</div></div>${by == null ? '' : '<div class="chart body"></div>'}<div class="zn"><button class="btn ghost" data-go="rows">See its rows</button><button class="btn ghost" data-go="dash">Filter the dashboard</button></div>`;
    if (by != null) {
      const time = TIME.includes(S.M.dims[by].kind), x = ask({ m: t.m, agg: t.agg, by, split: null, type: time ? 'column' : 'bar', top: time ? 0 : 12 }, f, false), el = zs.querySelector('.chart');
      (time && x.rows.length > 1 ? plot : bars)(el, x, 'column');
      if (x.all > x.rows.length) el.insertAdjacentHTML('beforeend', `<p class="more">The largest ${x.rows.length} of ${x.all}</p>`);
    }
  }

  function focus(c) { path = [[t.by, c]]; by = nextField([t.by]); hideTip(); table(); side(); box.querySelector('.zs').scrollTop = 0; const tr = box.querySelector('tr.sel'); if (innerWidth > 860) tr?.scrollIntoView({ block: 'nearest' }); else box.querySelector('.zb').scrollTop = 0; }
  function step(n) { const list = shown(), i = list.findIndex(r => r.c === path[0]?.[1]), to = list[i + n]; if (to) focus(to.c); }

  box.onclick = e => {
    if (e.target === box) return box.close();
    const b = e.target.closest('button'), line = e.target.closest('tbody tr'), mark = e.target.closest('.chart [data-c]');
    if (line) return +line.dataset.c === path[0]?.[1] && path.length === 1 ? (path = [], table(), side()) : focus(+line.dataset.c);
    if (mark) {
      const c = +mark.dataset.c; hideTip();
      if (!path.length) return focus(c);
      // One step deeper: the bar clicked becomes the line in focus.
      const used = [...path.map(p => p[0]), by]; path.push([by, c]); by = nextField(used); side(); box.querySelector('.zs').scrollTop = 0; return;
    }
    if (!b) return;
    if (b.dataset.k) {
      const s = t.sort, k = b.dataset.k;
      if (!sorted) { keep(); sorted = true; }
      t.sort = s?.k === k ? { k, up: !s.up } : { k, up: k === 'name' };
      draw(); return [...box.querySelectorAll('[data-k]')].find(x => x.dataset.k === k)?.focus();
    }
    if (b.id === 'z-x') return box.close();
    if (b.id === 'z-o') { if (!sorted) { keep(); sorted = true; } delete t.sort; return draw(); }
    if (b.id === 'z-c') {
      const text = [...box.querySelectorAll('.zt tr')].map(r => [...r.children].map(c => c.textContent.replace(/ [↑↓]$/, '')).join('\t')).join('\n');
      return navigator.clipboard.writeText(text).then(() => { b.textContent = 'Copied'; }, () => { b.textContent = 'Copy was blocked'; });
    }
    if (b.id === 'z-e') return exportChart(t, b, d);
    if (b.dataset.up) { path.length = +b.dataset.up; by = path.length ? nextField(path.map(p => p[0])) : null; table(); side(); return box.querySelector('.zt').focus({ preventScroll: true }); }
    if (b.dataset.step) { step(+b.dataset.step); return box.querySelector(`[data-step="${b.dataset.step}"]`)?.focus(); }
    if (b.dataset.go) { const f = filters(); if (!sorted) keep(); S.filters = f; S.page = 0; box.close(); show(b.dataset.go); }
  };
  box.oninput = e => { if (e.target.id === 'z-q') { find = e.target.value.trim().toLowerCase(); table(); if (path.length) side(); } };
  box.onchange = e => { if (e.target.id === 'z-by') { by = +e.target.value; side(); $('z-by').focus(); } };
  box.onkeydown = e => { if (/^Arrow(Up|Down)$/.test(e.key) && path.length && !/INPUT|SELECT/.test(e.target.tagName)) { e.preventDefault(); step(e.key === 'ArrowDown' ? 1 : -1); } };
  box.onclose = () => { hideTip(); document.body.append(tip); if (sorted) render(); };
  return open;
}
