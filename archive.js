// Archive (admin): move old month tabs from the main Google Sheet to the archive sheet and back.
// Reports keep reading archived months; uploads into an archived month are refused until it is moved back.
const Archive = (() => {
  let moving = false;
  const TYPE = { Pcs: 'Piece rate', Direct: 'Direct amount', Lots: 'Lot details' };

  async function load() {
    if (!state.user || state.user.role !== 'admin') { $('archiveBlock').classList.add('hidden'); return; }
    $('archiveBlock').classList.remove('hidden');
    let d;
    try { d = await api('/api/archive'); } catch (err) { $('archiveNote').textContent = err.message; $('archiveNote').className = 'status error'; return; }
    const meter = (id, cells) => {
      const pct = cells / d.cellLimit * 100;
      $(id + 'Bar').style.width = Math.min(100, pct).toFixed(1) + '%';
      $(id + 'Bar').style.background = cells >= d.cellWarn ? 'var(--bad)' : '';
      $(id + 'Text').textContent = `${int(cells)} of ${int(d.cellLimit)} cells (${pct.toFixed(1)}%)`;
    };
    meter('arcMain', d.mainCells);
    $('arcBookMeter').classList.toggle('hidden', !d.configured);
    if (d.configured) meter('arcBook', d.archiveCells);
    const main = d.tabs.filter(t => t.where === 'main');
    const oldest = main.length ? main[0].month : '';
    const notes = [];
    if (!d.configured) notes.push('The archive sheet is not set up yet, so nothing can be moved.');
    else if (d.mainCells >= d.cellWarn) notes.push(`The main sheet is over ${Math.round(d.cellWarn / d.cellLimit * 100)}% full. Move the oldest months (${oldest ? monthName(oldest) : '–'} first) to the archive.`);
    $('archiveNote').textContent = notes.join(' ') || 'Reports still show archived months. A month in the archive cannot be uploaded again until it is moved back.';
    $('archiveNote').className = notes.length ? 'status' : 'note small';
    table($('archiveTbl'), [
      { label: 'Month', text: r => monthName(r.month) },
      { label: 'Data', text: r => TYPE[r.type] || r.type },
      { label: 'Tab', key: 'tab' },
      { label: 'Rows', num: true, text: r => int(r.rows) },
      { label: 'Cells', num: true, text: r => int(r.cells) },
      { label: 'Where', html: r => r.where === 'main' ? '<span class="pill good">Main sheet</span>' : '<span class="pill muted">Archive</span>', text: r => r.where === 'main' ? 'Main sheet' : 'Archive' },
      { label: '', html: r => d.configured ? `<button class="btn small" data-move="${esc(r.tab)}" data-to="${r.where === 'main' ? 'archive' : 'main'}">${r.where === 'main' ? 'Move to archive' : 'Move back'}</button>` : '' },
    ], d.tabs, { reset: true, search: 'Search month or tab', empty: 'No month tabs yet' });
  }

  $('archiveTbl').addEventListener('click', async e => {
    const b = e.target.closest('[data-move]');
    if (!b || moving) return;
    const tab = b.dataset.move, to = b.dataset.to;
    if (typeof Upload !== 'undefined' && Upload.busy()) return say('Wait for the upload to finish first.', 'error');
    if (!confirm(to === 'archive'
      ? `Move ${tab} to the archive sheet?\n\nReports will still show it. To upload this month again later, move it back first.`
      : `Move ${tab} back to the main sheet?`)) return;
    moving = true;
    b.disabled = true; b.textContent = 'Moving…';
    try {
      const r = await api('/api/archive/move', { tab, to });
      say(`${r.tab} (${int(r.rows)} rows) moved to the ${r.to === 'archive' ? 'archive' : 'main'} sheet.`, 'ok');
      if (typeof Reports !== 'undefined') Reports.reset();
      if (typeof Wip !== 'undefined') Wip.reset();
    } catch (err) { say(err.message, 'error'); }
    moving = false;
    load();
  });

  return { load };
})();
