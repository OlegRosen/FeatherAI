// Drawing. Every value that came from a file goes through esc() before it reaches markup.
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function nice(label, kind) {
  let p;
  if (kind === 'month' && (p = label.match(/^(\d{4})-(\d\d)$/))) return MON[p[2] - 1] + ' ' + p[1];
  if ((kind === 'day' || kind === 'week') && (p = label.match(/^(\d{4})-(\d\d)-(\d\d)$/))) return (kind === 'week' ? 'Week of ' : '') + +p[3] + ' ' + MON[p[2] - 1] + ' ' + p[1];
  return label;
}
export function num(v, pct, short) {
  if (v == null || Number.isNaN(v)) return '–';
  if (pct) return (v * 100).toLocaleString('en-US', { maximumFractionDigits: 1 }) + '%';
  const a = Math.abs(v);
  if (short && a >= 1e4) return v.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: a >= 1e6 ? 2 : 1 });
  return v.toLocaleString('en-US', { maximumFractionDigits: a >= 1000 ? 0 : 2 });
}
// A figure as a chart shows it: a change carries its sign, a rank its #.
export const show = (v, d, short) => v !== v || v == null ? '–' : d.rank ? '#' + v : (d.signed && v > 0 ? '+' : '') + num(v, d.pct, short);
const css = i => `var(--s${i % 8})`;
const none = '<p class="empty">No rows match these filters. Remove one to see data again.</p>';

function ticks(max, min = 0) {
  const span = max - min || 1, p = 10 ** Math.floor(Math.log10(span / 4)), step = [1, 2, 2.5, 5, 10].map(k => k * p).find(s => span / s <= 5);
  const out = []; for (let v = Math.floor(min / step) * step; v < max + step * .999; v += step) out.push(+v.toPrecision(12));
  return out;
}

export function bars(el, d) {
  if (!d.rows.length) return el.innerHTML = none;
  const max = Math.max(...d.rows.map(r => Math.abs(d.rank ? r.size : r.v)), 0) || 1;
  el.innerHTML = '<div class="scroll">' + d.rows.map(r => `<button class="hb${r.on ? '' : ' off'}${r.v < 0 ? ' neg' : ''}" data-c="${r.c}" data-tip="${esc(r.label)}|${esc(show(r.v, d))}"><span class="l">${esc(r.label)}</span><span class="t"><i style="width:calc((100% - 76px) * ${(Math.abs(d.rank ? r.size : r.v) / max).toFixed(4)})"></i><em>${esc(show(r.v, d, true))}</em></span></button>`).join('') + '</div>';
}

// How strongly to colour a cell, from the whole grid's range.
export function shade(d) {
  let max = -Infinity, min = Infinity; for (const r of d.rows) for (const v of r.vs) if (v === v) { if (v > max) max = v; if (v < min) min = v; }
  const low = d.additive ? Math.min(0, min) : min;
  return v => { if (v !== v) return ''; const top = Math.max(Math.abs(max), Math.abs(min)) || 1, t = d.signed ? Math.abs(v) / top * .8 : max > low ? (d.rank ? max - v : v - low) / (max - low) : .5; if (d.signed && v < 0) return `style="background:color-mix(in oklab,var(--s1) ${Math.round(t * 80)}%,var(--panel));color:light-dark(#0c1f15,${t > .6 ? '#0c1f15' : '#f1f3f2'})"`; return `style="background:color-mix(in oklab,var(--accent) ${Math.round(8 + t * 87)}%,var(--panel));color:var(--onaccent)"`; };
}

export function matrix(el, d) {
  if (!d.rows.length) return el.innerHTML = none;
  const cell = shade(d);
  el.innerHTML = `<div class="scroll"><table class="mx"><thead><tr><th>${esc(d.byName)}</th>${d.series.map(s => `<th class="n">${esc(s.label)}</th>`).join('')}</tr></thead><tbody>${d.rows.map(r => `<tr class="${r.on ? '' : 'off'}"><th scope="row"><button data-c="${r.c}">${esc(r.label)}</button></th>${r.vs.map((v, i) => `<td class="n" ${cell(v)} data-tip="${esc(r.label + ', ' + d.series[i].label)}|${esc(show(v, d))}">${v === v ? esc(show(v, d, true)) : ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

export function legend(d) { return d.series.length > 1 ? `<div class="legend">${d.series.map((s, i) => `<span><i style="background:${css(i)}"></i>${esc(s.label)}</span>`).join('')}</div>` : ''; }

// Lines and columns share one frame: value axis at the left, evenly spaced points along the foot.
export function plot(el, d, type) {
  if (!d.rows.length) return el.innerHTML = none;
  const W = Math.max(el.clientWidth, 240), H = 250, many = d.series.length > 1, stack = type === 'column' && d.additive && many;
  const vals = d.rows.map(r => stack ? r.vs.reduce((a, v) => a + (v || 0), 0) : Math.max(...r.vs.filter(v => v === v), -Infinity)).filter(Number.isFinite);
  const lows = d.rows.flatMap(r => r.vs.filter(v => v === v));
  const min = type === 'line' && !d.additive && !d.pct ? Math.min(...lows) : Math.min(0, ...lows);
  const T = d.rank ? [...new Set([1, 5, 10, 15, 20, 30, 50, 100].filter(x => x < Math.max(...lows)).concat(Math.max(...lows, 2)))] : ticks(Math.max(...vals, min === 0 ? 0 : -Infinity) || 1, min), y0 = T[0], y1 = T.at(-1);
  const L = Math.max(...T.map(t => show(t, d, true).length)) * 7.6 + 10, R = 10, B = 28, Tp = 10, n = d.rows.length;
  const step = (W - L - R) / n, X = i => L + step * (i + .5), Y = v => Tp + (H - Tp - B) * (d.rank ? (v - y0) / (y1 - y0 || 1) : 1 - (v - y0) / (y1 - y0 || 1));
  let s = T.map(t => `<line x1="${L}" x2="${W - R}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--line)"/><text x="${L - 8}" y="${Y(t) + 4}" text-anchor="end">${esc(show(t, d, true))}</text>`).join('') + (d.signed && y0 < 0 ? `<line x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--soft)"/>` : '');
  const wide = Math.max(...d.rows.map(r => r.label.length)) * 7.2 + 14, every = Math.max(1, Math.ceil(wide / step));
  d.rows.forEach((r, i) => { if (i % every === 0 && X(i) + wide / 2 < W + 12) s += `<text x="${Math.max(X(i), wide / 2 - 6)}" y="${H - 6}" text-anchor="middle">${esc(r.label)}</text>`; });
  const ink = j => many ? css(j) : 'var(--mark)';
  if (type === 'line') {
    d.series.forEach((_, j) => {
      let path = '', pen = 'M';
      d.rows.forEach((r, i) => { let v = r.vs[j]; if (v !== v && d.additive) v = 0; if (v !== v) { pen = 'M'; return; } path += pen + X(i).toFixed(1) + ' ' + Y(v).toFixed(1); pen = 'L'; });
      if (!many && d.additive) s += `<path d="${path}L${X(n - 1)} ${Y(Math.max(0, y0))}L${X(0)} ${Y(Math.max(0, y0))}Z" fill="var(--accent)" opacity=".35"/>`;
      s += `<path d="${path}" fill="none" stroke="${ink(j)}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
      if (n <= 40) d.rows.forEach((r, i) => { if (!r.on || n === 1 || i === n - 1) { const v = r.vs[j]; if (v === v && (r.on || !many)) s += `<circle cx="${X(i)}" cy="${Y(v)}" r="4" fill="${ink(j)}" stroke="var(--panel)" stroke-width="2"${r.on ? '' : ' opacity=".3"'}/>`; } });
    });
  } else {
    const bw = Math.min(stack || !many ? 38 : 24 * d.series.length, step * .74), sub = stack || !many ? bw : bw / d.series.length;
    d.rows.forEach((r, i) => {
      let up = 0;
      r.vs.forEach((v, j) => {
        if (v !== v || !v) return;
        const a = stack ? up : 0, b = a + v; up = stack ? b : 0;
        const x = X(i) - bw / 2 + (stack || !many ? 0 : sub * j), top = Y(Math.max(a, b)), h = Math.max(Math.abs(Y(a) - Y(b)) - (stack ? 2 : 0), 1);
        s += `<rect x="${x + 1}" y="${top}" width="${Math.max(sub - 2, 1)}" height="${h}" rx="${Math.min(3, sub / 4)}" fill="${d.signed && !many && v < 0 ? 'var(--s1)' : ink(j)}"${r.on ? '' : ' opacity=".28"'}/>`;
      });
    });
  }
  d.rows.forEach((r, i) => {
    const tip = r.label + '|' + (many ? d.series.map((x, j) => x.label + ': ' + show(r.vs[j], d)).join('|') : show(r.vs[0], d));
    s += `<rect class="hit" data-c="${r.c}" data-tip="${esc(tip)}" x="${L + step * i}" y="0" width="${step}" height="${H - B}" fill="transparent"/>`;
  });
  el.innerHTML = legend(d) + `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(d.title)}">${s}</svg>`;
}
