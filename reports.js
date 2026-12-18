// Report pages: Summary, Supervisor KPI, Tailor detail, Data checks and How it's calculated.
// All numbers come from /api/report (and /api/checks), which already limits PM and Supervisor logins
// to their own teams. Each report is compared with the previous period of the same length.
const Reports = (() => {
  const routes = ['summary', 'workers', 'kpi', 'checks', 'calc'];
  const checksCache = new Map();   // period -> data checks
  let rep = null, prev = null, route = 'summary', firstLoad = true, loading = null;
  const cache = new Map();   // query string -> report (cleared on reload)

  const money = n => n === null || n === undefined ? '–' : '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
  const pct = n => n === null || n === undefined || isNaN(n) ? '–' : (Math.round(n * 10) / 10).toFixed(1) + '%';
  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const longDate = iso => { const d = new Date(iso + 'T00:00:00'); return `${DAY[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`; };
  const shortDate = iso => { const d = new Date(iso + 'T00:00:00'); return `${d.getDate()} ${MON[d.getMonth()]}`; };
  const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const dayDiff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
  const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const rangeLabel = (a, b) => a === b ? `${shortDate(a)} ${a.slice(0, 4)}` : `${shortDate(a)} – ${shortDate(b)} ${b.slice(0, 4)}`;
  const opts = (list, all = 'All') => `<option value="">${all}</option>` + list.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
  // Fixed colour per KPI (colour follows the KPI, never its position).
  const KPI_COLOR = { 'Machine Utilisation': '--s1', 'Attrition Rate': '--s2', 'Tailors Met Grade': '--s3', 'Line Efficiency': '--s4', 'Attendance': '--s5' };
  const KPI_SHORT = { 'Machine Utilisation': 'Machine util.', 'Attendance': 'Attendance', 'Attrition Rate': 'Retention', 'Line Efficiency': 'Line eff.', 'Tailors Met Grade': 'Met grade' };

  const role = () => state.user.role;
  const filters = () => {
    const f = { period: $('fPeriod').value, unit: $('fUnit').value, pm: $('fPm').value, sup: $('fSup').value, wtype: $('fWtype').value };
    if (f.period === 'custom') { f.from = $('fFrom').value; f.to = $('fTo').value; }
    return f;
  };
  const query = f => {
    const q = { ...f };
    if (q.period === 'custom') delete q.period; else { delete q.from; delete q.to; }
    return new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  };

  function show(r) {
    route = r;
    // PM logins see only their own PM; supervisor logins only their own team - hide filters that cannot change anything.
    $('fSupWrap').classList.toggle('hidden', role() === 'supervisor' || r === 'checks');
    $('fPmWrap').classList.toggle('hidden', role() === 'pm' || role() === 'supervisor' || r === 'checks');
    $('fUnitWrap').classList.toggle('hidden', r === 'checks');
    $('fWtypeWrap').classList.toggle('hidden', ['kpi', 'checks'].includes(r));
    $('clearFilters').classList.toggle('hidden', r === 'checks');
    if (rep) draw(); else load();
  }

  async function load() {
    const f = filters();
    if (firstLoad) f.wtype = 'Tailors';
    const qs = query(f);
    const my = loading = qs;
    if (!cache.has(qs)) {
      $('repNote').textContent = 'Loading report…';
      $('repNote').className = 'note small';
      try { cache.set(qs, await api('/api/report' + (qs ? '?' + qs : ''))); }
      catch (err) { if (my === loading) { $('repNote').textContent = ''; say(err.message, 'error'); } return; }
    }
    if (my !== loading) return;   // a newer filter change is on its way
    rep = cache.get(qs);
    prev = null;
    fillFilters(f);
    firstLoad = false;
    draw();
    loadPrev(my);
  }

  // ---------- previous period (same length, just before) ----------
  function prevRange(p) {
    const m = p.key.match(/^(\d{4})-(\d{2})-(H1|H2|M)$/);
    if (!m) { const n = dayDiff(p.from, p.to) + 1, to = addDays(p.from, -1); return { from: addDays(to, -(n - 1)), to }; }
    const y = +m[1], mo = +m[2], ym = `${m[1]}-${m[2]}`;
    if (m[3] === 'H2') return { from: `${ym}-01`, to: `${ym}-15` };
    const [py, pm] = mo === 1 ? [y - 1, 12] : [y, mo - 1], pym = `${py}-${String(pm).padStart(2, '0')}`, d = dim(py, pm);
    return m[3] === 'H1' ? { from: `${pym}-16`, to: `${pym}-${d}` } : { from: `${pym}-01`, to: `${pym}-${d}` };
  }

  async function loadPrev(my) {
    if (!rep.period) return;
    const r = prevRange(rep.period), f = filters();
    const qs = query({ ...f, period: 'custom', from: r.from, to: r.to });
    try { if (!cache.has(qs)) cache.set(qs, await api('/api/report?' + qs)); } catch { return; }
    if (my !== loading) return;
    prev = cache.get(qs);
    if (['summary', 'kpi'].includes(route)) draw();
  }
  const hasPrev = () => !!(prev && prev.covers);

  // Change chip: money and counts as % change, percentages as points. goodUp=false when a rise is bad.
  function delta(cur, old, kind = 'rel', goodUp = true) {
    if (!prev) return '<span class="delta wait">…</span>';
    if (!hasPrev() || cur === null || cur === undefined || old === null || old === undefined || isNaN(cur) || isNaN(old)) return '<span class="delta none">no earlier data</span>';
    const d = kind === 'pp' ? cur - old : old ? (cur - old) / Math.abs(old) * 100 : null;
    if (d === null) return '<span class="delta none">new</span>';
    if (Math.abs(d) < 0.05) return '<span class="delta flat">● no change</span>';
    const up = d > 0, good = up === goodUp;
    return `<span class="delta ${good ? 'good' : 'bad'}">${up ? '▲' : '▼'} ${Math.abs(d).toFixed(1)}${kind === 'pp' ? ' pts' : '%'}</span>`;
  }

  function fillFilters(f) {
    const m = rep.meta;
    $('fPeriod').innerHTML = rep.periods.map(p => `<option value="${p.key}">${esc(p.label)}</option>`).join('') +
      (rep.periods.length ? '<option value="custom">Date range (From – To)</option>' : '<option value="">No data yet</option>');
    if (rep.period) {
      $('fPeriod').value = rep.period.key;
      // the date boxes always show the dates of the period on screen
      $('fFrom').value = rep.period.from; $('fTo').value = rep.period.to;
      $('fApply').disabled = true;
    }
    $('fUnit').innerHTML = opts(m.units.map(u => [u, u]));
    $('fUnit').value = m.units.includes(f.unit) ? f.unit : '';
    $('fPm').innerHTML = opts(m.pms.map(p => [p.code, `${p.name}${p.unit ? ' (' + p.unit + ')' : ''}`]));
    $('fPm').value = m.pms.some(p => p.code === f.pm) ? f.pm : '';
    $('fWtype').innerHTML = opts(m.wtypes.map(w => [w, w]), 'All types');
    $('fWtype').value = m.wtypes.includes(f.wtype) ? f.wtype : '';
    fillSup(f.sup);
  }

  function fillSup(keep) {
    const unit = $('fUnit').value, pm = $('fPm').value;
    const list = rep.meta.sups.filter(s => (!unit || s.unit === unit) && (!pm || s.pm === pm));
    $('fSup').innerHTML = opts(list.map(s => [s.code, `${s.name}${s.unit ? ' (' + s.unit + ')' : ''}`]));
    $('fSup').value = list.some(s => s.code === keep) ? keep : '';
  }

  $('fPeriod').addEventListener('change', () => {
    if ($('fPeriod').value === 'custom') { $('fFrom').focus(); $('fApply').disabled = false; return; }   // wait for Apply dates
    load();
  });
  // Changing a date turns the period into that exact range; the report reloads on Apply dates (or Enter).
  ['fFrom', 'fTo'].forEach(id => {
    $(id).addEventListener('input', () => { if ($('fPeriod').querySelector('option[value=custom]')) $('fPeriod').value = 'custom'; $('fApply').disabled = false; });
    $(id).addEventListener('keydown', e => { if (e.key === 'Enter') $('fApply').click(); });
  });
  $('fApply').addEventListener('click', () => {
    const a = $('fFrom').value, b = $('fTo').value;
    if (!a || !b) return say('Pick both dates.', 'error');
    if (a > b) return say('The From date must be on or before the To date.', 'error');
    if (dayDiff(a, b) + 1 > 92) return say('Pick a range of 92 days or less.', 'error');
    say('');
    load();
  });
  ['fUnit', 'fPm', 'fSup', 'fWtype'].forEach(id => $(id).addEventListener('change', () => {
    if (id === 'fUnit' || id === 'fPm') fillSup($('fSup').value);
    load();
  }));
  $('clearFilters').addEventListener('click', () => { ['fUnit', 'fPm', 'fSup', 'fWtype'].forEach(id => { $(id).value = ''; }); fillSup(''); load(); });

  function setFilter(changes) {
    for (const [id, v] of Object.entries(changes)) $(id).value = v;
    fillSup(changes.fSup !== undefined ? changes.fSup : $('fSup').value);
    if (changes.fSup !== undefined) $('fSup').value = changes.fSup;
    load();
  }

  // ---------- notes above the report ----------
  function notes() {
    const out = [];
    if (!rep.period) out.push('No piece-rate or direct amount data is uploaded yet.');
    else if (rep.covers && rep.covers.days < rep.period.days) {
      out.push(`Data is loaded for ${rep.covers.days} of ${rep.period.days} days in this period (${shortDate(rep.covers.from)} to ${shortDate(rep.covers.to)}). ` +
        `The minimum salary is for the whole period, so shortfalls look bigger until every day is uploaded.`);
    } else if (!rep.covers) out.push('No earnings in this period.');
    if (!rep.hasMasters) out.push('Master Data Sheet is not uploaded yet, so supervisors, PMs and grades are blank.');
    const missing = rep.emps.filter(e => !e.inMaster);
    if (missing.length && !['pm', 'supervisor'].includes(role())) {
      out.push(`${int(missing.length)} workers (${money(missing.reduce((a, e) => a + e.total, 0))}) are not in Dim_Employees, so they have no supervisor, PM or grade. They are shown as "(no supervisor)".`);
    }
    if (rep.samVisible && !rep.samOn && ['summary', 'workers', 'kpi'].includes(route)) out.push('SAM efficiency is hidden from PMs and supervisors until it is switched on in Settings.');
    $('repNote').textContent = out.join(' ');
    $('repNote').className = out.length ? 'status' : 'note small';
  }

  function compareNote(el) {
    if (!rep.period) { el.textContent = ''; return; }
    const r = prevRange(rep.period);
    el.innerHTML = `<b>${esc(rep.period.label)}</b> compared with <b>${esc(rangeLabel(r.from, r.to))}</b>` +
      (prev && !hasPrev() ? ' <span class="note">(no data uploaded for that period)</span>' : !prev ? ' <span class="note">(loading…)</span>' : '');
  }

  function draw() {
    if (!rep) return;
    if (route === 'checks') return loadChecks();
    notes();
    if (route === 'summary') drawSummary();
    else if (route === 'workers') drawWorkers();
    else if (route === 'kpi') drawKpi();
    else if (route === 'calc') renderCalcPage($('calcBody'), { rep, money, pct, int, esc, wip: typeof Wip !== 'undefined' ? Wip.example() : null });
  }

  const tile = (k, v, d, s, color) => `<div class="tile" style="--tile:var(${color})"><div class="k">${k}</div><div class="v">${v}</div><div class="d">${d}</div><div class="s">${s}</div></div>`;

  // ---------- supervisor KPI ----------
  const kpiOf = (r, name) => r.kpis.find(x => x.kpi === name) || { value: null, points: null, weight: 0 };
  const ratio = r => r.maxScore ? r.score / r.maxScore * 100 : null;
  // How much of each KPI was achieved, 0..1 (attrition: the share that stayed).
  const achieved = (r, name) => { const x = kpiOf(r, name); return x.value === null ? null : name === 'Attrition Rate' ? 1 - x.value : Math.min(1, x.value); };
  const avg = list => { const v = list.filter(x => x !== null && x !== undefined && !isNaN(x)); return v.length ? v.reduce((a, x) => a + x, 0) / v.length : null; };
  const x100 = v => v === null ? null : v * 100;

  function drawKpi() {
    const w = rep.weights || {}, list = rep.kpi || [];
    const names = ['Machine Utilisation', 'Attendance', 'Attrition Rate', 'Line Efficiency', 'Tailors Met Grade'].filter(n => list.some(r => r.kpis.some(k => k.kpi === n)));
    const wp = n => Math.round((w[n] || 0) * 100) + '%';
    const prevList = hasPrev() ? prev.kpi || [] : [];
    const prevBySup = new Map(prevList.map(r => [r.sup, r]));
    compareNote($('kpiCmp'));

    // tiles
    const avgRatio = avg(list.map(ratio)), prevRatio = prevList.length ? avg(prevList.map(ratio)) : null;
    const avgOf = (l, n) => x100(avg(l.map(r => achieved(r, n))));
    const top = list[0];
    const weak = list.filter(r => (ratio(r) ?? 100) < 50).length;
    $('kpiTiles').innerHTML = [
      tile('Average score', pct(avgRatio), delta(avgRatio, prevRatio, 'pp'), `of the maximum available · ${int(list.length)} supervisors`, '--s3'),
      tile('Top supervisor', top ? esc(top.supName) : '–', top ? `<span class="delta good">${pct(ratio(top))}</span>` : '', top ? `${top.score} of ${top.maxScore} points · ${esc(top.unit)}` : '', '--s2'),
      tile('Needs attention', int(weak), '', 'supervisors below 50% of the maximum', '--st-crit'),
      tile('Machine utilisation', pct(avgOf(list, 'Machine Utilisation')), delta(avgOf(list, 'Machine Utilisation'), prevList.length ? avgOf(prevList, 'Machine Utilisation') : null, 'pp'), 'average across supervisors', '--s1'),
      tile('Tailors met grade', pct(avgOf(list, 'Tailors Met Grade')), delta(avgOf(list, 'Tailors Met Grade'), prevList.length ? avgOf(prevList, 'Tailors Met Grade') : null, 'pp'), 'average across supervisors', '--s5'),
    ].join('');

    const toTailors = r => { go('workers'); setFilter({ fSup: r.sup, fWtype: 'Tailors' }); };
    const cellText = (r, n) => {
      const x = kpiOf(r, n);
      if (n === 'Attrition Rate') return `${pct((1 - x.value) * 100)}<small>${r.left} left</small>`;
      return pct(x.value * 100);
    };
    Charts.heat($('kpiHeat'), {
      rows: list, onClick: toTailors, empty: 'No tailors in this selection',
      rowHead: [
        { label: '#', num: true, html: r => String(list.indexOf(r) + 1) },
        { label: 'Supervisor', html: r => `<b>${esc(r.supName)}</b><small>${esc(r.unit)}${r.pmName ? ' · ' + esc(r.pmName) : ''}</small>` },
      ],
      cells: names.map(n => ({ label: `${KPI_SHORT[n]}<small>${wp(n)}</small>`, value: r => achieved(r, n), text: r => cellText(r, n), empty: n === 'Attendance' ? 'Pending' : '–' })),
      tail: [
        { label: 'Score', html: r => `<div class="scorebar"><i style="width:${Math.min(100, ratio(r) || 0)}%"></i></div><b>${r.score}</b> <span class="note">/ ${r.maxScore}</span>` },
        { label: '% of max', num: true, html: r => `<b>${pct(ratio(r))}</b>` },
        { label: 'vs previous', num: true, html: r => { const p = prevBySup.get(r.sup); return delta(ratio(r), p ? ratio(p) : null, 'pp'); } },
      ],
    });

    const scored = names.filter(n => (w[n] || 0) > 0 && list.some(r => kpiOf(r, n).points !== null));
    const maxScore = Math.max(0, ...list.map(r => r.maxScore));
    Charts.bars($('chKpi'), {
      orient: 'h', rows: list, cat: r => r.supName, catLabel: 'Supervisor', max: maxScore || 100, fmt: v => v === null || v === undefined ? '–' : (+v).toFixed(1),
      series: scored.map(n => ({ label: `${n} (${wp(n)})`, color: css(KPI_COLOR[n]), value: r => kpiOf(r, n).points || 0 })),
      marker: hasPrev() ? { label: 'Previous score', value: r => { const p = prevBySup.get(r.sup); return p ? p.score : null; } } : null,
      tipExtra: r => [{ value: `${r.score} / ${r.maxScore}`, label: 'score' }, { value: r.unit, label: 'unit' }],
      onClick: toTailors,
    });

    const bands = [['85% and above', 85, 1e9, '--st-good'], ['70–85%', 70, 85, '--band-mid'], ['50–70%', 50, 70, '--st-warn'], ['Below 50%', -1, 50, '--st-crit']]
      .map(([label, lo, hi, color]) => ({ label, color, n: list.filter(r => ratio(r) !== null && ratio(r) >= lo && ratio(r) < hi).length, np: prevList.filter(r => ratio(r) !== null && ratio(r) >= lo && ratio(r) < hi).length }));
    Charts.bars($('chBands'), {
      orient: 'v', rows: bands, height: 240, labelEvery: 1, valueLabels: true, fmt: int, cat: b => b.label, catLabel: 'Score band', stackTotal: false,
      max: Math.max(4, Math.ceil(Math.max(...bands.map(x => Math.max(x.n, x.np))) / 4) * 4), tickFmt: v => String(Math.round(v)),
      series: bands.map(b => ({ label: b.label, color: css(b.color), value: r => r === b ? r.n : 0 })),
      marker: hasPrev() ? { label: 'Previous period', value: b => b.np } : null,
    });

    const byPm = new Map();
    for (const r of list) { if (!byPm.has(r.pm)) byPm.set(r.pm, { pm: r.pm, pmName: r.pmName || '(not linked to a PM)', rows: [] }); byPm.get(r.pm).rows.push(r); }
    const pmRows = [...byPm.values()].map(g => ({ ...g, ratio: avg(g.rows.map(ratio)) })).sort((a, b) => (b.ratio ?? 0) - (a.ratio ?? 0));
    $('kpiPmCard').classList.toggle('hidden', pmRows.length < 2);
    if (pmRows.length > 1) Charts.heat($('kpiPmHeat'), {
      rows: pmRows, onClick: g => { if (g.pm) { go('summary'); setFilter({ fPm: g.pm, fSup: '' }); } },
      rowHead: [{ label: 'PM', html: g => `<b>${esc(g.pmName)}</b><small>${g.rows.length} supervisors</small>` }],
      cells: names.filter(n => n !== 'Attendance').map(n => ({ label: KPI_SHORT[n], value: g => avg(g.rows.map(r => achieved(r, n))), text: g => pct(x100(avg(g.rows.map(r => achieved(r, n))))) })),
      tail: [{ label: 'Avg % of max', num: true, html: g => `<b>${pct(g.ratio)}</b>` }],
    });

    $('kpiNote').innerHTML = `Weights from Dim_KPI Mark: ${Object.entries(w).map(([k, v]) => `${esc(k)} ${Math.round(v * 100)}%`).join(' · ')}. ` +
      'Tailors only. A score counts only the KPIs that have data, so each score is shown with the most it could reach. Retention = 1 − attrition rate. ' +
      '<b>Attendance</b> waits for attendance data.' + (names.includes('Line Efficiency') && !(w['Line Efficiency'] || 0) ? ' <b>Line Efficiency</b> (SAM) is shown, but its weight in Dim_KPI Mark is 0%, so it adds no points.' : '') +
      ' See How it\'s calculated for each formula.';
    const kc = (name, extra) => ({
      label: `${name} (${wp(name)})`, num: true,
      html: r => { const x = kpiOf(r, name); return x.value === null ? '<span class="pill muted">' + (name === 'Attendance' ? 'Pending' : '–') + '</span>' : `${pct(x.value * 100)}${extra ? extra(r) : ''} · <b>${x.points}</b>`; },
      text: r => { const x = kpiOf(r, name); return x.points === null ? '' : String(x.points); }, csv: r => kpiOf(r, name).points,
    });
    table($('tblKpi'), [
      { label: 'Supervisor', key: 'supName' },
      { label: 'Unit', key: 'unit' },
      { label: 'PM', key: 'pmName' },
      { label: 'Tailors', key: 'workers', num: true },
      { label: 'Machines', key: 'machines', num: true },
      { label: 'Avg tailors/day', key: 'avgActive', num: true },
      ...names.map(n => kc(n, n === 'Attrition Rate' ? r => ` <span class="note">(${r.left} left)</span>` : null)),
      { label: 'Score', key: 'score', num: true, html: r => `<b>${r.score}</b> <span class="note">/ ${r.maxScore}</span>`, csv: r => r.score },
      { label: 'Max available', key: 'maxScore', num: true },
    ], list, { reset: true, search: 'Search supervisor', exportName: 'Supervisor KPI', empty: 'No tailors in this selection' });
  }

  // ---------- data checks ----------
  async function loadChecks() {
    let period = $('fPeriod').value || (rep.period ? rep.period.key : '');
    if (period === 'custom') period = ($('fFrom').value || '').slice(0, 7) + '-M';
    $('repNote').textContent = 'Loading checks…'; $('repNote').className = 'note small';
    try {
      if (!checksCache.has(period)) checksCache.set(period, await api('/api/checks' + (period ? '?period=' + encodeURIComponent(period) : '')));
    } catch (err) { $('repNote').textContent = ''; return say(err.message, 'error'); }
    if (route !== 'checks') return;
    const c = checksCache.get(period);
    $('repNote').textContent = c.hasMasters ? '' : 'Master Data Sheet is not uploaded yet.';
    $('repNote').className = c.hasMasters ? 'note small' : 'status';
    const month = c.period ? c.period.label.replace(/ \(.*\)$/, '') : '';
    const sec = (id, title, note, n) => `<div class="card"><h2>${title} <span class="pill ${n ? 'bad' : 'good'}">${int(n)}</span></h2><p class="note">${note}</p><div id="ck-${id}"></div></div>`;
    $('checksBody').innerHTML =
      sec('emps', 'Workers not in Dim_Employees', `Paid in ${esc(c.period ? c.period.label : 'this period')} but missing from Dim_Employees, so they have no unit, supervisor, PM or grade. Add them on the Masters page (Dim_Employees).`, c.notInMaster.length) +
      sec('sup', 'Supervisor code missing', 'Employees in Dim_Employees whose Supervisor Emp ID is not in Dim_Supervisor. Their earnings have no PM.', c.missingSup.length) +
      sec('grade', 'Grade not found', 'Employees whose GRADE has no SALARY in Dim_Grade (the salary follows the Grade only). They show "No grade" in the grade check. Add the grade on the Masters page (Dim_Grade).', c.noGrade.length) +
      sec('wtype', 'Worker Type missing', 'Active employees in Dim_Employees whose Worker Type is blank or not Tailors, Sew Ironers or Ironers. They have no worker type, so they appear only under "All types" and are not in the Supervisor KPI. Fix them on the Masters page (Dim_Employees) or in the next upload.', (c.noType || []).length) +
      sec('gradeRows', 'Dim_Grade rows not used', 'Salary rows with no SALARY, an Effective From that is not a date (use dd/mm/yyyy), or a second salary for the same Grade and date. Fix them on the Masters page (Dim_Grade).', (c.badGrades || []).length) +
      sec('items', 'Item codes with no SAM', `Item codes used in the ${esc(month)} piece-rate data that are missing from Dim_Part Code or have a blank SAM there. Their earnings still count, but their pieces are left out of SAM efficiency (and WIP cannot place a missing code in a process stage). Fill in the SAM on the Masters page (Dim_Part Code).`, c.items.length) +
      '<p class="note small">Lots in the piece-rate data that are missing from the lot details are listed on the WIP page.</p>';
    const t = (id, cols, rows, name) => table($('ck-' + id), cols, rows, { reset: true, exportName: name, search: rows.length > 10 ? 'Search' : '', empty: 'Nothing to fix' });
    t('emps', [{ label: 'Emp code', key: 'emp' }, { label: 'Name', key: 'name' }, { label: 'Designation', key: 'desig' }, { label: 'Days', key: 'days', num: true },
      { label: 'Earnings', key: 'earnings', num: true, text: r => money(r.earnings), csv: r => r.earnings }, { label: 'First entry', key: 'from' }, { label: 'Last entry', key: 'to' }], c.notInMaster, 'Workers not in Dim_Employees');
    t('sup', [{ label: 'Emp code', key: 'emp' }, { label: 'Name', key: 'name' }, { label: 'Unit', key: 'unit' }, { label: 'Supervisor Emp ID', key: 'sup' }, { label: 'Status', key: 'status' }], c.missingSup, 'Supervisor code missing');
    t('grade', [{ label: 'Emp code', key: 'emp' }, { label: 'Name', key: 'name' }, { label: 'Grade Designation', key: 'gradeDesig' }, { label: 'Grade', key: 'grade' }, { label: 'Unit', key: 'unit' }, { label: 'Status', key: 'status' }], c.noGrade, 'Grade not found');
    t('wtype', [{ label: 'Emp code', key: 'emp' }, { label: 'Name', key: 'name' }, { label: 'Worker Type now', key: 'wtypeRaw' }, { label: 'Unit', key: 'unit' }, { label: 'Status', key: 'status' }], c.noType || [], 'Worker Type missing');
    t('gradeRows', [{ label: 'Designation', key: 'designation' }, { label: 'Grade', key: 'grade' }, { label: 'SALARY', key: 'salary' }, { label: 'Effective From', key: 'from' }, { label: 'Problem', key: 'why' }], c.badGrades || [], 'Dim_Grade rows not used');
    t('items', [{ label: 'Item code', key: 'item' }, { label: 'Problem', key: 'issue' }, { label: 'Rows', key: 'rows', num: true }, { label: 'Pieces', key: 'pieces', num: true, text: r => int(r.pieces), csv: r => r.pieces },
      { label: 'Amount', key: 'amount', num: true, text: r => money(r.amount), csv: r => r.amount }], c.items, 'Item codes with no SAM');
  }

  // ---------- summary ----------
  const totals = list => list.reduce((a, t) => ({
    prod: a.prod + t.prod, staff: a.staff + t.staff, total: a.total + t.total, graded: a.graded + (t.met !== null), met: a.met + (t.met === true), short: a.short + (t.shortfall || 0),
    earned: a.earned + (t.earnedMin || 0), avail: a.avail + (t.availMin || 0), noSam: a.noSam + (t.samMissingPcs || 0), pieces: a.pieces + t.pieces, workers: a.workers + 1,
  }), { prod: 0, staff: 0, total: 0, graded: 0, met: 0, short: 0, earned: 0, avail: 0, noSam: 0, pieces: 0, workers: 0 });
  const metPct = t => t.graded ? t.met / t.graded * 100 : null;
  const effPct = t => t.avail ? t.earned / t.avail * 100 : null;

  function groupCols(prevMap, keyOf) {
    const cols = [
      { label: 'Workers', key: 'workers', num: true },
      { label: 'Production', key: 'prod', num: true, text: r => money(r.prod), csv: r => r.prod },
      { label: 'Staff work', key: 'staff', num: true, text: r => money(r.staff), csv: r => r.staff },
      { label: 'Total earnings', key: 'total', num: true, text: r => money(r.total), csv: r => r.total },
      { label: 'vs previous', num: true, html: r => { const p = prevMap.get(keyOf(r)); return delta(r.total, p ? p.total : null); }, text: () => '', csv: r => { const p = prevMap.get(keyOf(r)); return p ? p.total : ''; } },
      { label: 'Met grade', key: 'metPct', num: true, html: r => r.metPct === null ? '–' : `${pct(r.metPct)} <span class="note">(${r.met}/${r.graded})</span>`, csv: r => r.metPct },
      { label: 'Shortfall', key: 'shortfall', num: true, text: r => money(r.shortfall), csv: r => r.shortfall },
    ];
    if (rep.samVisible) cols.push({ label: 'SAM efficiency', key: 'eff', num: true, text: r => r.eff === null || r.eff === undefined ? '–' : pct(r.eff), csv: r => r.eff });
    return cols;
  }

  function drillPm(r) { if (r.pm) setFilter({ fPm: r.pm, fSup: '' }); }
  function drillSup(r) { if (r.sup) { go('workers'); setFilter({ fSup: r.sup }); } }

  // Real supervisors and PMs only: the "(no PM)" / "(no supervisor)" groups hold workers who cannot be linked
  // (not in Dim_Employees, or their supervisor is not in Dim_Supervisor) and are not counted as a PM or supervisor.
  const linkedPm = p => p.pm && !/^\(/.test(p.pmName || '');
  const linkedSup = s => s.sup && !/^\(/.test(s.supName || '');
  function workersNote(all) {
    const loose = all.filter(t => !t.pm || !t.pmName).length;
    return `${rep.sups.filter(linkedSup).length} supervisors · ${rep.pms.filter(linkedPm).length} PMs` + (loose ? ` · ${int(loose)} not linked to a PM (see Data checks)` : '');
  }

  function drawSummary() {
    const f = filters(), all = rep.emps;
    const tot = totals(all), pt = hasPrev() ? totals(prev.emps) : null;
    const P = fn => pt ? fn(pt) : null;
    compareNote($('cmpNote'));
    $('tiles').innerHTML = [
      tile('Total earnings', money(tot.total), delta(tot.total, P(t => t.total)), `Production ${money(tot.prod)} · Staff work ${money(tot.staff)}`, '--s1'),
      tile('Workers', int(all.length), delta(all.length, P(t => t.workers)), workersNote(all), '--s3'),
      tile('Earnings per worker', money(all.length ? tot.total / all.length : null), delta(all.length ? tot.total / all.length : null, P(t => t.workers ? t.total / t.workers : null)), 'Average for the period', '--s5'),
      tile('Met grade', pct(metPct(tot)), delta(metPct(tot), P(metPct), 'pp'), `${int(tot.met)} of ${int(tot.graded)} with a grade`, '--s2'),
      tile('Total shortfall', money(tot.short), delta(tot.short, P(t => t.short), 'rel', false), 'Below minimum salary for the period', '--st-crit'),
      ...(rep.samVisible ? [tile('SAM efficiency', pct(effPct(tot)), delta(effPct(tot), P(effPct), 'pp'), tot.noSam ? `${pct(tot.noSam / tot.pieces * 100)} of pieces have no SAM` : 'Earned ÷ available minutes', '--s4')] : []),
    ].join('');

    const pmName = f.pm ? (rep.meta.pms.find(p => p.code === f.pm) || {}).name : '';
    const supName = f.sup ? (rep.meta.sups.find(s => s.code === f.sup) || {}).name : '';
    const top = role() === 'pm' ? 'My supervisors' : role() === 'supervisor' ? 'My team' : 'All PMs';
    $('crumbs').innerHTML = `<a data-c="all">${top}</a>${pmName ? ` › <a data-c="pm">${esc(pmName)}</a>` : ''}${supName ? ` › ${esc(supName)} · <a data-c="workers">see tailors</a>` : ''}`;
    $('crumbs').querySelectorAll('a').forEach(a => a.onclick = () => {
      if (a.dataset.c === 'all') setFilter({ fPm: '', fSup: '' });
      else if (a.dataset.c === 'pm') setFilter({ fSup: '' });
      else go('workers');
    });

    const prevPm = new Map(hasPrev() ? prev.pms.map(p => [p.pm, p]) : []), prevSup = new Map(hasPrev() ? prev.sups.map(s => [s.sup, s]) : []);
    charts(f, prevPm, prevSup);
    const showPm = !['pm', 'supervisor'].includes(role());
    $('pmBlock').classList.toggle('hidden', !showPm);
    if (showPm) table($('tblPm'), [{ label: 'PM', key: 'pmName' }, { label: 'Unit', key: 'unit' }, { label: 'Supervisors', key: 'supervisors', num: true }].concat(groupCols(prevPm, r => r.pm)), rep.pms,
      { reset: true, onClick: drillPm, exportName: 'PM summary' });
    table($('tblSup'), [{ label: 'Supervisor', key: 'supName' }, { label: 'Code', key: 'sup' }, { label: 'Unit', key: 'unit' }, { label: 'PM', key: 'pmName' }, { label: 'Machines', key: 'machines', num: true }].concat(groupCols(prevSup, r => r.sup)), rep.sups,
      { reset: true, search: 'Search supervisor', onClick: drillSup, exportName: 'Supervisor summary' });
  }

  function charts(f, prevPm, prevSup) {
    const earnSeries = [
      { label: 'Production', color: css('--s1'), value: r => r.prod },
      { label: 'Staff work', color: css('--s3'), value: r => r.staff },
    ];
    // Previous period's daily totals, lined up by day number (day 1 with day 1).
    const pr = rep.period ? prevRange(rep.period) : null;
    const prevDaily = new Map(hasPrev() ? prev.trend.map(d => [d.date, d.total]) : []);
    const prevOn = r => pr ? addDays(pr.from, dayDiff(rep.period.from, r.date)) : '';
    Charts.bars($('chDaily'), {
      orient: 'v', rows: rep.trend, height: 250, catLabel: 'Date', fmt: money, series: earnSeries,
      cat: (r, short) => short ? String(+r.date.slice(8, 10)) : longDate(r.date),
      line: hasPrev() ? { label: 'Previous period (same day number)', color: css('--ink'), value: r => prevDaily.has(prevOn(r)) ? prevDaily.get(prevOn(r)) : null, tipLabel: r => `previous, ${shortDate(prevOn(r))}` } : null,
      tipExtra: r => [{ value: int(r.workers), label: 'workers' }],
    });

    const bySup = !!(f.pm || f.sup) || ['pm', 'supervisor'].includes(role());
    const groups = bySup ? rep.sups : rep.pms;
    const name = r => bySup ? r.supName : r.pmName;
    const prevOf = r => bySup ? prevSup.get(r.sup) : prevPm.get(r.pm);
    const onClick = bySup ? drillSup : drillPm;
    const who = bySup ? 'supervisor' : 'PM';
    $('chEarnTitle').textContent = `Earnings by ${who}`;
    $('chMetTitle').textContent = `Met grade % by ${who}`;
    Charts.bars($('chEarn'), {
      orient: 'h', rows: [...groups].sort((a, b) => b.total - a.total), cat: name, catLabel: bySup ? 'Supervisor' : 'PM',
      series: earnSeries, fmt: money, onClick, tipExtra: r => [{ value: int(r.workers), label: 'workers' }],
      marker: hasPrev() ? { label: 'Previous period', value: r => { const p = prevOf(r); return p ? p.total : null; } } : null,
    });
    Charts.bars($('chMet'), {
      orient: 'h', rows: groups.filter(g => g.metPct !== null).sort((a, b) => b.metPct - a.metPct), cat: name, catLabel: bySup ? 'Supervisor' : 'PM',
      series: [{ label: 'Met grade %', color: css('--s2'), value: r => r.metPct }], fmt: pct, max: 100, tickFmt: v => v + '%', onClick,
      marker: hasPrev() ? { label: 'Previous period', value: r => { const p = prevOf(r); return p ? p.metPct : null; } } : null,
      tipExtra: r => [{ value: `${r.met} of ${r.graded}`, label: 'workers met' }],
    });

    if (rep.samVisible) {
      $('chSideTitle').textContent = `SAM efficiency by ${who}`;
      $('chSideNote').textContent = 'Earned ÷ available minutes · line at 100%';
      Charts.bars($('chSide'), {
        orient: 'h', rows: groups.filter(g => g.eff !== null && g.eff !== undefined).sort((a, b) => b.eff - a.eff), cat: name, catLabel: bySup ? 'Supervisor' : 'PM', fmt: pct, tickFmt: v => Math.round(v) + '%', onClick,
        series: [{ label: 'SAM efficiency', color: css('--s4'), value: r => r.eff }], ref: { value: 100, label: '100%' },
        max: Math.ceil(Math.max(110, ...groups.map(g => g.eff || 0), ...groups.map(g => { const p = prevOf(g); return p && p.eff ? p.eff : 0; })) / 20) * 20,
        marker: hasPrev() ? { label: 'Previous period', value: r => { const p = prevOf(r); return p && p.eff !== undefined ? p.eff : null; } } : null,
      });
    } else {
      $('chSideTitle').textContent = `Shortfall by ${who}`;
      $('chSideNote').textContent = 'Money needed to bring every worker up to their minimum salary';
      Charts.bars($('chSide'), {
        orient: 'h', rows: groups.filter(g => g.shortfall > 0).sort((a, b) => b.shortfall - a.shortfall), cat: name, catLabel: bySup ? 'Supervisor' : 'PM', fmt: money, onClick,
        series: [{ label: 'Shortfall', color: css('--st-crit'), value: r => r.shortfall }],
        marker: hasPrev() ? { label: 'Previous period', value: r => { const p = prevOf(r); return p ? p.shortfall : null; } } : null,
        tipExtra: r => [{ value: `${r.graded - r.met} of ${r.graded}`, label: 'workers short' }],
      });
    }

    const gradeOrder = ['MULTI SKILL', 'A+', 'A', 'B', 'C', 'D', 'TRAINING', 'T', 'No grade'];
    const gd = {};
    for (const e of rep.emps) {
      const g = e.met === null ? 'No grade' : (e.grade || '').toUpperCase();
      const row = gd[g] = gd[g] || { grade: g, met: 0, short: 0, none: 0 };
      if (e.met === null) row.none++; else if (e.met) row.met++; else row.short++;
    }
    const gradeRows = Object.values(gd).sort((a, b) => (gradeOrder.indexOf(a.grade) + 1 || 99) - (gradeOrder.indexOf(b.grade) + 1 || 99));
    Charts.bars($('chGrade'), {
      orient: 'v', rows: gradeRows, height: 230, cat: r => r.grade === 'TRAINING' ? 'Training' : r.grade === 'MULTI SKILL' ? 'Multi Skill' : r.grade, catLabel: 'Grade', fmt: int, labelEvery: 1, valueLabels: true,
      series: [
        { label: 'Met', color: css('--st-good'), value: r => r.met },
        { label: 'Shortfall', color: css('--st-crit'), value: r => r.short },
        { label: 'No grade', color: css('--st-none'), value: r => r.none },
      ],
    });
  }

  // ---------- tailor detail ----------
  function drawWorkers() {
    const f = filters();
    const supName = f.sup ? (rep.meta.sups.find(s => s.code === f.sup) || {}).name : '';
    $('workersSub').textContent = `${f.wtype || 'All types'}${supName ? ' · ' + supName : ''} · ${rep.period ? rep.period.label : ''}`;
    const cols = [
      { label: 'Code', key: 'emp' },
      { label: 'Name', key: 'name' },
      { label: 'Type', key: 'wtype' },
      { label: 'Unit', key: 'unit' },
      { label: 'Supervisor', key: 'supName', text: r => r.supName || (r.inMaster ? '' : '(no supervisor)') },
      { label: 'Grade', key: 'grade', text: r => r.grade ? `${r.gradeDesig} ${r.grade}` : '' },
      { label: 'Production', key: 'prod', num: true, text: r => money(r.prod), csv: r => r.prod },
      { label: 'Staff work', key: 'staff', num: true, text: r => money(r.staff), csv: r => r.staff },
      { label: 'Total', key: 'total', num: true, text: r => money(r.total), csv: r => r.total },
      { label: 'Min salary', key: 'minSalary', num: true, text: r => money(r.minSalary), csv: r => r.minSalary },
      { label: 'Grade check', key: 'shortfall', html: r => r.met === null ? '<span class="pill muted">No grade</span>' : r.met ? '<span class="pill good">Met</span>' : `<span class="pill bad">Short ${money(r.shortfall)}</span>`,
        text: r => r.met === null ? 'No grade' : r.met ? 'Met' : 'Short', csv: r => r.met === null ? 'No grade' : r.met ? 'Met' : 'Shortfall ' + r.shortfall },
      { label: 'Days', key: 'days', num: true },
      { label: 'Pieces', key: 'pieces', num: true, text: r => int(r.pieces), csv: r => r.pieces },
    ];
    if (rep.samVisible) cols.push(
      { label: 'Earned min', key: 'earnedMin', num: true, text: r => int(r.earnedMin), csv: r => r.earnedMin },
      { label: 'SAM efficiency', key: 'eff', num: true, html: r => (r.eff === null ? '–' : pct(r.eff)) + (r.samMissingPcs ? ` <span class="pill warn" title="${int(r.samMissingPcs)} pieces have no SAM and are left out">SAM missing</span>` : ''),
        text: r => r.eff === null ? '–' : pct(r.eff), csv: r => r.eff },
      { label: 'Pieces with no SAM', key: 'samMissingPcs', num: true, text: r => int(r.samMissingPcs), csv: r => r.samMissingPcs },
    );
    table($('tblWorkers'), cols, rep.emps, {
      reset: true, search: 'Search code, name or supervisor', exportName: 'Tailor detail',
      extraFilter: {
        options: [['', 'All grade results'], ['met', 'Met'], ['short', 'Shortfall'], ['none', 'No grade'], ['nomaster', 'Not in Dim_Employees']],
        fn: (r, v) => v === 'met' ? r.met === true : v === 'short' ? r.met === false : v === 'none' ? r.met === null : !r.inMaster,
      },
    });
  }

  return { routes, show, periodLabel: () => (rep && rep.period ? rep.period.label : ''), reset: () => { cache.clear(); checksCache.clear(); rep = null; prev = null; firstLoad = true; } };
})();
