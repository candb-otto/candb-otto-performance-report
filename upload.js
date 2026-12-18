// Upload page: reads ERP files in the browser, keeps only the needed columns and sends them to the Worker.
// File types are recognised by their column headings, never by file name or column position.

const Upload = (() => {
  const XLSX_URL = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
  const CHUNK = 4000;
  const MASTER_TABS = ['Dim_Unit', 'Dim_Process', 'Dim_Part Code', 'Dim_PM', 'Dim_Supervisor', 'Dim_Employees', 'Fact_Left', 'Dim_Grade', 'Dim_KPI Mark'];
  const LOT_COLS = ['COMPCODE', 'LOT_NUMBER', 'ENTRY_DATE', 'QTY', 'STYLECODE', 'ITEMCODE', 'UNIT1', 'FULL_QTY', 'HALF_QTY', 'ACTIVE_FROM', 'ACTIVE_TO', 'LOCKED'];
  const TYPE_LABEL = { pcs: 'Piece rate', direct: 'Direct amount', lots: 'Lot details', master: 'Master data' };
  let files = [];        // checked files: { name, type, ok, msgs, months, sheets, employees, rowsTotal, covers }
  let busy = false;

  const s = v => (v === null || v === undefined) ? '' : String(v).trim();
  const n = v => { if (typeof v === 'number') return v; const x = Number(String(v ?? '').replace(/,/g, '').trim()); return Number.isFinite(x) ? x : NaN; };
  const r2 = x => Math.round(x * 100) / 100;
  const money = x => '₹' + Math.round(x).toLocaleString('en-IN');
  const dmy = iso => iso.split('-').reverse().join('-');
  // Employee / item codes: "0848" in the new ERP files is 848 in the master, so leading zeros are dropped.
  const code = v => { const t = typeof v === 'number' ? String(Math.round(v)) : s(v); return /^\d{1,15}$/.test(t) ? String(Number(t)) : t; };

  function loadXlsx() {
    if (window.XLSX) return Promise.resolve();
    return new Promise((ok, fail) => {
      const t = document.createElement('script');
      t.src = XLSX_URL; t.onload = ok; t.onerror = () => fail(new Error('Could not load the Excel reader. Check the internet connection.'));
      document.head.appendChild(t);
    });
  }

  // Excel serial, "02.11.2026", "02/11/2026", "02-11-2026", "2026-05-18 00:00:00" -> "2026-11-02"
  function toIso(v) {
    if (typeof v === 'number' && v > 20000 && v < 80000) {
      const d = new Date(Math.round((v - 25569) * 86400000));
      return d.toISOString().slice(0, 10);
    }
    const t = s(v);
    let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = t.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return '';
  }
  const validIso = iso => { if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false; const d = new Date(iso + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === iso; };

  function datesBetween(a, b) {
    const out = [];
    for (let d = new Date(a + 'T00:00:00Z'); d.toISOString().slice(0, 10) <= b; d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
    return out;
  }

  // ---------- reading a file ----------
  async function check(file) {
    const res = { name: file.name, size: file.size, type: '', ok: false, msgs: [], months: [], employees: [], rowsTotal: 0, covers: '' };
    const err = m => res.msgs.push(['err', m]), warn = m => res.msgs.push(['warn', m]), info = m => res.msgs.push(['info', m]);
    try {
      if (!/\.(xlsx|xlsm|xls|csv)$/i.test(file.name)) { err('Not an Excel or CSV file.'); return res; }
      const buf = await file.arrayBuffer();
      const isCsv = /\.csv$/i.test(file.name);
      const wb = XLSX.read(buf, { type: 'array', raw: isCsv, cellDates: false });
      // A CSV has no sheet names: "Dim_Grade.csv" (or "Dim_Grade (1).csv" from Downloads) is the Dim_Grade sheet.
      if (isCsv) {
        const base = file.name.replace(/\.csv$/i, '').replace(/\s*\(\d+\)$/, '').trim().toLowerCase();
        const tab = MASTER_TABS.find(t => t.toLowerCase() === base);
        if (tab) { wb.Sheets[tab] = wb.Sheets[wb.SheetNames[0]]; wb.SheetNames = [tab]; }
      }
      const masterTabs = wb.SheetNames.filter(x => MASTER_TABS.includes(x));
      if (masterTabs.length) return readMaster(wb, masterTabs, res, err, warn, info);
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw: true });
      for (let i = 0; i < Math.min(20, aoa.length); i++) {
        const h = aoa[i].map(s);
        if (h.includes('Employee Code') && h.includes('Direct Amount')) return readDirect(aoa, i, res, err, warn, info);
        if (h.includes('Employee Code') && h.includes('Item Code') && h.includes('Total Pieces')) return readPcs(aoa, i, res, err, warn, info);
        if (h.includes('LOT_NUMBER') && h.includes('ENTRY_DATE')) return readLots(aoa, i, res, err, warn, info);
      }
      // Not an ERP file: a master list is recognised by its column headings in row 1, whatever the file or sheet is called.
      const found = mastersByColumns(wb, file.name);
      if (found.map.length) {
        const wb2 = { SheetNames: found.map.map(x => x.tab), Sheets: Object.fromEntries(found.map.map(x => [x.tab, wb.Sheets[x.sheet]])) };
        found.map.forEach(x => warn(`Recognised by its columns: sheet "${x.sheet}" is read as ${x.tab} and will replace the stored ${x.tab}. Check this is right before uploading.`));
        return readMaster(wb2, wb2.SheetNames, res, err, warn, info);
      }
      if (found.near) { err(found.near); return res; }
      err('This file was not recognised. Expected the ERP piece-rate report (Item Code, Total Pieces), the direct amount report (Direct Amount), a lot details file (LOT_NUMBER, ENTRY_DATE) or a master list whose row 1 has the master column headings (e.g. an employee list with EMP CODE, EMP NAME, GRADE, Supervisor Emp ID, Unit, Grade Designation, Status).');
    } catch (e) { err('Could not read the file: ' + e.message); }
    return res;
  }

  // "Piece rate salary of 01/09/2026-15/09/2026" in the title rows
  function titleRange(aoa, headerRow) {
    for (let i = 0; i < headerRow; i++) for (const c of aoa[i]) {
      const m = s(c).match(/(\d{2})\/(\d{2})\/(\d{4})\s*-\s*(\d{2})\/(\d{2})\/(\d{4})/);
      if (m) return { from: `${m[3]}-${m[2]}-${m[1]}`, to: `${m[6]}-${m[5]}-${m[4]}` };
    }
    return null;
  }

  function colsOf(header, names, err) {
    const h = header.map(s), out = {};
    for (const nm of names) { out[nm] = h.indexOf(nm); if (out[nm] < 0) err(`Column "${nm}" is missing.`); }
    return out;
  }

  function addEmployee(map, row, c, seen) {
    const e = { code: code(row[c['Employee Code']]), name: s(row[c['Employee Name']]), location: s(row[c.Location]), department: s(row[c.Department]), designation: s(row[c.Designation]).replace(/\s+/g, ' '), seen };
    const cur = map.get(e.code);
    if (!cur || seen >= cur.seen) map.set(e.code, e);
  }

  function readPcs(aoa, hr, res, err, warn, info) {
    res.type = 'pcs';
    const header = aoa[hr].map(s);
    const c = colsOf(header, ['Employee Code', 'Employee Name', 'Location', 'Department', 'Designation', 'Item Code', 'Lot Number', 'Total Pieces', 'Total Rate'], err);
    const dateCols = header.map((h, i) => /^\d{2}\.\d{2}\.\d{4}$/.test(h) ? { i, iso: toIso(h) } : null).filter(Boolean);
    if (!dateCols.length) err('No date columns (like 02.11.2026) found.');
    if (dateCols.some(d => !validIso(d.iso))) err('A date column heading is not a real date.');
    if (res.msgs.some(m => m[0] === 'err')) return res;
    const range = titleRange(aoa, hr);
    const dates = dateCols.map(d => d.iso).sort();
    if (range && (dates[0] < range.from || dates[dates.length - 1] > range.to)) warn(`Date columns go outside the title's period ${dmy(range.from)} to ${dmy(range.to)}.`);
    // the file covers every date of its period (title), or else the date columns
    const covered = range ? datesBetween(range.from, range.to) : datesBetween(dates[0], dates[dates.length - 1]);
    const byMonth = new Map(), emps = new Map();
    let rows = 0, rateFile = 0, rateOut = 0, pcsMismatch = 0, noPieces = 0, badNum = 0, noCode = 0;
    for (let i = hr + 1; i < aoa.length; i++) {
      const r = aoa[i];
      const emp = code(r[c['Employee Code']]);
      if (!emp) { if (dateCols.some(d => s(r[d.i]) !== '')) noCode++; continue; }
      const totalP = n(r[c['Total Pieces']]), totalR = n(r[c['Total Rate']]);
      if (!Number.isFinite(totalP) || !Number.isFinite(totalR)) { badNum++; continue; }
      const day = dateCols.map(d => ({ iso: d.iso, p: n(r[d.i]) })).filter(d => Number.isFinite(d.p) && d.p !== 0);
      const sumP = day.reduce((a, d) => a + d.p, 0);
      rateFile += totalR;
      if (Math.abs(sumP - totalP) > 0.001) pcsMismatch++;
      if (!day.length) { if (totalR !== 0) noPieces++; continue; }
      // amount for each date = pieces that day × (Total Rate ÷ pieces); the last date takes the rounding left over
      const rate = totalR / sumP;
      let left = r2(totalR);
      day.forEach((d, k) => {
        const amt = k === day.length - 1 ? r2(left) : r2(d.p * rate);
        left -= amt;
        rateOut += amt;
        const ym = d.iso.slice(0, 7);
        if (!byMonth.has(ym)) byMonth.set(ym, []);
        byMonth.get(ym).push([d.iso, emp, code(r[c['Item Code']]), s(r[c['Lot Number']]), d.p, amt]);
        rows++;
      });
      addEmployee(emps, r, c, day[day.length - 1].iso);
    }
    if (noCode) err(`${noCode} rows have pieces but no Employee Code.`);
    if (badNum) err(`${badNum} rows have Total Pieces or Total Rate that is not a number.`);
    if (noPieces) warn(`${noPieces} rows have a Total Rate but no pieces on any date. They are left out.`);
    if (pcsMismatch) warn(`${pcsMismatch} rows: the date columns do not add up to Total Pieces. The date columns are used.`);
    finishMonths(res, byMonth, covered, emps);
    info(`${res.rowsTotal.toLocaleString('en-IN')} entries (one per employee, item, lot and date) from ${(aoa.length - hr - 1).toLocaleString('en-IN')} file rows · ${emps.size} employees`);
    info(`Amount ${money(rateOut)} (file Total Rate ${money(rateFile)})${dateCols.length > 1 ? ' · daily amount = pieces × (Total Rate ÷ Total Pieces)' : ''}`);
    return res;
  }

  function readDirect(aoa, hr, res, err, warn, info) {
    res.type = 'direct';
    const header = aoa[hr].map(s);
    const c = colsOf(header, ['Employee Code', 'Employee Name', 'Location', 'Department', 'Designation', 'Direct Amount'], err);
    const range = titleRange(aoa, hr);
    if (!range) err('The period (e.g. "Piece rate salary of 02/11/2026-02/11/2026") was not found in the title rows.');
    else if (!validIso(range.from) || !validIso(range.to) || range.to < range.from) err('The period in the title is not a real date range.');
    else if (range.from.slice(0, 7) !== range.to.slice(0, 7)) err('The period runs across two months. Please export one month (or less) per file.');
    if (res.msgs.some(m => m[0] === 'err')) return res;
    const out = [], emps = new Map();
    let zero = 0, total = 0, bad = 0;
    for (let i = hr + 1; i < aoa.length; i++) {
      const r = aoa[i], emp = code(r[c['Employee Code']]);
      if (!emp) continue;
      const amt = n(r[c['Direct Amount']]);
      if (!Number.isFinite(amt)) { bad++; continue; }
      addEmployee(emps, r, c, range.to);
      if (amt === 0) { zero++; continue; }
      out.push([range.from, range.to, emp, r2(amt)]);
      total += amt;
    }
    if (bad) err(`${bad} rows have a Direct Amount that is not a number.`);
    finishMonths(res, new Map([[range.from.slice(0, 7), out]]), datesBetween(range.from, range.to), emps, range.to);
    info(`${out.length} employees with a direct amount, total ${money(total)} · ${zero} rows with 0 are not stored · period ${dmy(range.from)} to ${dmy(range.to)}`);
    return res;
  }

  function readLots(aoa, hr, res, err, warn, info) {
    res.type = 'lots';
    const c = colsOf(aoa[hr].map(s), LOT_COLS, err);
    if (res.msgs.some(m => m[0] === 'err')) return res;
    const byMonth = new Map();
    let bad = 0;
    for (let i = hr + 1; i < aoa.length; i++) {
      const r = aoa[i], first = s(r[0]);
      if (!first || /^-+$/.test(first) || /rows affected/i.test(first)) continue;   // ERP CSV underline and footer
      const iso = toIso(r[c.ENTRY_DATE]);
      if (!validIso(iso)) { bad++; continue; }
      const row = LOT_COLS.map((k, j) => {
        const v = s(r[c[k]]);
        if (k === 'ENTRY_DATE') return iso;
        if (v.toUpperCase() === 'NULL') return '';
        if (['QTY', 'FULL_QTY', 'HALF_QTY'].includes(k)) { const x = n(v); return Number.isFinite(x) ? x : ''; }
        if (['ACTIVE_FROM', 'ACTIVE_TO'].includes(k)) return toIso(v) || v;
        return v;
      });
      const ym = iso.slice(0, 7);
      if (!byMonth.has(ym)) byMonth.set(ym, []);
      byMonth.get(ym).push(row);
    }
    if (bad) err(`${bad} rows have an ENTRY_DATE that is not a date.`);
    const covered = [...new Set([...byMonth.values()].flat().map(r => r[2]))];
    finishMonths(res, byMonth, covered, new Map());
    info(`${res.rowsTotal.toLocaleString('en-IN')} lot rows · all ${LOT_COLS.length} existing columns kept · entry dates in the file replace the same dates already stored`);
    return res;
  }

  function finishMonths(res, byMonth, covered, emps, to) {
    const months = [...new Set(covered.map(d => d.slice(0, 7)))].sort();
    res.months = months.map(m => ({ month: m, dates: covered.filter(d => d.startsWith(m)).sort(), rows: (byMonth.get(m) || []).length, data: byMonth.get(m) || [], to }));
    res.rowsTotal = res.months.reduce((a, m) => a + m.rows, 0);
    res.employees = [...emps.values()];
    const all = covered.slice().sort();
    res.covers = all.length ? (all.length === 1 ? dmy(all[0]) : `${dmy(all[0])} to ${dmy(all[all.length - 1])}`) : '';
    if (!res.msgs.some(m => m[0] === 'err')) res.ok = true;
    if (!res.rowsTotal && res.ok) res.msgs.push(['warn', 'No rows to store. Uploading will clear the dates this file covers.']);
  }

  // Columns the reports read from each master sheet (by heading). A sheet without them would break the reports.
  const MASTER_NEEDS = {
    'Dim_Employees': ['EMP CODE', 'EMP NAME', 'GRADE', 'Supervisor Emp ID', 'Unit', 'Grade Designation', 'Status'],
    'Dim_Supervisor': ['Emp Code', 'Emp Name', 'Unit', 'PM Emp ID', 'NO of Machines'],
    'Dim_PM': ['Emp ID', 'Name', 'Unit'],
    'Dim_Grade': ['Grade', 'SALARY'],
    'Dim_KPI Mark': ['KPI', 'Mark - Supervisor'],
    'Fact_Left': ['EMP CODE', 'EMP NAME', 'DOL'],
    'Dim_Part Code': ['ITEM CODE', 'SAM'],
  };
  // Same rule as the report engine: the salary is found by GRADE alone (Dim_Grade Grade).
  const squash = v => s(v).replace(/\s+/g, ' ');
  const gradeKey = g => squash(g).toUpperCase();

  // Warn (before anything is sent) when the new sheets differ from the stored ones in ways that change the reports.
  async function compareStored(res, warn) {
    const byName = t => res.sheets.find(x => x.name === t);
    const stored = {};
    const fetchTab = async t => { if (!(t in stored)) { try { stored[t] = await api('/api/masters?tab=' + encodeURIComponent(t)); } catch { stored[t] = null; } } return stored[t]; };
    for (const sh of res.sheets) {
      const old = await fetchTab(sh.name);
      if (!old || !old.header) continue;
      const gone = old.header.filter(h => !sh.header.includes(h)), added = sh.header.filter(h => !old.header.includes(h));
      if (gone.length || added.length) warn(`${sh.name} headings differ from the stored sheet.${gone.length ? ` Not in the file: ${gone.join(', ')}.` : ''}${added.length ? ` New: ${added.join(', ')}.` : ''}`);
      if (old.rows && Math.abs(sh.rows - old.rows.length) > Math.max(20, old.rows.length * 0.2)) warn(`${sh.name}: ${sh.rows} rows in the file, ${old.rows.length} stored now. Check this is the full list.`);
    }
    const emp = byName('Dim_Employees');
    if (!emp) return;
    const g = byName('Dim_Grade') || (await fetchTab('Dim_Grade')) && { header: stored['Dim_Grade'].header, data: stored['Dim_Grade'].rows.map(r => r.values) };
    if (!g || !g.header) return;
    const gi = k => g.header.indexOf(k), ei = k => emp.header.indexOf(k);
    if (gi('Grade') < 0 || ei('GRADE') < 0) return;
    const keys = new Set(g.data.map(r => gradeKey(r[gi('Grade')])));
    const grades = [...new Set(g.data.map(r => s(r[gi('Grade')])))];
    const miss = {};
    let n = 0;
    for (const r of emp.data) {
      if (ei('Status') >= 0 && /left/i.test(s(r[ei('Status')]))) continue;
      const gr = squash(r[ei('GRADE')]);
      if (!keys.has(gradeKey(gr))) { n++; const k = gr || '(blank)'; miss[k] = (miss[k] || 0) + 1; }
    }
    if (n) {
      const top = Object.entries(miss).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([d, c]) => `"${d}" ${c}`).join(', ');
      warn(`${n} active employees have a GRADE with no salary in Dim_Grade, so they get no minimum salary (no met grade, no shortfall). Dim_Grade grades: ${grades.join(', ')}. Not found: ${top}. Add the missing grades on the Masters page if they should have one.`);
    }
  }

  // Which master list each sheet is, from the headings in row 1 (exact names, as the reports read them by name).
  // The list whose required columns are all present wins; with a tie the one with more required columns wins
  // (an employee list also has DOL, but it matches Dim_Employees' 7 columns, not only Fact_Left's 3).
  // near: a message when a sheet has the right headings except for spelling or capitals.
  function mastersByColumns(wb, fileName) {
    const map = [], used = new Set();
    let near = '';
    for (const sheet of wb.SheetNames) {
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1, defval: '', raw: true, range: 0 });
      const head = (aoa[0] || []).map(s).filter(Boolean);
      if (!head.length) continue;
      const up = new Set(head.map(h => squash(h).toUpperCase()));
      let best = null;
      for (const [tab, needs] of Object.entries(MASTER_NEEDS)) {
        if (needs.every(c => head.includes(c))) {
          const leftHint = tab === 'Fact_Left' && /left/i.test(sheet + ' ' + fileName);
          const score = needs.length + (leftHint ? 100 : 0);
          if (!best || score > best.score) best = { tab, score };
        } else if (!near && needs.length >= 3 && needs.every(c => up.has(c.toUpperCase()))) {
          const wrong = needs.filter(c => !head.includes(c));
          near = `Sheet "${sheet}" looks like ${tab}, but ${wrong.length > 1 ? 'these headings are' : 'this heading is'} spelt differently: ${wrong.map(c => `"${c}"`).join(', ')}. The reports read the columns by name, so use exactly these headings.`;
        }
      }
      if (best && !used.has(best.tab)) { used.add(best.tab); map.push({ sheet, tab: best.tab }); }
    }
    return { map, near };
  }

  // A master file may hold all the master sheets or only some; only the sheets in the file are replaced.
  async function readMaster(wb, present, res, err, warn, info) {
    res.type = 'master';
    res.sheets = [];
    for (const t of MASTER_TABS.filter(x => present.includes(x))) {
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[t], { header: 1, defval: '', raw: true });
      let header = (aoa[0] || []).map(s);
      while (header.length && !header[header.length - 1]) header.pop();
      header = header.map((h, i) => { if (h) return h; warn(`${t}: column ${i + 1} has no heading; it is stored as "Column ${i + 1}".`); return `Column ${i + 1}`; });
      if (!header.length) { err(`${t} has no column headings in row 1.`); continue; }
      const dateCol = header.map(h => /(^|\W)(DOJ|DOL|D O J|DATE|EFFECTIVE)(\W|$)/i.test(h));
      const rows = aoa.slice(1).filter(r => r.some(v => s(v) !== '')).map(r => header.map((h, i) => {
        const v = r[i];
        if (dateCol[i] && typeof v === 'number') return toIso(v) || v;
        if (typeof v === 'number') return v;
        const t = s(v);   // a CSV gives text: store plain numbers ("22000") as numbers, keep codes like "0848" as typed
        return /^-?(0|[1-9]\d*)(\.\d+)?$/.test(t) ? Number(t) : t;
      }));
      res.sheets.push({ name: t, header, rows: rows.length, data: rows });
    }
    for (const sh of res.sheets) {
      const lack = (MASTER_NEEDS[sh.name] || []).filter(c => !sh.header.includes(c));
      if (lack.length) err(`${sh.name} is missing column${lack.length > 1 ? 's' : ''} ${lack.map(c => `"${c}"`).join(', ')}. The reports read ${lack.length > 1 ? 'these columns' : 'this column'} by name, so rename the heading in the file to match.`);
    }
    const emp = res.sheets.find(x => x.name === 'Dim_Employees');
    if (emp) {
      const wi = emp.header.findIndex(h => squash(h).toUpperCase() === 'WORKER TYPE');
      if (wi < 0) warn('Dim_Employees has no "Worker Type" column. Worker types come only from this column (Tailors, Sew Ironers, Ironers), so every worker would have no type and the Supervisor KPI would be empty.');
      else {
        // Same rule as the report engine: only Tailors, Sew Ironers and Ironers (case, spaces and a missing "s" forgiven).
        const names = { TAILOR: 'Tailors', TAILORS: 'Tailors', IRONER: 'Ironers', IRONERS: 'Ironers', 'SEW IRONER': 'Sew Ironers', 'SEW IRONERS': 'Sew Ironers', 'SEW OTHER': 'Sew Ironers', 'SEW OTHERS': 'Sew Ironers' };
        const cnt = {}, other = {};
        let blank = 0;
        for (const r of emp.data) { const t = squash(r[wi]); if (!t) { blank++; continue; } const k = names[t.toUpperCase()]; if (k) cnt[k] = (cnt[k] || 0) + 1; else other[t] = (other[t] || 0) + 1; }
        info(`Worker Type: ${['Tailors', 'Sew Ironers', 'Ironers'].map(k => `${k} ${cnt[k] || 0}`).join(' · ')}. Only Tailors count in the Supervisor KPI.`);
        const bad = Object.entries(other);
        if (blank || bad.length) warn(`${blank ? `${blank} blank` : ''}${blank && bad.length ? ' and ' : ''}${bad.length ? bad.map(([t, n]) => `"${t}" ${n}`).join(', ') : ''} in Worker Type: these workers get no type (only Tailors, Sew Ironers or Ironers are used).`);
      }
    }
    await compareStored(res, warn);
    res.rowsTotal = res.sheets.reduce((a, x) => a + x.rows, 0);
    res.covers = `${res.sheets.length} list${res.sheets.length > 1 ? 's' : ''}`;
    const extra = wb.SheetNames.filter(x => !MASTER_TABS.includes(x));
    if (extra.length) info(`Not stored (not used by the reports): ${extra.join(', ')}`);
    info(res.sheets.map(x => `${x.name} ${x.rows}`).join(' · '));
    const kept = MASTER_TABS.filter(t => !present.includes(t));
    info(kept.length
      ? `Only ${present.length === 1 ? 'this sheet is' : 'these sheets are'} replaced: ${res.sheets.map(x => x.name).join(', ')}. The other master sheets stay as they are.`
      : 'Each master sheet replaces the stored one completely. Columns are kept exactly as in the file.');
    if (!res.msgs.some(m => m[0] === 'err')) res.ok = true;
    return res;
  }

  // ---------- page ----------
  async function load() {
    drawFiles();
    try {
      const [d, h] = await Promise.all([api('/api/data-status'), api('/api/uploads')]);
      drawStatus(d);
      if (typeof Archive !== 'undefined') Archive.load();
      table($('historyTbl'), [
        { label: 'When', html: r => esc(when(r.at)) },
        { label: 'File', key: 'file' },
        { label: 'Type', key: 'type' },
        { label: 'Covers', key: 'covers' },
        { label: 'Rows', num: true, text: r => int(r.rows) },
        { label: 'By', key: 'by' },
        { label: 'Status', html: r => r.status === 'done' ? '<span class="pill good">Done</span>' : r.status === 'loading' ? '<span class="pill warn">Loading</span>' : '<span class="pill bad">Failed</span>' },
        { label: 'Detail', key: 'detail' },
      ], h.uploads, { search: 'Search file, type or user', empty: 'No uploads yet' });
    } catch (e) { say(e.message, 'error'); }
  }

  function drawStatus(d) {
    const pct = d.cells / d.cellLimit * 100;
    $('cellMeter').classList.remove('hidden');
    $('cellBar').style.width = Math.min(100, pct).toFixed(1) + '%';
    $('cellBar').style.background = d.cells >= d.cellWarn ? 'var(--bad)' : '';
    $('cellText').textContent = `${int(d.cells)} of ${int(d.cellLimit)} cells used (${pct.toFixed(1)}%)`;
    $('cellNote').textContent = d.cells >= d.cellWarn ? 'The sheet is nearly full – old months need to move to the archive sheet' : 'One tab per month for piece rate, direct amount and lots';
    const order = { pcs: 1, direct: 2, lots: 3, master: 4, other: 5 };
    const rows = d.tabs.slice().sort((a, b) => order[a.type] - order[b.type] || b.month.localeCompare(a.month) || a.tab.localeCompare(b.tab));
    table($('dataStatus'), [
      { label: 'Data', key: 'label' },
      { label: 'Month', text: r => r.month ? monthName(r.month) : '–' },
      { label: 'Google Sheet tab', key: 'tab' },
      { label: 'Rows', num: true, text: r => int(r.rows) },
    ], rows, { empty: 'Nothing uploaded yet' });
  }

  function drawFiles() {
    const el = $('checkList');
    el.innerHTML = files.map((f, i) => `<div class="card check-card file-card${f.msgs.some(m => m[0] === 'err') ? ' bad' : ''}">
        <div class="check-head">
          <div><b>${esc(f.name)}</b> <span class="pill ${f.type && !f.msgs.some(m => m[0] === 'err') ? 'good' : 'bad'}">${f.type ? TYPE_LABEL[f.type] : 'Not recognised'}</span>
            <div class="note small">${f.covers ? 'Covers ' + esc(f.covers) + ' · ' : ''}${int(f.rowsTotal)} rows to store${f.months.length > 1 ? ' · ' + f.months.length + ' months' : ''}</div></div>
          <span class="file-state" id="fs-${i}">${f.state || (f.ok ? 'Ready' : 'Will be skipped')}</span>
        </div>
        <ul class="msgs">${f.msgs.map(([k, m]) => `<li class="${k}">${esc(m)}</li>`).join('')}</ul>
      </div>`).join('');
    const ready = files.filter(f => f.ok);
    $('checkBar').classList.toggle('hidden', !files.length);
    $('checkSummary').textContent = files.length ? `${ready.length} of ${files.length} files ready · ${int(ready.reduce((a, f) => a + f.rowsTotal, 0))} rows` : '';
    $('uploadBtn').disabled = busy || !ready.length;
    $('clearFilesBtn').disabled = busy;
  }

  // Several piece-rate files (e.g. one per day) go up as ONE upload: each upload rewrites the whole month tab in the
  // Google Sheet, so 30 daily files sent one by one hit Google's per-minute limit. Files are taken oldest date first;
  // when two files hold the same date, the later file's rows for that date are kept (as uploading it again would do).
  function combinePcs(list) {
    const pcs = list.filter(f => f.ok && f.type === 'pcs');
    if (pcs.length < 2) return list;
    const first = f => (f.months[0] && f.months[0].dates[0]) || '';
    pcs.sort((a, b) => first(a).localeCompare(first(b)) || a.name.localeCompare(b.name));
    const byMonth = new Map(), owner = new Map(), emps = new Map(), msgs = [];
    for (const f of pcs) {
      const mine = new Set(f.months.flatMap(m => m.dates));
      const taken = [...mine].filter(d => owner.has(d));
      if (taken.length) {
        msgs.push(['warn', `${f.name} repeats ${taken.length === 1 ? dmy(taken[0]) : taken.length + ' dates'} already in ${owner.get(taken[0])}; the rows from ${f.name} are used for ${taken.length === 1 ? 'that date' : 'those dates'}.`]);
        for (const [ym, m] of byMonth) m.data = m.data.filter(r => !mine.has(r[0]));
      }
      for (const m of f.months) {
        const t = byMonth.get(m.month) || { dates: new Set(), data: [] };
        m.dates.forEach(d => { t.dates.add(d); owner.set(d, f.name); });
        t.data.push(...m.data);
        byMonth.set(m.month, t);
      }
      for (const e of f.employees) { const cur = emps.get(e.code); if (!cur || e.seen >= cur.seen) emps.set(e.code, e); }
      f.msgs.filter(m => m[0] === 'warn').forEach(([k, m]) => msgs.push([k, `${f.name}: ${m}`]));
    }
    const res = { name: `${pcs.length} piece-rate files`, size: 0, type: 'pcs', ok: false, msgs: [], months: [], employees: [], rowsTotal: 0, covers: '', parts: pcs.map(f => f.name) };
    const all = [...byMonth.values()].flatMap(t => [...t.dates]).sort();
    const missing = all.length ? datesBetween(all[0], all[all.length - 1]).filter(d => !all.includes(d)) : [];
    res.msgs.push(['info', `Sent together as one upload (much faster than one by one): ${pcs.map(f => f.name).join(', ')}`]);
    if (missing.length) res.msgs.push(['warn', `No file for ${missing.length > 5 ? missing.length + ' dates' : missing.map(dmy).join(', ')} between the first and last date. Nothing is changed for ${missing.length === 1 ? 'that date' : 'those dates'}.`]);
    res.msgs.push(...msgs);
    finishMonths(res, new Map([...byMonth].map(([ym, t]) => [ym, t.data])), all, emps);
    res.msgs.push(['info', `${int(res.rowsTotal)} entries · ${res.employees.length} employees`]);
    return [res, ...list.filter(f => !pcs.includes(f))];
  }

  async function pick(list) {
    if (busy) return;
    const chosen = [...list];
    if (!chosen.length) return;
    say('Reading ' + chosen.length + ' file(s)…');
    try {
      await loadXlsx();
      files = [];
      for (const f of chosen) files.push(await check(f));
      if (files.some(f => f.type === 'master') && state.user.role !== 'admin') files.filter(f => f.type === 'master').forEach(f => { f.ok = false; f.msgs.unshift(['err', 'Only an admin can upload master data.']); });
      files = combinePcs(files);
      say('');
    } catch (e) { say(e.message, 'error'); }
    drawFiles();
  }

  async function uploadAll() {
    if (busy) return;
    busy = true;
    window.addEventListener('beforeunload', stopLeave);
    drawFiles();
    let done = 0, failed = 0;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (!f.ok) continue;
      const st = $('fs-' + i);
      let id = null;
      try {
        st.textContent = 'Preparing…';
        const begin = f.type === 'master'
          ? { type: 'master', fileName: f.name, sheets: f.sheets.map(x => ({ name: x.name, header: x.header, rows: x.rows })) }
          : { type: f.type, fileName: f.name, months: f.months.map(m => ({ month: m.month, dates: m.dates, rows: m.rows, to: m.to })) };
        const b = await api('/api/upload/begin', begin);
        id = b.id;
        const parts = f.type === 'master' ? f.sheets.map(x => ({ title: x.name, data: x.data })) : f.months.map(m => ({ title: b.parts.find(p => p.title.endsWith(m.month.replace('-', '_'))).title, data: m.data }));
        const total = parts.reduce((a, p) => a + p.data.length, 0);
        let sent = 0;
        for (const p of parts) {
          for (let k = 0; k < p.data.length; k += CHUNK) {
            await api('/api/upload/rows', { id, title: p.title, rows: p.data.slice(k, k + CHUNK) });
            sent += Math.min(CHUNK, p.data.length - k);
            st.textContent = `Sending ${Math.round(sent / Math.max(1, total) * 100)}%`;
          }
        }
        st.textContent = 'Checking…';
        const fin = await api('/api/upload/finish', { id, employees: f.employees });
        f.state = st.innerHTML = `<span class="pill good">Saved ${int(fin.rows)} rows</span>`;
        f.ok = false;   // not again
        done++;
        if (typeof Reports !== 'undefined') Reports.reset();   // reports read the new data next time
        if (typeof Wip !== 'undefined') Wip.reset();
      } catch (e) {
        failed++;
        f.state = st.innerHTML = `<span class="pill bad">Failed</span> ${esc(e.message)}`;
        if (id) { try { await api('/api/upload/cancel', { id, reason: e.message }); } catch {} }
      }
    }
    busy = false;
    window.removeEventListener('beforeunload', stopLeave);
    $('uploadBtn').disabled = true;
    $('clearFilesBtn').disabled = false;
    say(failed ? `${done} file(s) saved, ${failed} failed. Nothing was changed for the failed files.` : `${done} file(s) saved.`, failed ? 'error' : 'ok');
    load();
  }

  function stopLeave(e) { e.preventDefault(); e.returnValue = ''; }

  // events
  $('fileInput').addEventListener('change', e => { pick(e.target.files); e.target.value = ''; });
  const dz = $('dropzone');
  dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('drag'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
  dz.addEventListener('drop', e => { e.preventDefault(); dz.classList.remove('drag'); pick(e.dataTransfer.files); });
  dz.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('fileInput').click(); } });
  $('uploadBtn').addEventListener('click', uploadAll);
  $('clearFilesBtn').addEventListener('click', () => { files = []; drawFiles(); say(''); });

  return { load, busy: () => busy, loadXlsx };
})();
