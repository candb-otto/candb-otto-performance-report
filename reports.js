// Report pages: Summary, Tailor detail, Supervisor KPI, Data checks and How it's calculated.
// All numbers come from /api/report (and /api/checks), which already limits
// PM and Supervisor logins to their own teams. SAM efficiency is on Summary, Tailor detail and KPI.
const Reports = (() => {
  const routes = ['summary', 'workers', 'kpi', 'checks', 'calc'];
  const checksCache = new Map();   // period -> data checks
  let rep = null, route = 'summary', firstLoad = true, loading = null;
  const cache = new Map();   // query string -> report (cleared on reload)

  const money = n => n === null || n === undefined ? '–' : '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
  const pct = n => n === null || n === undefined ? '–' : (Math.round(n * 10) / 10).toFixed(1) + '%';
  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const longDate = iso => { const d = new Date(iso + 'T00:00:00'); return `${DAY[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`; };
  const shortDate = iso => { const d = new Date(iso + 'T00:00:00'); return `${d.getDate()} ${MON[d.getMonth()]}`; };
  const opts = (list, all = 'All') => `<option value="">${all}</option>` + list.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');

  const role = () => state.user.role;
  const filters = () => ({ period: $('fPeriod').value, unit: $('fUnit').value, pm: $('fPm').value, sup: $('fSup').value, wtype: $('fWtype').value });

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
    if (firstLoad) f.wtype = 'Tailor';
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
    const my = loading = qs;
    if (!cache.has(qs)) {
      $('repNote').textContent = 'Loading report…';
      $('repNote').className = 'note small';
      try { cache.set(qs, await api('/api/report' + (qs ? '?' + qs : ''))); }
      catch (err) { if (my === loading) { $('repNote').textContent = ''; say(err.message, 'error'); } return; }
    }
    if (my !== loading) return;   // a newer filter change is on its way
    rep = cache.get(qs);
    fillFilters(f);
    firstLoad = false;
    draw();
  }

  function fillFilters(f) {
    const m = rep.meta;
    $('fPeriod').innerHTML = rep.periods.map(p => `<option value="${p.key}">${esc(p.label)}</option>`).join('') || '<option value="">No data yet</option>';
    if (rep.period) $('fPeriod').value = rep.period.key;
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

  ['fPeriod', 'fUnit', 'fPm', 'fSup', 'fWtype'].forEach(id => $(id).addEventListener('change', () => {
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
    $('repNote').textContent = out.join(' ');
    $('repNote').className = out.length ? 'status' : 'note small';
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

  // ---------- supervisor KPI ----------
  const kpiOf = (r, name) => r.kpis.find(x => x.kpi === name);
  function drawKpi() {
    const w = rep.weights || {}, list = rep.kpi || [];
    const wp = n => Math.round((w[n] || 0) * 100) + '%';
    $('kpiNote').innerHTML = `Weights from Dim_KPI Mark: ${Object.entries(w).map(([k, v]) => `${esc(k)} ${Math.round(v * 100)}%`).join(' · ')}. ` +
      'Tailors only. A score counts only the KPIs that have data, so each score is shown with the most it could reach. ' +
      '<b>Attendance</b> waits for attendance data.' + ((w['Line Efficiency'] || 0) ? '' : ' <b>Line Efficiency</b> (SAM) is shown, but its weight in Dim_KPI Mark is 0%, so it adds no points.') + ' See How it\'s calculated for each formula.';
    const scored = ['Machine Utilisation', 'Attendance', 'Attrition Rate', 'Line Efficiency', 'Tailors Met Grade'].filter(n => (w[n] || 0) > 0 && list.some(r => kpiOf(r, n).points !== null));
    const colors = [css('--s1'), css('--s2'), css('--s3')];
    const maxScore = Math.max(0, ...list.map(r => r.maxScore));
    Charts.bars($('chKpi'), {
      orient: 'h', rows: list, cat: r => r.supName, catLabel: 'Supervisor', max: maxScore || 100, fmt: v => v === null || v === undefined ? '–' : (+v).toFixed(1),
      series: scored.map((n, i) => ({ label: `${n} (${wp(n)})`, color: colors[i % colors.length], value: r => kpiOf(r, n).points || 0 })),
      tipExtra: r => [{ value: `${r.score} / ${r.maxScore}`, label: 'score' }, { value: r.unit, label: 'unit' }],
      onClick: r => { go('workers'); setFilter({ fSup: r.sup, fWtype: 'Tailor' }); },
    });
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
      kc('Machine Utilisation'),
      kc('Attendance'),
      kc('Attrition Rate', r => ` <span class="note">(${r.left} left)</span>`),
      kc('Line Efficiency'),
      kc('Tailors Met Grade'),
      { label: 'Score', key: 'score', num: true, html: r => `<b>${r.score}</b> <span class="note">/ ${r.maxScore}</span>`, csv: r => r.score },
      { label: 'Max available', key: 'maxScore', num: true },
    ], list, { reset: true, search: 'Search supervisor', exportName: 'Supervisor KPI', empty: 'No tailors in this selection' });
  }

  // ---------- data checks ----------
  async function loadChecks() {
    const period = $('fPeriod').value || (rep.period ? rep.period.key : '');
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
      sec('emps', 'Workers not in Dim_Employees', `Paid in ${esc(c.period ? c.period.label : 'this period')} but missing from Dim_Employees, so they have no unit, supervisor, PM or grade. Add them to the Master Data Sheet and upload it again.`, c.notInMaster.length) +
      sec('sup', 'Supervisor code missing', 'Employees in Dim_Employees whose Supervisor Emp ID is not in Dim_Supervisor. Their earnings have no PM.', c.missingSup.length) +
      sec('grade', 'Grade not found', 'Employees whose Grade Designation + GRADE has no SALARY in Dim_Grade. They show "No grade" in the grade check.', c.noGrade.length) +
      sec('items', 'Item codes with no SAM', `Item codes used in the ${esc(month)} piece-rate data that are missing from Dim_Part Code or have a blank SAM there. Their earnings still count, but their pieces are left out of SAM efficiency (and WIP cannot place a missing code in a process stage). Fill in the SAM in the Master Data Sheet and upload it again.`, c.items.length) +
      '<p class="note small">Lots in the piece-rate data that are missing from the lot details are listed on the WIP page.</p>';
    const t = (id, cols, rows, name) => table($('ck-' + id), cols, rows, { reset: true, exportName: name, search: rows.length > 10 ? 'Search' : '', empty: 'Nothing to fix' });
    t('emps', [{ label: 'Emp code', key: 'emp' }, { label: 'Name', key: 'name' }, { label: 'Designation', key: 'desig' }, { label: 'Days', key: 'days', num: true },
      { label: 'Earnings', key: 'earnings', num: true, text: r => money(r.earnings), csv: r => r.earnings }, { label: 'First entry', key: 'from' }, { label: 'Last entry', key: 'to' }], c.notInMaster, 'Workers not in Dim_Employees');
    t('sup', [{ label: 'Emp code', key: 'emp' }, { label: 'Name', key: 'name' }, { label: 'Unit', key: 'unit' }, { label: 'Supervisor Emp ID', key: 'sup' }, { label: 'Status', key: 'status' }], c.missingSup, 'Supervisor code missing');
    t('grade', [{ label: 'Emp code', key: 'emp' }, { label: 'Name', key: 'name' }, { label: 'Grade Designation', key: 'gradeDesig' }, { label: 'Grade', key: 'grade' }, { label: 'Unit', key: 'unit' }, { label: 'Status', key: 'status' }], c.noGrade, 'Grade not found');
    t('items', [{ label: 'Item code', key: 'item' }, { label: 'Problem', key: 'issue' }, { label: 'Rows', key: 'rows', num: true }, { label: 'Pieces', key: 'pieces', num: true, text: r => int(r.pieces), csv: r => r.pieces },
      { label: 'Amount', key: 'amount', num: true, text: r => money(r.amount), csv: r => r.amount }], c.items, 'Item codes with no SAM');
  }

  // ---------- summary ----------
  const metCol = { label: 'Met grade', key: 'metPct', num: true, html: r => r.metPct === null ? '–' : `${pct(r.metPct)} <span class="note">(${r.met}/${r.graded})</span>`, csv: r => r.metPct };
  const common = [
    { label: 'Workers', key: 'workers', num: true },
    { label: 'Production', key: 'prod', num: true, text: r => money(r.prod), csv: r => r.prod },
    { label: 'Staff work', key: 'staff', num: true, text: r => money(r.staff), csv: r => r.staff },
    { label: 'Total earnings', key: 'total', num: true, text: r => money(r.total), csv: r => r.total },
    metCol,
    { label: 'Shortfall', key: 'shortfall', num: true, text: r => money(r.shortfall), csv: r => r.shortfall },
    { label: 'SAM efficiency', key: 'eff', num: true, text: r => r.eff === null ? '–' : pct(r.eff), csv: r => r.eff },
  ];

  function drillPm(r) { if (r.pm) setFilter({ fPm: r.pm, fSup: '' }); }
  function drillSup(r) { if (r.sup) { go('workers'); setFilter({ fSup: r.sup }); } }

  function drawSummary() {
    const f = filters(), all = rep.emps;
    const tot = all.reduce((a, t) => ({ prod: a.prod + t.prod, staff: a.staff + t.staff, total: a.total + t.total, graded: a.graded + (t.met !== null), met: a.met + (t.met === true), short: a.short + (t.shortfall || 0), earned: a.earned + t.earnedMin, avail: a.avail + t.availMin, noSam: a.noSam + t.samMissingPcs, pieces: a.pieces + t.pieces }),
      { prod: 0, staff: 0, total: 0, graded: 0, met: 0, short: 0, earned: 0, avail: 0, noSam: 0, pieces: 0 });
    $('tiles').innerHTML = [
      ['Workers', int(all.length), `${rep.sups.length} supervisors · ${rep.pms.length} PMs`],
      ['Total earnings', money(tot.total), `Production ${money(tot.prod)} · Staff work ${money(tot.staff)}`],
      ['Met grade', tot.graded ? pct(tot.met / tot.graded * 100) : '–', `${int(tot.met)} of ${int(tot.graded)} with a grade`],
      ['Total shortfall', money(tot.short), 'Below minimum salary for the period'],
      ['SAM efficiency', tot.avail ? pct(tot.earned / tot.avail * 100) : '–', tot.noSam ? `${pct(tot.noSam / tot.pieces * 100)} of pieces have no SAM` : 'Earned ÷ available minutes'],
    ].map(([k, v, s]) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`).join('');

    const pmName = f.pm ? (rep.meta.pms.find(p => p.code === f.pm) || {}).name : '';
    const supName = f.sup ? (rep.meta.sups.find(s => s.code === f.sup) || {}).name : '';
    const top = role() === 'pm' ? 'My supervisors' : role() === 'supervisor' ? 'My team' : 'All PMs';
    $('crumbs').innerHTML = `<a data-c="all">${top}</a>${pmName ? ` › <a data-c="pm">${esc(pmName)}</a>` : ''}${supName ? ` › ${esc(supName)} · <a data-c="workers">see tailors</a>` : ''}`;
    $('crumbs').querySelectorAll('a').forEach(a => a.onclick = () => {
      if (a.dataset.c === 'all') setFilter({ fPm: '', fSup: '' });
      else if (a.dataset.c === 'pm') setFilter({ fSup: '' });
      else go('workers');
    });

    charts(f);
    const showPm = !['pm', 'supervisor'].includes(role());
    $('pmBlock').classList.toggle('hidden', !showPm);
    if (showPm) table($('tblPm'), [{ label: 'PM', key: 'pmName' }, { label: 'Unit', key: 'unit' }, { label: 'Supervisors', key: 'supervisors', num: true }].concat(common), rep.pms,
      { reset: true, onClick: drillPm, exportName: 'PM summary' });
    table($('tblSup'), [{ label: 'Supervisor', key: 'supName' }, { label: 'Code', key: 'sup' }, { label: 'Unit', key: 'unit' }, { label: 'PM', key: 'pmName' }, { label: 'Machines', key: 'machines', num: true }].concat(common), rep.sups,
      { reset: true, search: 'Search supervisor', onClick: drillSup, exportName: 'Supervisor summary' });
  }

  function charts(f) {
    const earnSeries = [
      { label: 'Production', color: css('--s1'), value: r => r.prod },
      { label: 'Staff work', color: css('--s2'), value: r => r.staff },
    ];
    Charts.bars($('chDaily'), {
      orient: 'v', rows: rep.trend, height: 230, catLabel: 'Date', fmt: money, series: earnSeries,
      cat: (r, short) => short ? String(+r.date.slice(8, 10)) : longDate(r.date),
      tipExtra: r => [{ value: int(r.workers), label: 'workers' }],
    });

    const bySup = !!(f.pm || f.sup) || ['pm', 'supervisor'].includes(role());
    const groups = bySup ? rep.sups : rep.pms;
    const name = r => bySup ? r.supName : r.pmName;
    const onClick = bySup ? drillSup : drillPm;
    $('chEarnTitle').textContent = bySup ? 'Earnings by supervisor' : 'Earnings by PM';
    $('chMetTitle').textContent = bySup ? 'Met grade % by supervisor' : 'Met grade % by PM';
    Charts.bars($('chEarn'), {
      orient: 'h', rows: [...groups].sort((a, b) => b.total - a.total), cat: name, catLabel: bySup ? 'Supervisor' : 'PM',
      series: earnSeries, fmt: money, onClick, tipExtra: r => [{ value: int(r.workers), label: 'workers' }],
    });
    Charts.bars($('chMet'), {
      orient: 'h', rows: groups.filter(g => g.metPct !== null).sort((a, b) => b.metPct - a.metPct), cat: name, catLabel: bySup ? 'Supervisor' : 'PM',
      series: [{ label: 'Met grade %', color: css('--s1'), value: r => r.metPct }], fmt: pct, max: 100, tickFmt: v => v + '%', onClick,
      tipExtra: r => [{ value: `${r.met} of ${r.graded}`, label: 'workers met' }],
    });

    const gradeOrder = ['A+', 'A', 'B', 'C', 'TRAINING'];
    const gd = {};
    for (const e of rep.emps) {
      const g = e.met === null ? 'No grade' : (e.grade || '').toUpperCase();
      const row = gd[g] = gd[g] || { grade: g, met: 0, short: 0, none: 0 };
      if (e.met === null) row.none++; else if (e.met) row.met++; else row.short++;
    }
    const gradeRows = Object.values(gd).sort((a, b) => (gradeOrder.indexOf(a.grade) + 1 || 99) - (gradeOrder.indexOf(b.grade) + 1 || 99));
    Charts.bars($('chGrade'), {
      orient: 'v', rows: gradeRows, height: 230, cat: r => r.grade === 'TRAINING' ? 'Training' : r.grade, catLabel: 'Grade', fmt: int, labelEvery: 1, valueLabels: true,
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
      { label: 'Earned min', key: 'earnedMin', num: true, text: r => int(r.earnedMin), csv: r => r.earnedMin },
      { label: 'SAM efficiency', key: 'eff', num: true, html: r => (r.eff === null ? '–' : pct(r.eff)) + (r.samMissingPcs ? ` <span class="pill warn" title="${int(r.samMissingPcs)} pieces have no SAM and are left out">SAM missing</span>` : ''),
        text: r => r.eff === null ? '–' : pct(r.eff), csv: r => r.eff },
      { label: 'Pieces with no SAM', key: 'samMissingPcs', num: true, text: r => int(r.samMissingPcs), csv: r => r.samMissingPcs },
    ];
    table($('tblWorkers'), cols, rep.emps, {
      reset: true, search: 'Search code, name or supervisor', exportName: 'Tailor detail',
      extraFilter: {
        options: [['', 'All grade results'], ['met', 'Met'], ['short', 'Shortfall'], ['none', 'No grade'], ['nomaster', 'Not in Dim_Employees']],
        fn: (r, v) => v === 'met' ? r.met === true : v === 'short' ? r.met === false : v === 'none' ? r.met === null : !r.inMaster,
      },
    });
  }

  return { routes, show, periodLabel: () => (rep && rep.period ? rep.period.label : ''), reset: () => { cache.clear(); checksCache.clear(); rep = null; firstLoad = true; } };
})();
