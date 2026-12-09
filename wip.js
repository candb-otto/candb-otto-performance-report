// WIP by lot and process stage. The Worker passes the sheet data straight through (/api/wip-data) and the
// work is done here in the browser, so the free Cloudflare plan's CPU limit is not an issue.
const Wip = (() => {
  const STAFF_ITEM = '1000';
  // Used only where the "Applies to" column is blank in Dim_Part Code and Dim_Process (suggested from Jul-Sep 2026 data).
  const APPLIES_BY_DESC = [[/FULL&HALF/i, 'Both'], [/HALF (BOTTOM|BARTACK|SLEEVE)/i, 'Half'], [/FULL (BOTTOM|BARTACK|SLEEVE)/i, 'Full']];
  const APPLIES_BY_PROCESS = {
    'Big Patti Attach': 'Full', 'Small Patti Folder': 'Full', 'Sleeve Patti Make Arrow': 'Full', 'Cuff Hemming': 'Full', 'Cuff Making': 'Full',
    'Cuff Distance': 'Full', 'Cuff Ironing': 'Full', 'Cuff Attach': 'Full', 'Half Sleeve Hemming': 'Half', 'Half Sleeve Tacking': 'Half', 'Sleeve Mouth Tacking': 'Half',
  };
  const str = v => (v === null || v === undefined) ? '' : String(v).trim();
  const num = v => { const n = typeof v === 'number' ? v : parseFloat(v); return isNaN(n) ? 0 : n; };
  const code = v => { const s = str(v); return /^\d+(\.0+)?$/.test(s) ? String(parseInt(s, 10)) : s; };
  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const opts = (list, all = 'All') => `<option value="">${all}</option>` + list.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
  const PAGE = 10;

  let data = null, from = '', page = 1, lotMonths = [], pcsMonths = [];
  const cache = new Map();

  async function show() {
    try {
      if (!lotMonths.length) {
        const d = await api('/api/data-status');
        lotMonths = [...new Set(d.tabs.filter(t => t.type === 'lots').map(t => t.month))].sort();
        pcsMonths = [...new Set(d.tabs.filter(t => t.type === 'pcs').map(t => t.month))].sort();
        $('wFrom').innerHTML = lotMonths.map(m => `<option value="${m}">${esc(monthName(m))}</option>`).join('') || '<option value="">No lot details yet</option>';
        from = lotMonths[Math.max(0, lotMonths.length - 3)] || '';
        $('wFrom').value = from;
      }
      await load();
    } catch (err) { say(err.message, 'error'); }
  }

  async function load() {
    from = $('wFrom').value;
    if (!from) { $('wipNote').textContent = 'Upload lot details to see WIP.'; $('wipNote').className = 'status'; return; }
    if (!cache.has(from)) {
      $('wipNote').textContent = 'Loading lots and piece-rate data…'; $('wipNote').className = 'note small';
      const token = store(TOKEN_KEY);
      let res;
      try { res = await fetch(API + '/api/wip-data?from=' + encodeURIComponent(from), { headers: { Authorization: 'Bearer ' + token } }); }
      catch { throw new Error('Cannot reach the server. Check your internet connection and try again.'); }
      const body = await res.json().catch(() => ({ ok: false, error: 'Unexpected reply from the server.' }));
      if (res.status === 401) { endSession(body.error); return; }
      if (!res.ok || body.ok === false) throw new Error(body.error || 'Request failed.');
      cache.set(from, build(body.valueRanges || []));
    }
    data = cache.get(from);
    fillFilters();
    page = 1;
    draw();
  }

  // ---------- the WIP calculation ----------
  function build(ranges) {
    const tabOf = r => (str(r.range).match(/^'?(.+?)'?!/) || [])[1] || '';
    const lotsRows = [], pcsRows = [];
    let partRows = [], procRows = [];
    for (const r of ranges) {
      const t = tabOf(r), v = r.values || [];
      if (/^Lots_/.test(t)) lotsRows.push(v); else if (/^Pcs_/.test(t)) pcsRows.push(v);
      else if (t === 'Dim_Part Code') partRows = v; else if (t === 'Dim_Process') procRows = v;
    }
    const objs = rows => { const h = (rows[0] || []).map(str); return rows.slice(1).map(r => Object.fromEntries(h.map((k, i) => [k, r[i]]))); };
    const parts = {};
    for (const r of objs(partRows)) { const c = code(r['ITEM CODE']); if (c) parts[c] = { desc: str(r['ITEM DESC']), process: str(r['Process Name']), section: str(r.Section), applies: str(r['Applies to'] || r['Applies To']) }; }
    const procs = {};
    for (const r of objs(procRows)) {
      const p = { name: str(r['Process Name']), seq: num(r.Sequence), type: str(r.Type), applies: str(r['Applies to'] || r['Applies To']) };
      procs[`${str(r.Section)}|${p.name}`] = p;
      if (!procs[p.name]) procs[p.name] = p;
    }
    const procOf = item => { const pt = parts[item]; return pt ? (procs[`${pt.section}|${pt.process}`] || procs[pt.process] || null) : null; };
    const appliesTo = (item, proc) => {
      const pt = parts[item];
      if (pt && pt.applies) return pt.applies;
      if (proc && proc.applies) return proc.applies;
      if (pt) for (const [re, v] of APPLIES_BY_DESC) if (re.test(pt.desc)) return v;
      return (proc && APPLIES_BY_PROCESS[proc.name]) || 'Both';
    };

    // Pieces done per lot + item (columns C:E = Item Code, Lot Number, Pieces).
    const done = {}, pcsByLot = {};
    for (const rows of pcsRows) for (const r of rows) {
      const item = code(r[0]), lot = str(r[1]), pcs = num(r[2]);
      if (!lot || item === STAFF_ITEM) continue;
      const k = `${lot}|${item}`;
      done[k] = (done[k] || 0) + pcs;
      pcsByLot[lot] = (pcsByLot[lot] || 0) + pcs;
    }

    // Lot rows (columns B:I = LOT_NUMBER, ENTRY_DATE, QTY, STYLECODE, ITEMCODE, UNIT1, FULL_QTY, HALF_QTY).
    const lots = new Map();
    for (const rows of lotsRows) {
      const h = (rows[0] || []).map(str), ix = n => h.indexOf(n);
      const [L, D, Q, S, I, U, F, H] = ['LOT_NUMBER', 'ENTRY_DATE', 'QTY', 'STYLECODE', 'ITEMCODE', 'UNIT1', 'FULL_QTY', 'HALF_QTY'].map(ix);
      for (const r of rows.slice(1)) {
        const lotNo = str(r[L]), item = code(r[I]);
        if (!lotNo || item === STAFF_ITEM) continue;
        const proc = procOf(item), applies = appliesTo(item, proc).toLowerCase();
        const qty = num(r[Q]), req = applies === 'full' ? num(r[F]) : applies === 'half' ? num(r[H]) : qty;
        const d = done[`${lotNo}|${item}`] || 0, pt = parts[item];
        const op = { item, desc: pt ? pt.desc : '', process: proc ? proc.name : (pt ? pt.process : '(unmapped)'), seq: proc ? proc.seq : 99, stage: proc ? proc.type : 'Unmapped', applies, req, done: d, wip: Math.max(0, req - d), over: Math.max(0, d - req) };
        let g = lots.get(lotNo);
        if (!g) { g = { lot: lotNo, style: code(r[S]), unit: str(r[U]), date: str(r[D]).slice(0, 10), qty: 0, ironing: lotNo.toUpperCase().startsWith('MEMO'), ops: [] }; lots.set(lotNo, g); }
        g.qty = Math.max(g.qty, qty);
        g.ops.push(op);
      }
    }
    const out = [];
    for (const g of lots.values()) {
      g.ops.sort((a, b) => a.seq - b.seq || a.process.localeCompare(b.process));
      const open = g.ops.filter(o => o.wip > 0);
      const stuck = open.length ? open[0].seq : null;
      const atStage = open.filter(o => o.seq === stuck);
      out.push({
        ...g, opsTotal: g.ops.length, opsDone: g.ops.length - open.length, wipPcs: open.reduce((a, o) => a + o.wip, 0),
        started: g.ops.some(o => o.done > 0), complete: open.length === 0,
        stuckSeq: stuck, stuckStage: atStage.length ? atStage[0].stage : '', stuckAt: [...new Set(atStage.map(o => o.process))].join(', '),
      });
    }
    const missing = Object.entries(pcsByLot).filter(([lot]) => !lots.has(lot)).map(([lot, pieces]) => ({ lot, pieces })).sort((a, b) => b.pieces - a.pieces);
    const stages = Object.values(procs).filter((p, i, a) => a.findIndex(x => x.seq === p.seq) === i).sort((a, b) => a.seq - b.seq);
    return { lots: out.sort((a, b) => b.date.localeCompare(a.date) || a.lot.localeCompare(b.lot)), missing, stages, pcsMonthsLoaded: pcsRows.length };
  }

  // ---------- page ----------
  function fillFilters() {
    const keepU = $('wUnit').value, keepS = $('wStage').value;
    const units = [...new Set(data.lots.map(l => l.unit))].filter(Boolean).sort();
    $('wUnit').innerHTML = opts(units.map(u => [u, u]));
    $('wUnit').value = units.includes(keepU) ? keepU : '';
    $('wStage').innerHTML = opts(data.stages.map(s => [String(s.seq), `${s.seq} · ${s.type}`]).concat([['99', '? · Unmapped']]));
    $('wStage').value = [...$('wStage').options].some(o => o.value === keepS) ? keepS : '';
  }

  function filtered(ignoreStage) {
    const type = $('wType').value, status = $('wStatus').value, unit = $('wUnit').value, stage = $('wStage').value, q = $('wSearch').value.trim().toUpperCase();
    return data.lots.filter(l =>
      (type !== 'sewing' || !l.ironing) && (type !== 'ironing' || l.ironing) &&
      (status !== 'open' || !l.complete) && (status !== 'started' || (!l.complete && l.started)) && (status !== 'complete' || l.complete) &&
      (!unit || l.unit === unit) && (!q || l.lot.toUpperCase().includes(q) || l.style.includes(q)) &&
      (ignoreStage || !stage || String(l.stuckSeq) === stage));
  }

  function draw() {
    if (!data) return;
    const firstPcs = pcsMonths[0];
    const notes = [];
    if (firstPcs && from < firstPcs) notes.push(`Piece-rate data starts in ${monthName(firstPcs)}. Lots entered before that show the work done earlier as WIP, so treat their WIP as an upper limit.`);
    if (data.missing.length) notes.push(`${int(data.missing.length)} lots in the piece-rate data are not in the lot details (usually a newer lot details file is needed) — listed at the bottom.`);
    $('wipNote').textContent = notes.join(' ');
    $('wipNote').className = notes.length ? 'status' : 'note small';

    const base = filtered(true);
    const stageSum = {};
    for (const l of base) if (!l.complete) {
      const s = stageSum[l.stuckSeq] = stageSum[l.stuckSeq] || { seq: l.stuckSeq, stage: l.stuckStage, lots: 0, wipPcs: 0 };
      s.lots++; s.wipPcs += l.wipPcs;
    }
    Charts.bars($('chWip'), {
      orient: 'v', rows: Object.values(stageSum).sort((a, b) => a.seq - b.seq), height: 220, labelEvery: 1, valueLabels: true, catLabel: 'Stage', fmt: int,
      cat: (s, short) => short ? (s.seq === 99 ? '?' : String(s.seq)) : `Stage ${s.seq === 99 ? '?' : s.seq} · ${s.stage}`,
      series: [{ label: 'Lots', color: css('--s1'), value: s => s.lots }],
      tipExtra: s => [{ value: int(s.wipPcs), label: 'WIP pieces' }],
      onClick: s => { $('wStage').value = $('wStage').value === String(s.seq) ? '' : String(s.seq); page = 1; draw(); },
    });

    const list = filtered(false);
    const pages = Math.max(1, Math.ceil(list.length / PAGE));
    page = Math.min(page, pages);
    const rows = list.slice((page - 1) * PAGE, page * PAGE);
    const el = $('tblWip');
    el.innerHTML = `<div class="tbl-tools"><span class="grow note small">Click a lot to see each operation</span><button class="btn small xp" type="button">Download CSV</button></div>` +
      `<div class="tbl-wrap"><table class="clickable"><thead><tr><th>Lot</th><th>Style</th><th>Lot unit</th><th>Lot date</th><th class="num">Qty</th><th class="num">Operations done</th><th>Stuck at</th><th class="num">WIP pcs (all ops)</th></tr></thead><tbody>` +
      (rows.length ? rows.map((l, i) => `<tr data-i="${i}"><td>${esc(l.lot)}</td><td>${esc(l.style)}</td><td>${esc(l.unit)}</td><td>${esc(l.date)}</td><td class="num">${int(l.qty)}</td><td class="num">${l.opsDone} / ${l.opsTotal}</td><td>${l.complete ? '<span class="pill good">Complete</span>' : `<span class="pill warn">${l.stuckSeq === 99 ? '?' : l.stuckSeq} · ${esc(l.stuckStage)}</span> ${esc(l.stuckAt)}`}</td><td class="num">${int(l.wipPcs)}</td></tr>`).join('')
        : '<tr><td colspan="8" class="empty">No lots match</td></tr>') +
      '</tbody></table></div>' + pager(page, pages, list.length);
    el.querySelectorAll('tbody tr[data-i]').forEach(tr => tr.onclick = () => {
      const next = tr.nextElementSibling;
      if (next && next.classList.contains('sub')) return next.remove();
      const l = rows[+tr.dataset.i];
      const sub = document.createElement('tr');
      sub.className = 'sub';
      sub.innerHTML = `<td colspan="8"><table><thead><tr><th>Seq</th><th>Stage</th><th>Process</th><th>Item code</th><th>Description</th><th>Applies to</th><th class="num">Required</th><th class="num">Done</th><th class="num">WIP</th><th class="num">Over</th></tr></thead><tbody>${l.ops.map(o => `<tr><td>${o.seq === 99 ? '?' : o.seq}</td><td>${esc(o.stage)}</td><td>${esc(o.process)}</td><td>${esc(o.item)}</td><td>${esc(o.desc)}</td><td>${esc(o.applies)}</td><td class="num">${int(o.req)}</td><td class="num">${int(o.done)}</td><td class="num">${o.wip ? `<b>${int(o.wip)}</b>` : '0'}</td><td class="num">${o.over ? `<span class="pill warn">${int(o.over)}</span>` : ''}</td></tr>`).join('')}</tbody></table></td>`;
      tr.after(sub);
    });
    el.querySelectorAll('.pager button').forEach(b => b.onclick = () => { page = +b.dataset.p; draw(); });
    el.querySelector('.xp').onclick = () => exportCsv('WIP by lot', [
      { label: 'Lot', key: 'lot' }, { label: 'Style', key: 'style' }, { label: 'Lot unit', key: 'unit' }, { label: 'Lot date', key: 'date' }, { label: 'Qty', key: 'qty' },
      { label: 'Operations done', csv: r => `${r.opsDone} / ${r.opsTotal}` }, { label: 'Stuck at stage', csv: r => r.complete ? 'Complete' : `${r.stuckSeq === 99 ? '?' : r.stuckSeq} ${r.stuckStage}` },
      { label: 'Stuck at process', key: 'stuckAt' }, { label: 'WIP pcs', key: 'wipPcs' },
    ], list);

    $('wipMissingBlock').classList.toggle('hidden', !data.missing.length);
    if (data.missing.length) table($('tblWipMissing'), [{ label: 'Lot number', key: 'lot' }, { label: 'Pieces done', key: 'pieces', num: true, text: r => int(r.pieces), csv: r => r.pieces }],
      data.missing, { reset: true, search: 'Search lot', exportName: 'Lots not in lot details' });
  }

  ['wFrom'].forEach(id => $(id).addEventListener('change', () => load().catch(err => say(err.message, 'error'))));
  ['wType', 'wStatus', 'wUnit', 'wStage'].forEach(id => $(id).addEventListener('change', () => { page = 1; draw(); }));
  let st;
  $('wSearch').addEventListener('input', () => { clearTimeout(st); st = setTimeout(() => { page = 1; draw(); }, 200); });

  // A started lot with an operation still open, for the worked examples on How it's calculated.
  function example() {
    if (!data) return null;
    const lot = data.lots.find(l => l.started && !l.complete) || data.lots[0];
    if (!lot) return null;
    return { lot, op: lot.ops.find(o => o.wip > 0 && o.applies !== 'both') || lot.ops.find(o => o.wip > 0) || lot.ops[0] };
  }

  return { show, example, reset: () => { cache.clear(); data = null; lotMonths = []; pcsMonths = []; } };
})();
