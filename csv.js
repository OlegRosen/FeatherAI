// Exporting. Excel opens the files as they are: a byte-order mark for accents, commas between
// fields, dates as 1998-04-30, full precision, and an empty cell where there is no value.
const cell = v => {
  if (v == null || v !== v) return '';
  if (typeof v === 'number') return String(v);
  // Text that a spreadsheet would run as a formula gets an apostrophe.
  if (/^([=@]|[+-][a-z(])/i.test(v)) v = "'" + v;
  return /[",\r\n]/.test(v) ? '"' + v.replaceAll('"', '""') + '"' : v;
};
export const csvLine = list => list.map(cell).join(',') + '\r\n';
export const BOM = '\ufeff';

const ready = (async () => { try { return await window.claude?.use?.('downloads') ?? null; } catch { return null; } })();

// `parts` are strings. The button says what happened, then goes back to its own words.
export async function saveCsv(name, parts, button) {
  const filename = name.replace(/[\\/:*?"<>|%\s]+/g, ' ').trim().slice(0, 80) + '.csv', data = new Blob(parts, { type: 'text/csv' });
  const say = text => { const old = button.dataset.was ??= button.innerHTML; button.textContent = text; button.title = text; clearTimeout(button.wait); button.wait = setTimeout(() => { button.innerHTML = old; button.title = ''; delete button.dataset.was; }, 3500); };
  if (!window.claude) {
    // Opened from an ordinary web server, where a page may download by itself.
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(data), download: filename });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1e4); return say('Exported');
  }
  const downloads = await ready;
  if (!downloads) return say('Not available here');
  try { await downloads.save({ filename, data }); say('Exported'); }
  catch (e) { say({ declined: 'Not exported', rate_limited: 'Try again shortly', too_large: 'Too large to export', host_unavailable: 'Open in a browser' }[e?.code] ?? 'Export did not work'); if (!['declined', 'rate_limited'].includes(e?.code)) console.error(e); }
}
