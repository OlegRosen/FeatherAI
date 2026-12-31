// The window functions a chart can use. The engine does the sums (window.blood); this file says
// which ones make sense for a chart and how to put them into words.
export const UNIT = { year: 'year', quarter: 'quarter', month: 'month', week: 'week', day: 'day' };
const TIME = Object.keys(UNIT), ORDERED = [...TIME, 'monthname', 'weekday', 'band', 'number'];
const low = s => /^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s;
const unit = (t, M) => UNIT[M.dims[t.by]?.kind];

// `kind` is the engine's number for it. `back` looks at earlier periods. `across` works within one
// period when a chart has both a period and series. `stacks` keeps parts adding up to a whole.
export const CALCS = {
  '': { label: () => 'The number itself' },
  run: { kind: 1, label: (t, M) => unit(t, M) ? 'Running total' : 'Running total, largest first', title: n => 'Running total of ' + n },
  ytd: { kind: 1, yearly: true, label: () => 'Running total within each year', title: n => 'Year-to-date ' + n, note: () => 'Starts again each January' },
  diff: { kind: 3, back: true, signed: true, label: (t, M) => `Change from the ${unit(t, M)} before`, title: (n, t, M) => `Change in ${n} from the ${unit(t, M)} before,` },
  pct: { kind: 4, back: true, signed: true, pct: true, label: (t, M) => `Change from the ${unit(t, M)} before, %`, title: (n, t, M) => `% change in ${n} from the ${unit(t, M)} before,` },
  yoy: { kind: 4, back: true, signed: true, pct: true, label: () => 'Change from the same time last year, %', title: n => `% change in ${n} from a year earlier,`, note: () => 'The first year has nothing to compare with, so it stays blank' },
  avg: { kind: 2, back: true, label: () => 'Moving average', title: (n, t, M) => `${n[0].toUpperCase() + n.slice(1)}, ${t.k || 3}-${unit(t, M)} moving average,`, note: (t, by) => `Each point averages that ${UNIT[by.kind]} and the ${(t.k || 3) - 1} before it` },
  share: { kind: 5, across: true, pct: true, stacks: true, label: (t, M) => 'Share of the total' + within(t, M), title: n => 'Share of ' + n },
  rank: { kind: 6, across: true, label: (t, M) => 'Rank, 1 is largest' + within(t, M), title: n => 'Rank by ' + n + ',' },
  cum: { kind: 7, pct: true, label: () => 'Running share, largest first (80/20)', title: n => 'Running share of ' + n, note: () => 'Read down to see how few make up most of the total' },
  dev: { kind: 8, signed: true, label: () => 'Difference from the average', title: n => 'Difference from average ' + n },
};
const within = (t, M) => t.split == null ? '' : ORDERED.includes(M.dims[t.by].kind) ? ` within each ${unit(t, M) ?? 'group'}` : ` within each ${low(M.dims[t.split].name)}`;

// Whether parts add up to the whole. A share or running total of averages would mean nothing.
export const adds = (M, m, agg) => { const x = M.measures[m]; return x.kind === 'formula' ? x.adds : agg === 'sum' && !x.pct || agg === 'count'; };

export function calcsFor(M, t) {
  const kind = M.dims[t.by]?.kind; if (!kind) return [''];
  const sums = adds(M, t.m, t.agg), time = TIME.includes(kind), out = [''];
  if (time) { if (sums) out.push('run'); if (sums && kind !== 'year' && kind !== 'week') out.push('ytd'); out.push('diff', 'pct'); if (kind === 'month' || kind === 'quarter') out.push('yoy'); out.push('avg'); }
  if (sums) out.push('share');
  if (!ORDERED.includes(kind) || t.split != null) out.push('rank');
  if (!time && sums) { if (!ORDERED.includes(kind)) out.push('cum'); out.push('run'); }
  out.push('dev');
  return out;
}
export const calcTitle = (c, name, t, M) => c ? CALCS[c].title(low(name), t, M) : name;
