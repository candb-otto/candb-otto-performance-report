// Small SVG bar-chart helper: vertical or horizontal, single or stacked series, hover tooltip, legend, table view.
const Charts = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const GAP = 2, RADIUS = 4, MAX_BAR = 24;

  let tip;
  function tooltip() {
    if (!tip) { tip = document.createElement('div'); tip.className = 'viz-tip'; document.body.appendChild(tip); }
    return tip;
  }
  function showTip(ev, title, lines) {
    const t = tooltip();
    t.replaceChildren();
    const h = document.createElement('div'); h.className = 'viz-tip-h'; h.textContent = title; t.appendChild(h);
    for (const l of lines) {
      const row = document.createElement('div'); row.className = 'viz-tip-row';
      if (l.color) { const k = document.createElement('i'); k.style.background = l.color; row.appendChild(k); }
      const v = document.createElement('b'); v.textContent = l.value; row.appendChild(v);
      const s = document.createElement('span'); s.textContent = l.label; row.appendChild(s);
      t.appendChild(row);
    }
    t.style.display = 'block';
    const x = Math.min(ev.clientX + 14, window.innerWidth - t.offsetWidth - 8);
    const y = ev.clientY + 14 + t.offsetHeight > window.innerHeight ? ev.clientY - t.offsetHeight - 10 : ev.clientY + 14;
    t.style.left = x + 'px'; t.style.top = y + 'px';
  }
  const hideTip = () => { if (tip) tip.style.display = 'none'; };

  const el = (name, attrs = {}, parent) => {
    const n = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (parent) parent.appendChild(n);
    return n;
  };
  const text = (parent, x, y, str, attrs = {}) => { const t = el('text', { x, y, ...attrs }, parent); t.textContent = str; return t; };

  function niceMax(v) {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }
  const compact = n => {
    const a = Math.abs(n);
    if (a >= 1e7) return (n / 1e7).toFixed(a >= 1e8 ? 0 : 1).replace(/\.0$/, '') + ' Cr';
    if (a >= 1e5) return (n / 1e5).toFixed(a >= 1e6 ? 0 : 1).replace(/\.0$/, '') + ' L';
    if (a >= 1e3) return (n / 1e3).toFixed(a >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'K';
    return String(Math.round(n * 10) / 10);
  };

  // Bar path with 4px rounded data-end and square base.
  function barPath(x, y, w, h, orient, round) {
    const r = round ? Math.min(RADIUS, orient === 'v' ? h : w, (orient === 'v' ? w : h) / 2) : 0;
    if (r <= 0) return `M${x},${y}h${w}v${h}h${-w}Z`;
    if (orient === 'v') return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
    return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
  }

  function legend(series) {
    const d = document.createElement('div'); d.className = 'viz-legend';
    for (const s of series) {
      const item = document.createElement('span');
      const sw = document.createElement('i'); sw.style.background = s.color; if (s.kind) sw.className = 'lg-' + s.kind; item.appendChild(sw);
      item.appendChild(document.createTextNode(s.label));
      d.appendChild(item);
    }
    return d;
  }

  function tableView(o) {
    const t = document.createElement('table'); t.className = 'viz-table';
    const hr = t.createTHead().insertRow();
    [o.catLabel || ''].concat(o.series.map(s => s.label), o.series.length > 1 && o.stackTotal !== false ? ['Total'] : []).forEach((h, i) => {
      const th = document.createElement('th'); th.textContent = h; if (i) th.className = 'num'; hr.appendChild(th);
    });
    const b = t.createTBody();
    for (const r of o.rows) {
      const tr = b.insertRow();
      const c = tr.insertCell(); c.textContent = o.cat(r);
      const vals = o.series.map(s => s.value(r));
      vals.concat(o.series.length > 1 && o.stackTotal !== false ? [vals.reduce((a, v) => a + (v || 0), 0)] : []).forEach(v => { const td = tr.insertCell(); td.className = 'num'; td.textContent = o.fmt(v); });
    }
    return t;
  }

  /*
   o = { orient: 'v'|'h', rows, cat: r => label, series: [{ label, color, value: r => n }], fmt: n => string,
         max (optional fixed axis max), height (v only), onClick(r), tipExtra(r) => [{label, value}], ref: { value, label },
         catLabel, labelEvery (v only), valueLabels: true|false, stackTotal: false (series are not additive) }
  */
  function bars(container, o) {
    container.classList.add('viz');
    container.replaceChildren();
    if (!o.rows.length) { const e = document.createElement('div'); e.className = 'empty'; e.textContent = 'No data for this selection'; container.appendChild(e); return; }
    const head = document.createElement('div'); head.className = 'viz-head';
    const keys = o.series.length > 1 ? [...o.series] : [];
    if (o.series.length === 1 && (o.marker || o.line)) keys.push(o.series[0]);
    if (o.marker) keys.push({ label: o.marker.label, color: o.marker.color || '#0b2014', kind: 'marker' });
    if (o.line) keys.push({ label: o.line.label, color: o.line.color || '#0b2014', kind: 'line' });
    head.appendChild(keys.length ? legend(keys) : document.createElement('span'));
    const tog = document.createElement('button'); tog.className = 'viz-toggle'; tog.textContent = 'Table';
    head.appendChild(tog);
    container.appendChild(head);
    const body = document.createElement('div'); container.appendChild(body);
    let asTable = false;
    tog.onclick = () => { asTable = !asTable; tog.textContent = asTable ? 'Chart' : 'Table'; draw(); };

    const totals = o.rows.map(r => o.series.reduce((a, s) => a + Math.max(0, s.value(r) || 0), 0));
    const extra = o.rows.flatMap(r => [o.marker ? o.marker.value(r) : null, o.line ? o.line.value(r) : null]).filter(v => v !== null && v !== undefined && isFinite(v));
    const max = o.max || niceMax(Math.max(...totals, o.ref ? o.ref.value : 0, ...extra));

    function draw() {
      body.replaceChildren();
      if (asTable) { body.appendChild(tableView(o)); return; }
      const W = Math.max(280, body.clientWidth || container.clientWidth || 600);
      if (o.orient === 'h') drawH(W); else drawV(W);
    }

    function hover(node, r, i) {
      node.addEventListener('pointermove', ev => {
        const lines = o.series.map(s => ({ color: s.color, value: o.fmt(s.value(r)), label: s.label }));
        if (o.series.length > 1 && o.stackTotal !== false) lines.push({ value: o.fmt(totals[i]), label: 'Total' });
        if (o.marker) { const v = o.marker.value(r); lines.push({ color: o.marker.color || '#0b2014', value: v === null || v === undefined ? '–' : o.fmt(v), label: o.marker.label }); }
        if (o.line) { const v = o.line.value(r); lines.push({ color: o.line.color || '#0b2014', value: v === null || v === undefined ? '–' : o.fmt(v), label: o.line.tipLabel ? o.line.tipLabel(r) : o.line.label }); }
        (o.tipExtra ? o.tipExtra(r) : []).forEach(x => lines.push(x));
        showTip(ev, o.cat(r), lines);
      });
      node.addEventListener('pointerleave', hideTip);
      if (o.onClick) { node.style.cursor = 'pointer'; node.addEventListener('click', () => { hideTip(); o.onClick(r); }); }
    }

    function stack(g, r, i, place) {
      let acc = 0;
      const vals = o.series.map(s => Math.max(0, s.value(r) || 0));
      const last = vals.reduce((li, v, j) => v > 0 ? j : li, -1);
      vals.forEach((v, j) => {
        if (v <= 0) return;
        const seg = place(acc, v, j === last, j === 0);
        el('path', { d: seg, fill: o.series[j].color, class: 'viz-mark' }, g);
        acc += v;
      });
    }

    function drawV(W) {
      const H = o.height || 240, ml = 52, mr = 8, mt = 18, mb = 30;
      const pw = W - ml - mr, ph = H - mt - mb;
      const svg = el('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'viz-svg', role: 'img' }, body);
      for (let t = 0; t <= 4; t++) {
        const v = max * t / 4, y = mt + ph - ph * t / 4;
        el('line', { x1: ml, x2: W - mr, y1: y, y2: y, class: t ? 'viz-grid' : 'viz-axis' }, svg);
        text(svg, ml - 6, y + 4, o.tickFmt ? o.tickFmt(v) : compact(v), { class: 'viz-tick', 'text-anchor': 'end' });
      }
      const n = o.rows.length, band = pw / n, bw = Math.min(MAX_BAR, Math.max(4, band - GAP * 2 - band * 0.25));
      const every = o.labelEvery || Math.max(1, Math.ceil(n / Math.max(1, Math.floor(pw / 46))));
      const ys = v => ph * v / max;
      o.rows.forEach((r, i) => {
        const cx = ml + band * i + band / 2, x = cx - bw / 2;
        const g = el('g', {}, svg);
        el('rect', { x: ml + band * i, y: mt, width: band, height: ph, fill: 'transparent', class: 'viz-hit' }, g);
        stack(g, r, i, (acc, v, isLast, isFirst) => {
          const y0 = mt + ph - ys(acc), h = ys(v) - (isFirst ? 0 : GAP);
          return barPath(x, y0 - ys(v), bw, Math.max(0, h), 'v', isLast);
        });
        if (o.valueLabels && totals[i] > 0) text(g, cx, mt + ph - ys(totals[i]) - 5, o.fmt(totals[i]), { class: 'viz-val', 'text-anchor': 'middle' });
        if (o.marker) { const v = o.marker.value(r); if (v !== null && v !== undefined) el('line', { x1: x - 4, x2: x + bw + 4, y1: mt + ph - ys(v), y2: mt + ph - ys(v), class: 'viz-marker', stroke: o.marker.color || '#0b2014' }, g); }
        if (i % every === 0) text(svg, cx, H - mb + 16, o.cat(r, true), { class: 'viz-tick', 'text-anchor': 'middle' });
        hover(g, r, i);
      });
      if (o.line) {
        const pts = o.rows.map((r, i) => [ml + band * i + band / 2, o.line.value(r)]).filter(([, v]) => v !== null && v !== undefined);
        if (pts.length > 1) el('path', { d: pts.map(([x, v], i) => `${i ? 'L' : 'M'}${x},${mt + ph - ys(v)}`).join(''), class: 'viz-line', stroke: o.line.color || '#0b2014' }, svg);
        pts.forEach(([x, v]) => el('circle', { cx: x, cy: mt + ph - ys(v), r: 3.5, class: 'viz-dot', fill: o.line.color || '#0b2014' }, svg));
      }
      if (o.ref) refLine(svg, ml, W - mr, mt + ph - ys(o.ref.value), o.ref.label, 'v');
    }

    function drawH(W) {
      const rowH = 30, bh = Math.min(MAX_BAR, 18), mt = 4, mb = 24;
      const labelW = Math.min(180, Math.max(60, ...o.rows.map(r => o.cat(r).length * 6.6))) + 10;
      const mr = o.valueLabels === false ? 12 : 70;
      const H = mt + rowH * o.rows.length + mb, pw = W - labelW - mr;
      const svg = el('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'viz-svg', role: 'img' }, body);
      const xs = v => pw * v / max;
      for (let t = 0; t <= 4; t++) {
        const x = labelW + pw * t / 4;
        el('line', { x1: x, x2: x, y1: mt, y2: H - mb, class: t ? 'viz-grid' : 'viz-axis' }, svg);
        text(svg, x, H - mb + 16, o.tickFmt ? o.tickFmt(max * t / 4) : compact(max * t / 4), { class: 'viz-tick', 'text-anchor': t === 0 ? 'start' : 'middle' });
      }
      o.rows.forEach((r, i) => {
        const y = mt + rowH * i + (rowH - bh) / 2;
        const g = el('g', {}, svg);
        el('rect', { x: 0, y: mt + rowH * i, width: W, height: rowH, fill: 'transparent', class: 'viz-hit' }, g);
        const lab = o.cat(r);
        text(g, labelW - 10, y + bh / 2 + 4, lab.length > 26 ? lab.slice(0, 25) + '…' : lab, { class: 'viz-cat', 'text-anchor': 'end' });
        stack(g, r, i, (acc, v, isLast, isFirst) => barPath(labelW + xs(acc) + (isFirst ? 0 : GAP), y, Math.max(0, xs(v) - (isFirst ? 0 : GAP)), bh, 'h', isLast));
        const mv = o.marker ? o.marker.value(r) : null;
        if (mv !== null && mv !== undefined) el('line', { x1: labelW + xs(mv), x2: labelW + xs(mv), y1: y - 4, y2: y + bh + 4, class: 'viz-marker', stroke: o.marker.color || '#0b2014' }, g);
        if (o.valueLabels !== false) text(g, labelW + Math.max(xs(totals[i]), mv ? xs(mv) : 0) + 6, y + bh / 2 + 4, o.fmt(o.labelValue ? o.labelValue(r) : totals[i]), { class: 'viz-val' });
        hover(g, r, i);
      });
      if (o.ref) refLine(svg, mt, H - mb, labelW + xs(o.ref.value), o.ref.label, 'h');
    }

    function refLine(svg, a, b, pos, label, orient) {
      if (orient === 'v') { el('line', { x1: a, x2: b, y1: pos, y2: pos, class: 'viz-ref' }, svg); text(svg, b, pos - 5, label, { class: 'viz-tick', 'text-anchor': 'end' }); }
      else { el('line', { x1: pos, x2: pos, y1: a, y2: b, class: 'viz-ref' }, svg); }
    }

    draw();
    container._redraw = draw;
  }

  let rt;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => document.querySelectorAll('.viz').forEach(c => c._redraw && c._redraw()), 150); });

  /*
   Heatmap table: o = { rows, rowHead: [{ label, html: r => string, num }], cells: [{ label, value: r => 0..1 | null, text: r => string }],
                        tail: [{ label, html: r => string, num }], onClick(r), empty }
   Cell colour: one hue, light (low) to dark (high); text turns white on dark cells.
  */
  const RAMP = ['#f1f6f2', '#d4e8da', '#a9d1b6', '#76b48d', '#3f8f60', '#1f6b42'];
  function heatColor(v) { const i = Math.max(0, Math.min(RAMP.length - 1, Math.floor(v * (RAMP.length - 1) + 0.5))); return [RAMP[i], i >= 4 ? '#fff' : '#0b2014']; }
  function heat(container, o) {
    container.classList.add('heat');
    if (!o.rows.length) { container.innerHTML = `<div class="empty">${o.empty || 'No data for this selection'}</div>`; return; }
    const th = c => `<th class="${c.num ? 'num' : ''}">${c.label}</th>`;
    const body = o.rows.map((r, i) => `<tr data-i="${i}">${(o.rowHead || []).map(c => `<td class="${c.num ? 'num' : ''}">${c.html(r)}</td>`).join('')}` +
      o.cells.map(c => { const v = c.value(r); if (v === null || v === undefined) return `<td class="hc none">${c.empty || '–'}</td>`; const [bg, fg] = heatColor(v); return `<td class="hc" style="background:${bg};color:${fg}">${c.text(r)}</td>`; }).join('') +
      (o.tail || []).map(c => `<td class="${c.num ? 'num' : ''}">${c.html(r)}</td>`).join('') + '</tr>').join('');
    const scale = RAMP.map(c => `<i style="background:${c}"></i>`).join('');
    container.innerHTML = `<div class="tbl-wrap"><table class="heat-table${o.onClick ? ' clickable' : ''}"><thead><tr>${(o.rowHead || []).map(th).join('')}${o.cells.map(c => `<th class="hc">${c.label}</th>`).join('')}${(o.tail || []).map(th).join('')}</tr></thead><tbody>${body}</tbody></table></div>` +
      `<div class="heat-key"><span>Low</span>${scale}<span>High</span><span class="none-key">– no data</span></div>`;
    if (o.onClick) container.querySelectorAll('tbody tr').forEach(tr => tr.onclick = () => o.onClick(o.rows[+tr.dataset.i]));
  }

  return { bars, compact, heat, heatColor };
})();
