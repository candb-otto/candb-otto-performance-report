// Admin pages: Masters (view, add, edit, delete master rows) and Settings (SAM efficiency on/off).

const Masters = (() => {
  let tabs = [], cur = null, editing = null, saving = false;
  const show_ = v => v === null || v === undefined ? '' : String(v);

  async function show() {
    try {
      if (!tabs.length) {
        tabs = (await api('/api/masters')).tabs;
        $('mTab').innerHTML = tabs.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('') || '<option value="">No masters yet</option>';
      }
      await load();
    } catch (err) { say(err.message, 'error'); }
  }

  async function load() {
    closeForm();
    const tab = $('mTab').value;
    if (!tab) { $('mTable').innerHTML = '<div class="card"><p class="note" style="margin:0">Upload the Master Data Sheet first (Upload data).</p></div>'; return; }
    $('mTable').innerHTML = '<p class="note small">Loading…</p>';
    cur = await api('/api/masters?tab=' + encodeURIComponent(tab));
    draw(true);
  }

  function draw(reset) {
    const cols = cur.header.map((h, i) => ({ label: esc(h), text: r => show_(r.values[i]), csv: r => r.values[i] }));
    table($('mTable'), cols, cur.rows, { reset, search: `Search ${cur.tab}`, exportName: cur.tab, onClick: openForm, empty: 'No rows yet' });
  }

  // A date as the sheet shows it (dd/mm/yyyy, en_GB) or YYYY-MM-DD -> YYYY-MM-DD for a date box; anything else -> ''.
  function isoDay(v) {
    const t = String(v ?? '').trim();
    let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    m = t.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
    return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
  }

  function openForm(r) {
    editing = r ? { row: r.row, orig: r.values } : { row: null, orig: null };
    const vals = r ? r.values : cur.header.map(() => '');
    const lists = cur.header.map((h, i) => [...new Set(cur.rows.map(x => show_(x.values[i])).filter(Boolean))].slice(0, 300));
    $('mForm').innerHTML = `<h2>${r ? `Edit row ${r.row}` : 'Add a row'} · ${esc(cur.tab)}</h2>
      <div class="form-grid">${cur.header.map((h, i) => /^effective from$/i.test(h)
        ? `<label>${esc(h)}<input data-i="${i}" type="date" value="${esc(isoDay(vals[i]))}"><span class="note small">Blank = from the start</span></label>`
        : `<label>${esc(h)}<input data-i="${i}" value="${esc(show_(vals[i]))}" list="ml-${i}" autocomplete="off"><datalist id="ml-${i}">${lists[i].map(v => `<option value="${esc(v)}">`).join('')}</datalist></label>`).join('')}</div>
      ${cur.tab === 'Dim_Grade' ? '<p class="note small">A salary change is a new row with the same Designation and Grade and a later Effective From. Keep the old row: earlier periods still use it.</p>' : ''}
      <div class="form-actions">
        <button class="btn primary" type="button" id="mSave">${r ? 'Save changes' : 'Add row'}</button>
        <button class="btn" type="button" id="mCancel">Cancel</button>
        ${r ? '<button class="btn danger" type="button" id="mDelete">Delete row</button>' : ''}
      </div>`;
    $('mForm').classList.remove('hidden');
    $('mForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
    const first = $('mForm').querySelector('input'); if (first) first.focus();
    $('mSave').onclick = save;
    $('mCancel').onclick = closeForm;
    if (r) $('mDelete').onclick = remove;
  }

  function closeForm() { editing = null; $('mForm').classList.add('hidden'); $('mForm').innerHTML = ''; }

  async function save() {
    if (saving || !editing) return;
    const values = [...$('mForm').querySelectorAll('input[data-i]')].map(i => i.value.trim());
    await send('/api/masters/save', { tab: cur.tab, row: editing.row, orig: editing.orig, values }, editing.row ? 'Row saved.' : 'Row added.');
  }

  async function remove() {
    if (saving || !editing || !editing.row) return;
    if (!confirm(`Delete row ${editing.row} from ${cur.tab}?\n\n${editing.orig.slice(0, 3).map(show_).join(' · ')}\n\nThis cannot be undone in the app.`)) return;
    await send('/api/masters/delete', { tab: cur.tab, row: editing.row, orig: editing.orig }, 'Row deleted.');
  }

  async function send(path, body, okMsg) {
    saving = true;
    $('mForm').querySelectorAll('button').forEach(b => { b.disabled = true; });
    try {
      await api(path, body);
      if (typeof Reports !== 'undefined') Reports.reset();
      if (typeof Wip !== 'undefined') Wip.reset();
      await load();
      say(okMsg, 'ok');
    } catch (err) {
      say(err.message, 'error');
      $('mForm').querySelectorAll('button').forEach(b => { b.disabled = false; });
    }
    saving = false;
  }

  // Every master tab in one Excel file, laid out like the Master Data Sheet, ready to upload again.
  async function downloadAll() {
    const b = $('mXlsx');
    b.disabled = true; b.textContent = 'Preparing…';
    try {
      await Upload.loadXlsx();
      const wb = XLSX.utils.book_new();
      for (const t of tabs) {
        const d = await api('/api/masters?tab=' + encodeURIComponent(t));
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([d.header, ...d.rows.map(r => r.values)]), t.slice(0, 31));
      }
      XLSX.writeFile(wb, `Master Data Sheet ${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (err) { say(err.message, 'error'); }
    b.disabled = false; b.textContent = 'Download all masters (Excel)';
  }

  $('mTab').addEventListener('change', () => load().catch(err => say(err.message, 'error')));
  $('mAdd').addEventListener('click', () => { if (cur) openForm(null); });
  $('mXlsx').addEventListener('click', downloadAll);

  return { show };
})();

const Settings = (() => {
  async function show() {
    $('settingsBody').innerHTML = '<p class="note small">Loading…</p>';
    let d;
    try { d = await api('/api/settings'); } catch (err) { $('settingsBody').innerHTML = ''; return say(err.message, 'error'); }
    const on = d.settings.samEfficiency === 'On';
    $('settingsBody').innerHTML = `<div class="card setting">
        <div class="setting-text">
          <h2>SAM efficiency for PMs and supervisors</h2>
          <p class="note">When <b>off</b>, only Admin, Uploader and Viewer logins see SAM efficiency, so you can check the data first.
          When <b>on</b>, PMs and supervisors also see it on Summary, Tailor detail, Supervisor KPI (Line efficiency) and How it's calculated.</p>
          <p class="note small">Before switching on, fix the item codes listed under <b>Item codes with no SAM</b> on Data checks.</p>
        </div>
        <label class="switch"><input type="checkbox" id="setSam"${on ? ' checked' : ''}><span class="slider"></span><b id="setSamText">${on ? 'On' : 'Off'}</b></label>
      </div>`;
    $('setSam').onchange = async e => {
      const want = e.target.checked ? 'On' : 'Off';
      if (!confirm(want === 'On' ? 'Show SAM efficiency to PMs and supervisors?' : 'Hide SAM efficiency from PMs and supervisors?')) { e.target.checked = !e.target.checked; return; }
      e.target.disabled = true;
      try {
        await api('/api/settings', { key: 'samEfficiency', value: want });
        $('setSamText').textContent = want;
        if (typeof Reports !== 'undefined') Reports.reset();
        say(`SAM efficiency is now ${want === 'On' ? 'shown to' : 'hidden from'} PMs and supervisors. Their next report load uses the new setting.`, 'ok');
      } catch (err) { e.target.checked = !e.target.checked; say(err.message, 'error'); }
      e.target.disabled = false;
    };
  }
  return { show };
})();
