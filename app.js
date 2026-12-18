// PM & Supervisor Performance Report - front end (login, roles, users, home; reports are in reports.js)
// No keys or data are stored here. Every permission is checked again in the Worker.

const API = (location.hostname === 'localhost' || location.hostname === '127.0.0.1')
  ? 'http://localhost:8790'
  : 'https://performance-report-api.candb-otto.workers.dev';

const TOKEN_KEY = 'pr.token';
const SIDEBAR_KEY = 'pr.sidebarOpen';
const PAGE_SIZE = 10;
const ROLE_LABEL = { admin: 'Admin', uploader: 'Uploader', viewer: 'Viewer', pm: 'PM', supervisor: 'Supervisor' };
const ROLE_NOTE = {
  admin: 'Users, uploads (including master data) and every report',
  uploader: 'Uploads piece rate, direct amount and lot files; sees every report',
  viewer: 'Sees every report, read only',
  pm: 'Sees only their own supervisors and tailors',
  supervisor: 'Sees only their own team',
};

const state = { user: null, needsSetup: false, people: { pms: [], sups: [] }, users: [] };
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const int = n => Math.round(Number(n) || 0).toLocaleString('en-IN');

function store(key, val) {
  try { if (val === undefined) return localStorage.getItem(key); if (val === null) localStorage.removeItem(key); else localStorage.setItem(key, val); }
  catch { return null; }
}

// ---------- API calls ----------
async function api(path, body) {
  const headers = { 'Content-Type': 'application/json' };
  const token = store(TOKEN_KEY);
  if (token) headers.Authorization = 'Bearer ' + token;
  let res;
  try { res = await fetch(API + path, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined }); }
  catch { throw new Error('Cannot reach the server. Check your internet connection and try again.'); }
  const data = await res.json().catch(() => ({ ok: false, error: 'Unexpected reply from the server.' }));
  if (res.status === 401 && !['/api/login', '/api/setup'].includes(path)) { endSession(data.error); throw new Error(data.error); }
  if (!res.ok || !data.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

// Shows a message in the box that belongs to whatever is on screen.
function say(msg, kind) {
  const u = state.user;
  const target = !u ? (state.needsSetup ? 'setupStatus' : 'authStatus') : u.mustChange ? 'firstPwStatus' : 'status';
  for (const id of ['authStatus', 'setupStatus', 'firstPwStatus', 'status']) {
    const el = $(id), show = id === target && msg;
    el.textContent = show ? msg : '';
    el.className = (id === 'status' ? '' : 'auth-status ') + 'status' + (show && kind ? ' ' + kind : '');
  }
}

// ---------- routing ----------
const TITLES = { summary: 'Summary', workers: 'Tailor Detail', kpi: 'Supervisor KPI Scorecard', wip: 'WIP by Lot and Process Stage', checks: 'Data Checks', calc: "How It's Calculated", upload: 'Upload Data', users: 'Users', masters: 'Masters', settings: 'Settings', password: 'Change Password' };
const ROUTE_ROLES = { upload: ['admin', 'uploader'], users: ['admin'], masters: ['admin'], settings: ['admin'], checks: ['admin', 'uploader', 'viewer'] };

function go(route) { if (location.hash !== '#/' + route) location.hash = '#/' + route; else render(); }
const currentRoute = () => (location.hash.replace(/^#\/?/, '') || 'summary').split('?')[0];

function render() {
  const u = state.user, authMode = !u || u.mustChange;
  $('authScreen').classList.toggle('hidden', !authMode);
  $('appShell').classList.toggle('hidden', authMode);
  $('loginForm').classList.toggle('hidden', !!u || state.needsSetup);
  $('setupForm').classList.toggle('hidden', !!u || !state.needsSetup);
  $('firstPwForm').classList.toggle('hidden', !(u && u.mustChange));
  if (authMode) {
    document.title = 'Log in · PM & Supervisor Performance';
    setTimeout(() => (u ? $('fpCurrent') : state.needsSetup ? $('suCode') : $('loginId')).focus(), 0);
    return;
  }
  let route = currentRoute();
  if (!TITLES[route] || (ROUTE_ROLES[route] && !ROUTE_ROLES[route].includes(u.role))) route = 'summary';
  if (route !== 'upload' && typeof Upload !== 'undefined' && Upload.busy()) { history.replaceState(null, '', '#/upload'); route = 'upload'; }
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('hidden', v.id !== 'view-' + route));
  document.querySelectorAll('#sidebar [data-route]').forEach(b => {
    b.classList.toggle('active', b.dataset.route === route);
    if (b.dataset.roles) b.classList.toggle('hidden', !b.dataset.roles.split(' ').includes(u.role));
  });
  $('pageTitle').textContent = TITLES[route];
  document.title = TITLES[route] + ' · PM & Supervisor Performance';
  $('userName').textContent = u.name;
  $('userRole').textContent = `${u.loginId} · ${ROLE_LABEL[u.role] || u.role}`;
  $('avatar').textContent = initials(u.name);
  say('');
  checkSheetFull();
  if (route === 'masters') Masters.show();
  if (route === 'settings') Settings.show();
  if (route === 'users') loadUsers();
  if (route === 'upload') Upload.load();
  const isReport = typeof Reports !== 'undefined' && Reports.routes.includes(route);
  $('repBar').classList.toggle('hidden', !isReport);
  if (isReport) Reports.show(route);
  if (route === 'wip' && typeof Wip !== 'undefined') Wip.show();
}
window.addEventListener('hashchange', render);

function initials(name) {
  const p = String(name).trim().split(/\s+/).filter(Boolean);
  return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
}

// ---------- session ----------
function endSession(msg, kind = 'error') {
  store(TOKEN_KEY, null);
  state.user = null;
  if (typeof Reports !== 'undefined') Reports.reset();
  if (typeof Wip !== 'undefined') Wip.reset();
  if (location.hash) history.replaceState(null, '', location.pathname);
  render();
  if (msg) say(msg, kind);
}

async function boot() {
  if (store(TOKEN_KEY)) { try { state.user = (await api('/api/me')).user; } catch { state.user = null; } }
  if (!state.user) { try { state.needsSetup = (await api('/api/status')).needsSetup; } catch (e) { render(); return say(e.message, 'error'); } }
  render();
}

function busyBtn(btn, on, text) {
  if (on) { btn.dataset.text = btn.textContent; btn.textContent = text; btn.disabled = true; }
  else { btn.textContent = btn.dataset.text || btn.textContent; btn.disabled = false; }
}

$('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const loginId = $('loginId').value.trim(), password = $('loginPw').value;
  if (!loginId || !password) return say('Enter your login ID and password.', 'error');
  busyBtn($('loginBtn'), true, 'Logging in…');
  try {
    const d = await api('/api/login', { loginId, password });
    store(TOKEN_KEY, d.token);
    state.user = d.user;
    $('loginPw').value = '';
    render();
  } catch (err) { say(err.message, 'error'); }
  busyBtn($('loginBtn'), false);
});

$('setupForm').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = e.submitter || $('setupForm').querySelector('button[type=submit]');
  busyBtn(btn, true, 'Creating…');
  try {
    await api('/api/setup', { code: $('suCode').value, name: $('suName').value.trim(), loginId: $('suLogin').value.trim(), password: $('suPw').value });
    state.needsSetup = false;
    $('loginId').value = $('suLogin').value.trim();
    $('setupForm').reset();
    render();
    say('Admin login created. Please log in.', 'ok');
  } catch (err) { say(err.message, 'error'); }
  busyBtn(btn, false);
});

async function savePassword(form) {
  const f = form.elements;
  if (f.next.value !== f.next2.value) throw new Error('The two new passwords are not the same.');
  const d = await api('/api/change-password', { currentPassword: f.current.value, newPassword: f.next.value });
  store(TOKEN_KEY, d.token);
  state.user = d.user;
  form.reset();
}

$('firstPwForm').addEventListener('submit', async e => {
  e.preventDefault();
  try { await savePassword(e.target); render(); say('Password saved.', 'ok'); } catch (err) { say(err.message, 'error'); }
});
$('pwForm').addEventListener('submit', async e => {
  e.preventDefault();
  try { await savePassword(e.target); say('Password changed. Other devices are logged out.', 'ok'); } catch (err) { say(err.message, 'error'); }
});

document.addEventListener('click', async e => {
  const out = e.target.closest('[data-logout]');
  if (out) { try { await api('/api/logout', {}); } catch {} endSession('You are logged out.', 'ok'); return; }
  const show = e.target.closest('.show-pw');
  if (show) { const inp = $(show.dataset.for); inp.type = inp.type === 'password' ? 'text' : 'password'; show.textContent = inp.type === 'password' ? 'Show' : 'Hide'; return; }
  const nav = e.target.closest('#sidebar [data-route]');
  if (nav) go(nav.dataset.route);
  const link = e.target.closest('[data-route-link]');
  if (link) go(link.dataset.routeLink);
});

$('toggle').addEventListener('click', () => {
  const open = $('sidebar').classList.toggle('collapsed') === false;
  store(SIDEBAR_KEY, open ? '1' : '0');
});
if (store(SIDEBAR_KEY) === '1') $('sidebar').classList.remove('collapsed');

// ---------- generic table: search, 10-row paging, optional row click / CSV export / extra filter ----------
// cols: { label, key, num, text(r), html(r), csv(r) }. opt: { search, empty, reset, onClick(r), exportName, extraFilter: { options, fn(r, v) } }
function table(el, cols, rows, opt = {}) {
  const st = el._st = el._st && !opt.reset ? el._st : { page: 1, search: '', extra: '' };
  const textOf = (c, r) => String(c.text ? c.text(r) : r[c.key] ?? '');
  const filtered = () => {
    const s = st.search.toLowerCase();
    let list = s ? rows.filter(r => cols.some(c => textOf(c, r).toLowerCase().includes(s))) : rows;
    if (opt.extraFilter && st.extra) list = list.filter(r => opt.extraFilter.fn(r, st.extra));
    return list;
  };
  const draw = () => {
    const list = filtered();
    const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    st.page = Math.min(st.page, pages);
    const slice = list.slice((st.page - 1) * PAGE_SIZE, st.page * PAGE_SIZE);
    const tools = opt.search || opt.exportName || opt.extraFilter;
    el.innerHTML = (tools ? `<div class="tbl-tools">${opt.search ? `<input class="srch grow" placeholder="${esc(opt.search)}" value="${esc(st.search)}">` : '<span class="grow"></span>'}` +
        (opt.extraFilter ? `<select class="xf">${opt.extraFilter.options.map(([v, t]) => `<option value="${esc(v)}"${v === st.extra ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>` : '') +
        (opt.exportName ? '<button class="btn small xp" type="button">Download CSV</button>' : '') + '</div>' : '') +
      `<div class="tbl-wrap"><table class="${opt.onClick ? 'clickable' : ''}"><thead><tr>${cols.map(c => `<th class="${c.num ? 'num' : ''}">${c.label}</th>`).join('')}</tr></thead><tbody>` +
      (slice.length ? slice.map((r, i) => `<tr data-i="${i}">${cols.map(c => `<td class="${c.num ? 'num' : ''}">${c.html ? c.html(r) : esc(textOf(c, r))}</td>`).join('')}</tr>`).join('')
        : `<tr><td colspan="${cols.length}" class="empty">${esc(opt.empty || 'Nothing yet')}</td></tr>`) +
      `</tbody></table></div>` + pager(st.page, pages, list.length);
    const srch = el.querySelector('.srch');
    if (srch) srch.oninput = () => { st.search = srch.value; st.page = 1; draw(); const n = el.querySelector('.srch'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); };
    const xf = el.querySelector('.xf');
    if (xf) xf.onchange = () => { st.extra = xf.value; st.page = 1; draw(); };
    const xp = el.querySelector('.xp');
    if (xp) xp.onclick = () => exportCsv(opt.exportName, cols, filtered());
    if (opt.onClick) el.querySelectorAll('tbody tr[data-i]').forEach(tr => tr.onclick = () => opt.onClick(slice[+tr.dataset.i]));
    el.querySelectorAll('.pager button').forEach(b => b.onclick = () => { st.page = +b.dataset.p; draw(); });
    if (opt.after) opt.after(el);
  };
  draw();
}

function exportCsv(name, cols, rows) {
  const cell = v => { const t = String(v === null || v === undefined ? '' : v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const val = (c, r) => c.csv ? c.csv(r) : c.text ? c.text(r) : r[c.key];
  const csv = [cols.map(c => cell(c.label)).join(',')].concat(rows.map(r => cols.map(c => cell(val(c, r))).join(','))).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
  a.download = `${name}${typeof Reports !== 'undefined' && Reports.periodLabel() ? ' - ' + Reports.periodLabel() : ''}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function pager(page, pages, total) {
  const nums = [];
  for (let p = 1; p <= pages; p++) if (p === 1 || p === pages || Math.abs(p - page) <= 2) nums.push(p); else if (nums[nums.length - 1] !== '…') nums.push('…');
  return `<div class="pager"><span class="info">Page ${page} of ${pages} · ${total.toLocaleString('en-IN')} rows</span><button data-p="${page - 1}" ${page <= 1 ? 'disabled' : ''}>Previous</button>${nums.map(p => p === '…' ? '<span>…</span>' : `<button data-p="${p}" class="${p === page ? 'on' : ''}">${p}</button>`).join('')}<button data-p="${page + 1}" ${page >= pages ? 'disabled' : ''}>Next</button></div>`;
}

const when = iso => iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–';
const monthName = ym => ym ? new Date(ym + '-01T00:00:00').toLocaleString('en-IN', { month: 'short', year: 'numeric' }) : '';

// Admins get a warning once per visit when the Google Sheet is nearly full.
let sheetChecked = false;
function checkSheetFull() {
  if (sheetChecked || !state.user || state.user.role !== 'admin') return;
  sheetChecked = true;
  api('/api/data-status').then(d => { if (d.cells >= d.cellWarn) say(`The Google Sheet is ${Math.round(d.cells / d.cellLimit * 100)}% full. Move the oldest months to the archive (Upload data → Archive).`); }).catch(() => {});
}

// ---------- users (admin) ----------
function roleOptions(sel) { return Object.entries(ROLE_LABEL).map(([v, t]) => `<option value="${v}"${v === sel ? ' selected' : ''}>${t}</option>`).join(''); }
function personOptions(list, sel) {
  const has = list.some(p => p.code === sel);
  return `<option value="">Choose…</option>` + (sel && !has ? `<option value="${esc(sel)}" selected>${esc(sel)} (not in master)</option>` : '') +
    list.map(p => `<option value="${esc(p.code)}"${p.code === sel ? ' selected' : ''}>${esc(p.name)} · ${esc(p.code)}</option>`).join('');
}
function showCodeFields(prefix, role) {
  $(prefix + 'PmWrap').classList.toggle('hidden', role !== 'pm');
  $(prefix + 'SupWrap').classList.toggle('hidden', role !== 'supervisor');
}
const personName = (code, list) => { const p = list.find(x => x.code === code); return p ? p.name : code; };

async function loadUsers() {
  try {
    const [u, p, a] = await Promise.all([api('/api/users'), api('/api/people'), api('/api/activity')]);
    state.users = u.users;
    state.people = p;
    $('newRole').innerHTML = roleOptions('viewer');
    $('newPm').innerHTML = personOptions(p.pms, '');
    $('newSup').innerHTML = personOptions(p.sups, '');
    showCodeFields('new', $('newRole').value);
    $('peopleNote').textContent = p.pms.length ? `Role notes: ${Object.entries(ROLE_NOTE).map(([k, v]) => `${ROLE_LABEL[k]} – ${v}`).join(' · ')}`
      : 'PM and supervisor lists come from the master data. Upload Master Data Sheet.xlsx first to create PM or Supervisor logins.';
    drawUsers();
    table($('activityTbl'), [
      { label: 'When', html: r => esc(when(r.at)) }, { label: 'User', key: 'user' }, { label: 'Action', html: r => esc(r.action.replace(/_/g, ' ')) }, { label: 'Detail', key: 'detail' },
    ], a.activity, { search: 'Search activity' });
  } catch (err) { say(err.message, 'error'); }
}

function drawUsers() {
  const { pms, sups } = state.people;
  $('userCount').textContent = `${state.users.length} users`;
  table($('userTbl'), [
    { label: 'Name', key: 'name' },
    { label: 'Login ID', key: 'loginId' },
    { label: 'Role', text: r => ROLE_LABEL[r.role] || r.role },
    { label: 'Sees', text: r => r.role === 'pm' ? 'PM: ' + personName(r.pmCode, pms) : r.role === 'supervisor' ? 'Supervisor: ' + personName(r.supCode, sups) : 'All units' },
    { label: 'Status', html: r => !r.active ? '<span class="pill muted">Off</span>' : r.locked ? '<span class="pill bad">Locked</span>' : '<span class="pill good">Active</span>' },
    { label: 'Last login', html: r => esc(when(r.lastLogin)) },
    { label: 'Actions', html: r => `<span class="actions"><button class="btn small" data-act="edit" data-id="${esc(r.loginId)}">Edit</button><button class="btn small" data-act="reset" data-id="${esc(r.loginId)}">Reset password</button><button class="btn small" data-act="${r.active ? 'off' : 'on'}" data-id="${esc(r.loginId)}">${r.active ? 'Switch off' : 'Switch on'}</button></span>` },
  ], state.users, { search: 'Search name or login ID' });
}

$('newRole').addEventListener('change', () => showCodeFields('new', $('newRole').value));
$('edRole').addEventListener('change', () => showCodeFields('ed', $('edRole').value));

function showTemp(loginId, temp, what) {
  $('tempBox').classList.remove('hidden');
  $('tempBox').innerHTML = `${what} for <b>${esc(loginId)}</b>. Temporary password: <code>${esc(temp)}</code> — give it to them; they must change it when they first log in. It is shown only once.`;
}

$('addUserForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const d = await api('/api/users', { name: $('newName').value.trim(), loginId: $('newLogin').value.trim(), role: $('newRole').value, pmCode: $('newPm').value, supCode: $('newSup').value });
    showTemp(d.loginId, d.tempPassword, 'User added');
    e.target.reset();
    loadUsers();
  } catch (err) { say(err.message, 'error'); }
});

$('userTbl').addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const u = state.users.find(x => x.loginId === b.dataset.id);
  try {
    if (b.dataset.act === 'edit') return openEdit(u);
    if (b.dataset.act === 'reset') {
      if (!confirm(`Make a new temporary password for ${u.name}? They will be logged out.`)) return;
      const d = await api('/api/users/reset-password', { loginId: u.loginId });
      showTemp(d.loginId, d.tempPassword, 'Password reset');
    } else {
      const on = b.dataset.act === 'on';
      if (!on && !confirm(`Switch off ${u.name}'s login? They will be logged out at once.`)) return;
      await api('/api/users/set-active', { loginId: u.loginId, active: on });
      say(`${u.name} is switched ${on ? 'on' : 'off'}.`, 'ok');
    }
    loadUsers();
  } catch (err) { say(err.message, 'error'); }
});

function openEdit(u) {
  $('editLogin').textContent = u.loginId;
  $('edName').value = u.name;
  $('edRole').innerHTML = roleOptions(u.role);
  $('edPm').innerHTML = personOptions(state.people.pms, u.pmCode);
  $('edSup').innerHTML = personOptions(state.people.sups, u.supCode);
  showCodeFields('ed', u.role);
  $('editDlg').dataset.id = u.loginId;
  $('editDlg').showModal();
}

$('editForm').addEventListener('submit', async e => {
  if (e.submitter && e.submitter.value !== 'save') return;
  e.preventDefault();
  try {
    await api('/api/users/update', { loginId: $('editDlg').dataset.id, name: $('edName').value.trim(), role: $('edRole').value, pmCode: $('edPm').value, supCode: $('edSup').value });
    $('editDlg').close();
    say('User saved.', 'ok');
    loadUsers();
  } catch (err) { alert(err.message); }
});

// ---------- quick access: one button per section of the open page ----------
// Built from the section headings on screen (card titles, fold-out tables), so new sections get a button by themselves.
const JumpBar = (() => {
  const bar = $('jumpBar');
  let timer = null, n = 0;
  const label = el => (el.querySelector(':scope > .card-head h2, :scope > h2, :scope > summary b, :scope > .check-head b') || el).textContent.replace(/\s+\d[\d,]*\s*$/, '').trim();
  function build() {
    const view = document.querySelector('.view:not(.hidden)');
    if (!view) { bar.classList.add('hidden'); return; }
    // How it's calculated: its group headings (Earnings, Grade check, …); other pages: each top-level card with a title.
    const groups = [...view.querySelectorAll('.calc-group')];
    const secs = (groups.length ? groups : [...view.querySelectorAll('.card, .sec-title')].filter(el => !el.parentElement.closest('.card')))
      .filter(el => el.offsetParent !== null && label(el) && (groups.length || el.matches('.sec-title') || el.querySelector(':scope > .card-head h2, :scope > h2, :scope > summary b, :scope > .check-head b')));
    if (secs.length < 2) { bar.classList.add('hidden'); bar.innerHTML = ''; return; }
    const items = secs.map(el => { if (!el.id) el.id = 'sec-' + (++n); return { id: el.id, text: label(el).slice(0, 40) }; });
    const html = '<button type="button" class="jump top" data-top="1" title="Back to the top">▲ Top</button>' +
      items.map(s => `<button type="button" class="jump" data-id="${s.id}">${esc(s.text)}</button>`).join('');
    if (bar.innerHTML !== html) bar.innerHTML = html;
    bar.classList.remove('hidden');
  }
  const later = () => { clearTimeout(timer); timer = setTimeout(build, 200); };
  new MutationObserver(ms => { if (ms.some(m => !bar.contains(m.target))) later(); })
    .observe(document.querySelector('main'), { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  bar.addEventListener('click', e => {
    const b = e.target.closest('.jump');
    if (!b) return;
    if (b.dataset.top) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const el = document.getElementById(b.dataset.id);
    if (!el) return;
    if (el.tagName === 'DETAILS') el.open = true;
    // land just below the app bar and this bar (it may wrap to two lines)
    setTimeout(() => {
      const top = el.getBoundingClientRect().top + window.scrollY - (bar.getBoundingClientRect().bottom + 8);
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }, 0);
  });
  return { build };
})();

boot();
