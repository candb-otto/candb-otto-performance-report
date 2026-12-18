// "How it's calculated": one card per measure with its formula, source, rules and a worked example from live data.
// Includes SAM efficiency (earned minutes ÷ available minutes).
function renderCalcPage(el, ctx) {
  const { rep, wip, money, pct, int, esc } = ctx;
  const period = rep.period;
  if (!period) { el.innerHTML = '<div class="card"><p class="note" style="margin:0">Upload piece-rate data to see the formulas with worked examples.</p></div>'; return; }
  const prorate = period.prorate || period.days / period.monthDays;
  const w = rep.weights || {};
  const wp = k => Math.round((w[k] || 0) * 100) + '%';

  // Worked-example subjects from the current selection.
  const t = rep.emps.find(e => e.met !== null && e.staff > 0) || rep.emps.find(e => e.met !== null) || rep.emps[0];
  const s = (rep.kpi || []).find(x => x.machines > 0) || (rep.kpi || [])[0];
  const k = (row, name) => row.kpis.find(x => x.kpi === name) || { value: null, points: null };   // a KPI missing from the data shows –
  const shift = rep.shiftMinutes || 480;
  const te = rep.emps.find(e => e.wtype === 'Tailor' && e.eff !== null && !e.samMissingPcs && e.earnedMin > 0) || rep.emps.find(e => e.eff !== null);
  const lot = wip && wip.lot, op = wip && wip.op;
  const tot = rep.emps.reduce((a, e) => ({ graded: a.graded + (e.met !== null), met: a.met + (e.met === true) }), { graded: 0, met: 0 });

  const ex = (rows, result) => `<div class="example"><table>${rows.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('')}${result ? `<tr class="res"><td>${result[0]}</td><td>${result[1]}</td></tr>` : ''}</table></div>`;
  const who = t ? `${esc(t.name || t.emp)} (${esc(t.emp)}), ${esc(period.label)}` : '';

  const groups = [
    ['Earnings', [
      {
        id: 'prod', title: 'Production earnings',
        what: 'Money earned from piece-rate work.',
        formula: 'Production = Σ Amount\n             (piece-rate rows where Item Code ≠ 1000)',
        src: ['Pcs_YYYY_MM: Amount, Item Code (from "Total Rate" in the piece-rate file)'],
        rules: ['Only rows whose Date is inside the selected period count.', 'In the multi-date file, each date gets its share of Total Rate by its pieces; the last date takes any rounding left over.', 'Uploading a date again replaces that date; it is never counted twice.'],
        example: t && ex([['Worker', who]], ['Production', money(t.prod)]),
      },
      {
        id: 'staff', title: 'Staff work earnings',
        what: 'Fixed-amount work: piece-rate rows with item 1000, plus the Direct amount file.',
        formula: 'Staff work = Σ Amount (item 1000 rows)\n           + Σ Direct Amount',
        src: ['Pcs_YYYY_MM: Amount (Item Code 1000)', 'Direct_YYYY_MM: Direct Amount'],
        rules: ['A direct amount covers the period in its file title (e.g. 02/11/2026-02/11/2026).', 'If that covers days outside the report period, only the days inside count (amount ÷ its days × days inside).', 'Rows with a direct amount of 0 are not stored.'],
        example: t && ex([['Worker', who], ['of which Direct amount', money(t.direct)]], ['Staff work', money(t.staff)]),
      },
      {
        id: 'total', title: 'Total earnings',
        what: 'What the worker earned in the period.',
        formula: 'Total earnings = Production + Staff work',
        src: ['Calculated'],
        rules: ["Supervisor, PM and unit totals are the sum of their workers' totals.", 'Earnings per worker (Summary tile) = Total earnings ÷ number of workers in the selection.'],
        example: t && ex([['Production', money(t.prod)], ['+ Staff work', money(t.staff)]], ['Total earnings', money(t.total)]),
      },
    ]],
    ['Grade check', [
      {
        id: 'minsal', title: 'Minimum salary for the period',
        what: "The salary the worker's grade expects, scaled to the length of the period.",
        formula: 'Minimum salary = SALARY × (days in period ÷ days in month)\n\nSALARY = Dim_Grade[Grade = GRADE,\n                  latest Effective From on or before the day]',
        src: ['Dim_Employees: GRADE', 'Dim_Grade: Grade, SALARY, Effective From'],
        rules: ['A salary change is a new Dim_Grade row with a later Effective From. Each day uses the salary in force that day, so a change in the middle of a period is split by days (the Monthly SALARY below is then the average).', 'Blank Effective From = from the start. Before the first Effective From date, the earliest row is used.', 'The salary follows the GRADE only (A+, A, B, C, …): every worker with the same GRADE has the same minimum, whatever their designation. GRADE must match the Dim_Grade Grade exactly (case and extra spaces ignored). Designation and Rev Grade in Dim_Grade are not used.', 'If two Dim_Grade rows have the same Grade and Effective From but different salaries, the first row is used and the other is listed on Data checks.', 'Full month = full SALARY; 1–15 = 15 ÷ days in month; 16–end = remaining days ÷ days in month.', 'If only some days of the period are uploaded, the minimum is still for the whole period, so shortfalls look bigger until all days are in.'],
        example: t && t.minSalary !== null && ex([['Worker', who], ['GRADE', esc(t.grade)], ['Monthly SALARY', money(t.minSalary / prorate)], ['Period factor', period.key === 'custom' ? `Σ days in each month ÷ days in that month = ${prorate.toFixed(3)}` : `${period.days} ÷ ${period.monthDays} = ${prorate.toFixed(3)}`]], ['Minimum salary', money(t.minSalary)]),
      },
      {
        id: 'met', title: 'Met / Shortfall',
        what: 'Whether the worker earned at least their minimum salary.',
        formula: 'Met       if Total earnings ≥ Minimum salary\nShortfall = Minimum salary − Total earnings   (when below)',
        src: ['Calculated'],
        rules: ['Workers whose GRADE is not in Dim_Grade, or who are not in Dim_Employees, show "No grade": they have no minimum salary and no shortfall, and are left out of Met grade %.', 'A worker who earned more than the minimum has a shortfall of 0 (extra earnings never offset another worker\'s shortfall).'],
        example: t && t.minSalary !== null && ex([['Total earnings', money(t.total)], ['Minimum salary', money(t.minSalary)]], ['Result', t.met ? 'Met' : 'Shortfall ' + money(t.shortfall)]),
      },
      {
        id: 'metpct', title: 'Met grade %',
        what: 'Share of workers with a grade who met their minimum salary.',
        formula: 'Met grade % = workers Met ÷ workers with a grade × 100',
        src: ['Calculated'],
        rules: ['Supervisor and PM Met grade % use only their own workers.'],
        example: ex([['Selection', esc(period.label)], ['Workers met', int(tot.met)], ['Workers with a grade', int(tot.graded)]], ['Met grade %', tot.graded ? pct(tot.met / tot.graded * 100) : '–']),
      },
      {
        id: 'totshort', title: 'Total shortfall',
        what: 'How much money the workers in the selection were below their minimum salary, added up.',
        formula: 'Total shortfall = Σ (Minimum salary − Total earnings)\n                  for every worker who fell short\n\nSupervisor / PM shortfall = the same sum for their workers',
        src: ['Calculated (see Minimum salary and Met / Shortfall)'],
        rules: ['Only workers in the current filters count (Period or date range, Unit, PM, Supervisor, Worker type — Summary opens on Tailor).', 'Workers who met their minimum and workers with "No grade" add 0.', 'The minimum salary is for every day of the period. A worker who joined, left or was absent part of the period, or days not uploaded yet, make the shortfall look bigger.', 'Lower is better: on the tiles a fall shows green.'],
        example: ex([['Selection', esc(period.label)], ['Workers who fell short', int(rep.emps.filter(e => e.met === false).length)]], ['Total shortfall', money(rep.emps.reduce((a, e) => a + (e.met === false ? e.shortfall : 0), 0))]),
      },
    ]],
    ...(rep.samVisible === false ? [] : [['SAM efficiency', [
      {
        id: 'earned', title: 'Earned minutes',
        what: 'Standard minutes of work the pieces are worth.',
        formula: 'Earned minutes = Σ (Pieces × SAM)\n                 (piece-rate rows where Item Code ≠ 1000)',
        src: ['Pcs_YYYY_MM: Pieces, Item Code', 'Dim_Part Code: SAM'],
        rules: ['Rows whose item code is not in Dim_Part Code, or has a blank SAM, are left out and the worker gets a "SAM missing" tag. Their earnings still count.', 'Data checks lists the item codes to fix.'],
        example: te && ex([['Worker', esc(te.name || te.emp)], ['Pieces with SAM', int(te.pieces - te.samMissingPcs)]], ['Earned minutes', int(te.earnedMin)]),
      },
      {
        id: 'avail', title: 'Available minutes',
        what: 'Working time the worker had in the period.',
        formula: `Available minutes = days with a piece-rate entry × ${shift}`,
        src: ['Pcs_YYYY_MM: Date', `Shift: ${shift} minutes a day`],
        rules: ['Until attendance data is added, a day counts when the worker has at least one piece-rate entry that day (including staff work, item 1000).', 'Direct amount does not add days.'],
        example: te && ex([['Days with an entry', te.availMin / shift], ['× minutes a day', shift]], ['Available minutes', int(te.availMin)]),
      },
      {
        id: 'eff', title: 'SAM efficiency',
        what: 'How much standard work was done in the time available.',
        formula: 'SAM efficiency = Earned minutes ÷ Available minutes × 100\n\nSupervisor / PM / unit = Σ earned ÷ Σ available of their workers',
        src: ['Calculated'],
        rules: ['Above 100% means more standard minutes were done than the shift length (often a sign that SAM values are low).', 'Not capped in the reports; capped at 100% only for the KPI points.'],
        example: te && ex([['Earned minutes', int(te.earnedMin)], ['Available minutes', int(te.availMin)]], ['SAM efficiency', pct(te.eff)]),
      },
    ]]]),
    ['Supervisor KPI', [
      {
        id: 'mu', title: `Machine utilisation (${wp('Machine Utilisation')})`,
        what: "How many of the supervisor's machines were used, on average.",
        formula: 'Machine utilisation = average tailors working per day ÷ NO of Machines\n                      (capped at 100%)\n\nPoints = utilisation × ' + wp('Machine Utilisation'),
        src: ['Pcs_YYYY_MM / Direct_YYYY_MM: Emp Code, Date', 'Dim_Supervisor: NO of Machines'],
        rules: ['A tailor "works" on a day if they have at least one entry that day.', 'The average is over the days on which at least one of the supervisor\'s tailors worked.', 'Supervisors with 0 machines show "–" and this KPI is not scored for them.'],
        example: s && ex([['Supervisor', esc(s.supName)], ['Avg tailors per day', s.avgActive], ['Machines', s.machines]], ['Utilisation · points', k(s, 'Machine Utilisation').value === null ? '–' : `${pct(k(s, 'Machine Utilisation').value * 100)} · ${k(s, 'Machine Utilisation').points}`]),
      },
      {
        id: 'att', title: `Attendance (${wp('Attendance')})`,
        what: 'Pending until attendance data is added.',
        formula: '(slot kept ready)',
        src: ['Attendance data (not loaded yet)'],
        rules: ['Until then each score is shown out of the maximum points available.'],
      },
      {
        id: 'attr', title: `Attrition rate (${wp('Attrition Rate')})`,
        what: 'Share of the team that left during the period. Lower is better.',
        formula: 'Attrition = left in period ÷ (tailors worked + left)\nPoints    = (1 − attrition) × ' + wp('Attrition Rate'),
        src: ['Fact_Left: EMP CODE, DOL', 'Dim_Employees: Supervisor Emp ID'],
        rules: ['A leaver counts when their DOL is inside the period.', 'Scoring as 1 − attrition is a proposal, still to be confirmed.'],
        example: s && ex([['Left in period', s.left], ['Tailors worked', s.workers]], ['Attrition · points', `${pct(k(s, 'Attrition Rate').value * 100)} · ${k(s, 'Attrition Rate').points}`]),
      },
      {
        id: 'lineeff', title: `Line efficiency (${wp('Line Efficiency')})`,
        what: "SAM efficiency of the supervisor's tailors.",
        formula: 'Line efficiency = Σ earned minutes ÷ Σ available minutes\n                  (all the supervisor\'s tailors)\nPoints = efficiency (capped at 100%) × ' + wp('Line Efficiency'),
        src: ['Calculated (see SAM efficiency)'],
        rules: ['Its weight in Dim_KPI Mark is ' + wp('Line Efficiency') + (w['Line Efficiency'] ? '.' : ', so it is shown but adds no points.')],
        example: s && s.eff !== null && ex([['Supervisor', esc(s.supName)], ['Earned minutes', int(s.earnedMin)]], ['Line efficiency · points', `${pct(s.eff)} · ${k(s, 'Line Efficiency').points ?? '–'}`]),
      },
      {
        id: 'tmg', title: `Tailors met grade (${wp('Tailors Met Grade')})`,
        what: "Met grade % of the supervisor's tailors.",
        formula: 'Tailors met grade = tailors Met ÷ tailors with a grade\nPoints = met share × ' + wp('Tailors Met Grade'),
        src: ['Calculated'],
        example: s && ex([['Tailors met', s.met], ['Tailors with a grade', s.graded]], ['Met share · points', `${pct(s.metPct)} · ${k(s, 'Tailors Met Grade').points ?? '–'}`]),
      },
      {
        id: 'score', title: 'KPI score',
        what: 'Sum of the points of the KPIs that have data.',
        formula: 'Score = Σ points of scored KPIs\nMax available = Σ weights of scored KPIs × 100',
        src: ['Dim_KPI Mark: Mark - Supervisor'],
        rules: ['Only tailors count in the KPI scorecard.', 'Supervisors are ranked by score ÷ max available.'],
        example: s && ex(s.kpis.filter(x => x.weight > 0).map(x => [esc(x.kpi), x.points === null ? 'pending' : x.points]), ['Score', `${s.score} / ${s.maxScore}`]),
      },
    ]],
    ['WIP', [
      {
        id: 'req', title: 'Required quantity per operation',
        what: 'How many pieces the operation must produce for the lot.',
        formula: 'Applies to = Full → FULL_QTY\nApplies to = Half → HALF_QTY\nApplies to = Both → QTY',
        src: ['Lots_YYYY_MM: QTY, FULL_QTY, HALF_QTY', 'Dim_Part Code / Dim_Process: Applies to'],
        rules: ['"Applies to" is read from Dim_Part Code first, then Dim_Process; where both are blank, suggested defaults by item description and process are used.', 'Staff work (item 1000) is ignored.'],
        example: op && ex([['Lot · operation', `${esc(lot.lot)} · ${esc(op.process)}`], ['Applies to', esc(op.applies)]], ['Required', int(op.req)]),
      },
      {
        id: 'wip', title: 'WIP pieces',
        what: 'Pieces still to be done on an operation.',
        formula: 'WIP  = Required − Σ Pieces\n       (same Lot Number + Item Code, piece-rate months loaded)\nOver = pieces done above Required (shown, not subtracted)',
        src: ['Lots_YYYY_MM', 'Pcs_YYYY_MM: Lot Number, Item Code, Pieces'],
        rules: ['WIP is never negative.', 'WIP is not limited by the report period: it uses every piece-rate month from the chosen "Lots from" month on.', 'Work done before the first uploaded piece-rate month is not known, so older lots can show too much WIP.'],
        example: op && ex([['Required', int(op.req)], ['Done', int(op.done)]], ['WIP', int(op.wip)]),
      },
      {
        id: 'stuck', title: 'Stuck at stage',
        what: 'Where the lot is held up.',
        formula: 'Stuck at = lowest Dim_Process Sequence that still has WIP > 0',
        src: ['Dim_Process: Sequence, Type', 'Dim_Part Code: Process Name'],
        rules: ['A lot is Complete when every operation has WIP = 0.', '"Started" = at least one piece done on any operation.', 'Item codes not mapped to a process show as stage "?" (Unmapped).'],
        example: lot && ex([['Lot', esc(lot.lot)], ['Operations done', `${lot.opsDone} / ${lot.opsTotal}`]], ['Stuck at', lot.complete ? 'Complete' : `${lot.stuckSeq === 99 ? '?' : lot.stuckSeq} · ${esc(lot.stuckStage)} (${esc(lot.stuckAt)})`]),
      },
    ]],
    ['Who gets the credit', [
      {
        id: 'assign', title: 'Unit, supervisor and PM',
        what: 'Which unit, supervisor and PM each worker belongs to.',
        formula: 'Supervisor, Unit = Dim_Employees (Supervisor Emp ID, Unit)\nPM               = Dim_Supervisor[PM Emp ID]',
        src: ['Dim_Employees', 'Dim_Supervisor'],
        rules: ['Workers missing from Dim_Employees have no supervisor or PM. They are grouped as "(no supervisor)" and "(not linked to a PM)"; the Data checks page lists them.', 'Those groups are not counted as a supervisor or PM: the Workers tile counts only supervisors in Dim_Supervisor and PMs in Dim_PM, and says how many workers are not linked.', 'PM logins see only their own supervisors; supervisor logins only their own team. The server removes everyone else before sending the report.'],
      },
      {
        id: 'wtype', title: 'Worker type',
        what: 'Tailor, Ironer, Button Marking or Other, used by the Worker type filter and the KPI scorecard.',
        formula: '1. Dim_Employees "Worker Type", when it is filled in\n\n2. Otherwise, from the ERP Designation:\nDesignation contains "BUTTON MARKING" → Button Marking\n                    "IRON"           → Ironer\n                    "TAILOR"         → Tailor\n                    "KAJA OPERATOR"  → Tailor\n                    "BUTTON OPERATOR"→ Tailor\notherwise → Other',
        src: ['Dim_Employees: Worker Type', 'Employees tab: Designation (from the piece-rate and direct files)'],
        rules: ['Worker Type in Dim_Employees always wins. Tailor / TAILOR / Tailors all mean Tailor; Ironer(s) means Ironer; any other value is shown as typed and becomes its own type in the filter.', 'Only "Tailor" counts in the Supervisor KPI scorecard.', 'The Designation rules are used only when Worker Type is blank or the worker is not in Dim_Employees. They are checked top to bottom; the first match wins.'],
      },
      {
        id: 'period', title: 'Periods and date range',
        what: 'Which days the report covers: a half month, a full month, or any From – To dates.',
        formula: '1–15       = first half\n16–end     = second half\nFull month = both\nFrom – To  = any dates, up to 92 days',
        src: ['Month tabs in the Google Sheet', 'From / To boxes in the filter bar'],
        rules: ['Picking a period fills in its From and To dates. Changing a date switches the Period to "Date range (From – To)"; press Apply dates (or Enter).', 'Earnings, grade check, KPI and SAM all use only the days inside the range. The minimum salary is scaled to the range: each day adds 1 ÷ (days in its month) of the monthly SALARY, so a range across two months is split correctly.', 'When the app opens it shows the newest month: its 1–15 half until data after the 15th is uploaded.'],
      },
      {
        id: 'compare', title: 'Previous period comparison',
        what: 'The ▲ ▼ figures on the tiles, the dotted line on Daily earnings and the markers on the charts.',
        formula: '1–15 of a month    → compared with 16–end of the month before\n16–end of a month  → compared with 1–15 of the same month\nFull month         → compared with the full month before\nFrom – To          → the same number of days just before',
        src: ['The same report, worked out again for the previous dates'],
        rules: ['Money and counts show the % change; percentages (Met grade, SAM efficiency, KPI scores) show the change in points.', 'Green means better: for Total shortfall a fall is green.', 'If nothing was uploaded for the previous dates, the change shows "no earlier data" and the note above the tiles says so; if the previous value was 0 it shows "new".', 'The same filters (Unit, PM, Supervisor, Worker type) are used for both periods.'],
      },
    ]],
  ];

  if (rep.samVisible === false) for (const g of groups) g[1] = g[1].filter(c => c.id !== 'lineeff');
  el.innerHTML = `<div class="card"><p class="note" style="margin:0">Every number in the reports comes from one of the formulas below. Worked examples use live data from your current selection (${esc(period.label)}${t ? ', example worker ' + esc(t.name || t.emp) : ''}${s ? ', example supervisor ' + esc(s.supName) : ''}${lot ? ', example lot ' + esc(lot.lot) : ''}).${wip ? '' : ' Open the WIP page once to add WIP examples.'}</p></div>` +
    `<div class="calc-toc">${groups.flatMap(([, items]) => items).map(c => `<a href="#calc-${c.id}">${esc(c.title)}</a>`).join('')}</div>` +
    groups.map(([g, items]) => `<div class="calc-group">${esc(g)}</div>` + items.map(c => `
      <div class="card calc" id="calc-${c.id}">
        <h2>${esc(c.title)}</h2>
        <p class="what">${esc(c.what)}</p>
        <div>
          <h3>Formula</h3><div class="formula">${esc(c.formula)}</div>
          <h3 style="margin-top:12px">Source</h3><div>${c.src.map(x => `<span class="src">${esc(x)}</span>`).join('')}</div>
        </div>
        <div>
          ${c.rules ? `<h3>Rules</h3><ul>${c.rules.map(r => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
          ${c.example ? `<h3 style="margin-top:12px">Worked example</h3>${c.example}` : ''}
        </div>
      </div>`).join('')).join('');
  el.querySelectorAll('.calc-toc a').forEach(a => a.onclick = e => { e.preventDefault(); document.querySelector(a.getAttribute('href')).scrollIntoView({ behavior: 'smooth', block: 'start' }); });
}
