/**
 * app.js — views, routing and interaction for the networking CRM.
 * No inline event handlers anywhere: this file is the only script allowed by CSP.
 */

import {
  state, load, save, addContact, updateContact, removeContact,
  addCompany, removeCompany, addInsight, removeInsight,
  loadSample, fromBackup, toBackup, toCsv, wipe
} from './store.js';
import { initCopilot, openCopilot, openAiSettings, aiStatusLabel } from './ai.js';

/* ------------------------------------------------------------------ helpers */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = v => String(v ?? '').replace(/[&<>"']/g, ch => ESC[ch]);
const safeUrl = v => (/^https?:\/\//i.test(String(v || '').trim()) ? String(v).trim() : '');
const clip = (v, n) => (String(v || '').length > n ? `${String(v).slice(0, n)}…` : String(v || ''));

const parseDay = s => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
};
const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const dayDiff = (a, b) => Math.round((a - b) / 86400000);
const prettyDay = s => {
  const d = parseDay(s);
  if (!d) return '—';
  return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
};

const PAGES = new Set(['dashboard', 'contacts', 'add', 'priority', 'followups', 'calendar', 'companies', 'templates', 'insights']);
const TITLES = {
  dashboard: 'Dashboard', contacts: 'Master Contacts', add: 'Add New Contact',
  priority: 'Priority Connections', followups: 'Follow-Up Queue', calendar: 'Follow-Up Calendar',
  companies: 'Target Companies', templates: 'Outreach Templates', insights: 'Insights Journal'
};

let current = 'dashboard';
let activeContactId = null;
let ctView = 'all';
let fuView = 'all';
let coView = 'all';
let calMonth = new Date().getMonth();
let calYear = new Date().getFullYear();

const AVATARCOLORS = [
  { bg: '#162130', c: '#5b9bd5' }, { bg: '#162a1f', c: '#4caf7d' }, { bg: '#2a2318', c: '#c8a96e' },
  { bg: '#2a1515', c: '#e05c5c' }, { bg: '#1a1630', c: '#9b8fd4' }, { bg: '#162028', c: '#4bbfbf' }
];
const acolor = n => {
  let h = 0;
  for (const x of String(n || '?')) h += x.charCodeAt(0);
  return h % AVATARCOLORS.length;
};
const avClass = n => `av-${acolor(n)}`;
const initials = n => {
  const p = String(n || '?').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return '?';
  return (p[0][0] + (p[1] ? p[1][0] : '')).toUpperCase();
};

const pills = {
  status: s => {
    const m = { Connected: 'pill-connected', Following: 'pill-following', 'Not Connected': 'pill-notconn', Replied: 'pill-replied', 'Strong Connection': 'pill-strong' };
    return `<span class="pill ${m[s] || 'pill-noresp'}">${esc(s || '—')}</span>`;
  },
  priority: p => {
    const m = { High: 'pill-high', Medium: 'pill-medium', Low: 'pill-low' };
    return `<span class="pill ${m[p] || 'pill-low'}">${esc(p || '—')}</span>`;
  },
  response: r => {
    const m = { Replied: 'pill-replied', Pending: 'pill-pending', 'No Response': 'pill-noresp', 'Follow-Up Required': 'pill-fureq' };
    return `<span class="pill ${m[r] || 'pill-noresp'}">${esc(r || '—')}</span>`;
  }
};

/* -------------------------------------------------------------------- toast */

let toastTimer = null;
function toast(message, action) {
  const el = $('#toast');
  el.textContent = '';
  const span = document.createElement('span');
  span.textContent = message;
  el.append(span);
  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = action.label;
    btn.addEventListener('click', () => { el.classList.remove('show'); action.run(); }, { once: true });
    el.append(btn);
  }
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), action ? 7000 : 2600);
}

function persist() {
  try { save(); }
  catch (err) { toast(err.message); }
}

/** Snapshot → returns an undo function that restores the previous record set. */
function makeUndo() {
  const before = JSON.stringify({ ...state, meta: { ...state.meta } });
  return () => {
    fromBackup(before);
    persist();
    renderAll();
    toast('Change undone');
  };
}

/* ------------------------------------------------------------------- router */

function go(page) {
  if (!PAGES.has(page)) page = 'dashboard';
  if (location.hash === `#/${page}`) render(page);
  else location.hash = `#/${page}`;
}

const pageFromHash = () => {
  const m = /^#\/([a-z]+)$/.exec(location.hash);
  return m && PAGES.has(m[1]) ? m[1] : 'dashboard';
};

function render(page) {
  current = page;
  $$('.sb-item').forEach(b => {
    const on = b.dataset.nav === page;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  $$('.page').forEach(p => p.classList.toggle('active', p.id === `page-${page}`));
  $('#page-title').textContent = TITLES[page] || page;
  $('#sb-count').textContent = String(state.contacts.length);
  $('#demo-chip').hidden = !state.meta.demo;
  document.title = `${TITLES[page] || page} · Strategic Networking CRM`;
  closeDetail();
  closeNav();

  if (page === 'dashboard') renderDashboard();
  if (page === 'contacts') renderContacts();
  if (page === 'priority') renderPriority();
  if (page === 'followups') renderFollowUps();
  if (page === 'calendar') renderCalendar();
  if (page === 'companies') renderCompanies();
  if (page === 'templates') renderTemplates();
  if (page === 'insights') renderInsights();
  if (page === 'add' && !$('#edit-id').value) resetForm();
  $('#content').scrollTop = 0;
}

const renderAll = () => render(current);

/* ---------------------------------------------------------------- dashboard */

function renderDashboard() {
  const t = today();
  const in7 = new Date(t); in7.setDate(t.getDate() + 7);
  const high = state.contacts.filter(c => c.priority === 'High');
  const sent = state.contacts.filter(c => c.datesent);
  const replied = state.contacts.filter(c => c.response === 'Replied');
  const due = state.contacts
    .filter(c => { const d = parseDay(c.followup); return d && d >= t && d <= in7; })
    .sort((a, b) => (a.followup > b.followup ? 1 : -1));

  $('#m-total').textContent = String(state.contacts.length);
  $('#m-high').textContent = String(high.length);
  $('#m-fu').textContent = String(due.length);
  $('#m-resp').textContent = sent.length ? `${Math.round((replied.length / sent.length) * 100)}%` : '—';

  const fuEl = $('#dash-fu');
  if (!due.length) {
    fuEl.innerHTML = '<div class="empty empty-sm"><div class="empty-icon empty-icon-sm" aria-hidden="true">✓</div><div class="empty-text">No follow-ups due this week.</div></div>';
  } else {
    fuEl.innerHTML = due.slice(0, 5).map(c => {
      const ac = avClass(c.name);
      const diff = dayDiff(parseDay(c.followup), t);
      const when = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : `In ${diff}d`;
      return `<button class="dash-row" data-action="open-contact" data-id="${esc(c.id)}" type="button">
        <span class="avatar ${ac}" aria-hidden="true">${esc(initials(c.name))}</span>
        <span class="dash-row-main"><span class="dash-row-name">${esc(c.name)}</span><span class="dash-row-sub">${esc(c.company || '')}${c.role ? ` · ${esc(c.role)}` : ''}</span></span>
        <span class="dash-row-right"><span class="t11-dim">${esc(when)}</span>${pills.response(c.response)}</span>
      </button>`;
    }).join('');
  }

  const prEl = $('#dash-priority');
  if (!high.length) {
    prEl.innerHTML = '<div class="empty empty-sm"><div class="empty-icon empty-icon-sm" aria-hidden="true">◇</div><div class="empty-text">Add priority contacts to see them here.</div></div>';
  } else {
    prEl.innerHTML = high.slice(0, 5).map(c => {
      const ac = avClass(c.name);
      return `<button class="dash-row" data-action="open-contact" data-id="${esc(c.id)}" type="button">
        <span class="avatar ${ac}" aria-hidden="true">${esc(initials(c.name))}</span>
        <span class="dash-row-main"><span class="dash-row-name">${esc(c.name)}</span><span class="dash-row-sub">${esc(c.company || '')}${c.role ? ` · ${esc(c.role)}` : ''}</span></span>
        <span class="dash-row-right">${pills.status(c.status)}</span>
      </button>`;
    }).join('');
  }
}

/* ----------------------------------------------------------------- contacts */

function filteredContacts() {
  const q = ($('#c-search')?.value || '').trim().toLowerCase();
  const fs = $('#c-fstatus')?.value || '';
  const fp = $('#c-fpriority')?.value || '';
  return state.contacts.filter(c => {
    if (q && !`${c.name} ${c.company} ${c.role} ${c.industry}`.toLowerCase().includes(q)) return false;
    if (fs && c.status !== fs) return false;
    if (fp && c.priority !== fp) return false;
    if (ctView === 'mentor' && !['Mentorship', 'Alumni Network'].includes(c.benefit)) return false;
    if (ctView === 'recruiter' && !/hr|recruit/i.test(c.role || '')) return false;
    if (ctView === 'consulting' && !/consult|strateg/i.test(`${c.industry} ${c.role}`)) return false;
    return true;
  });
}

function renderContacts() {
  const list = filteredContacts();
  const tbody = $('#c-tbody');
  const empty = $('#c-empty');
  $('#sb-count').textContent = String(state.contacts.length);
  if (!list.length) {
    tbody.innerHTML = '';
    empty.hidden = false;
    empty.querySelector('.empty-text').textContent = state.contacts.length
      ? 'No contacts match these filters.'
      : 'No contacts yet — add your first connection, or load sample data from Data & backup.';
    return;
  }
  empty.hidden = true;
  tbody.innerHTML = list.map(c => `<tr data-action="open-contact" data-id="${esc(c.id)}" tabindex="0">
    <td>${esc(c.name)}</td><td>${esc(c.company || '—')}</td><td>${esc(c.role || '—')}</td><td>${esc(c.industry || '—')}</td>
    <td>${pills.status(c.status)}</td><td>${pills.priority(c.priority)}</td><td>${pills.response(c.response)}</td>
    <td class="mono11">${esc(prettyDay(c.followup))}</td>
    <td class="t11">${esc(c.interaction || '—')}</td>
  </tr>`).join('');
}

/* ----------------------------------------------------------------- priority */

function renderPriority() {
  const high = state.contacts.filter(c => c.priority === 'High');
  const tbody = $('#pr-tbody');
  const empty = $('#pr-empty');
  if (!high.length) { tbody.innerHTML = ''; empty.hidden = false; return; }
  empty.hidden = true;
  tbody.innerHTML = high.map(c => `<tr data-action="open-contact" data-id="${esc(c.id)}" tabindex="0">
    <td>${esc(c.name)}</td><td>${esc(c.company || '—')}</td><td>${esc(c.role || '—')}</td>
    <td>${pills.priority(c.priority)}</td><td>${pills.status(c.status)}</td>
    <td class="t11">${esc(c.benefit || '—')}</td>
    <td class="mono11">${esc(prettyDay(c.followup))}</td>
  </tr>`).join('');
}

/* ---------------------------------------------------------------- follow-ups */

function renderFollowUps() {
  const t = today();
  const in7 = new Date(t); in7.setDate(t.getDate() + 7);
  let list = state.contacts.filter(c => c.response === 'Replied' || c.response === 'Pending' || c.response === 'Follow-Up Required' || c.followup);
  if (fuView === 'week') list = list.filter(c => { const d = parseDay(c.followup); return d && d >= t && d <= in7; });
  if (fuView === 'overdue') list = list.filter(c => { const d = parseDay(c.followup); return d && d < t; });
  list.sort((a, b) => (a.followup || '9999') > (b.followup || '9999') ? 1 : -1);

  const tbody = $('#fu-tbody');
  const empty = $('#fu-empty');
  if (!list.length) { tbody.innerHTML = ''; empty.hidden = false; return; }
  empty.hidden = true;
  tbody.innerHTML = list.map(c => `<tr data-action="open-contact" data-id="${esc(c.id)}" tabindex="0">
    <td>${esc(c.name)}</td><td>${esc(c.company || '—')}</td>
    <td class="mono11">${esc(prettyDay(c.followup))}</td>
    <td>${pills.response(c.response)}</td><td>${pills.priority(c.priority)}</td>
    <td class="note-cell">${esc(c.notes || '—')}</td>
  </tr>`).join('');
}

/* ----------------------------------------------------------------- calendar */

function renderCalendar() {
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  $('#cal-title').textContent = `${MONTHS[calMonth]} ${calYear}`;
  const t = today();

  const byDate = new Map();
  for (const c of state.contacts) {
    if (!c.followup) continue;
    if (!byDate.has(c.followup)) byDate.set(c.followup, []);
    byDate.get(c.followup).push(c);
  }

  let html = DAYS.map(d => `<div class="cal-day-label">${d}</div>`).join('');
  const first = new Date(calYear, calMonth, 1).getDay();
  const days = new Date(calYear, calMonth + 1, 0).getDate();
  const prevDays = new Date(calYear, calMonth, 0).getDate();
  for (let i = 0; i < first; i++) html += `<div class="cal-cell other"><div class="cal-num">${prevDays - first + i + 1}</div></div>`;
  for (let d = 1; d <= days; d++) {
    const key = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const dt = new Date(calYear, calMonth, d); dt.setHours(0, 0, 0, 0);
    const evs = byDate.get(key) || [];
    html += `<div class="cal-cell${dt.getTime() === t.getTime() ? ' today' : ''}"><div class="cal-num">${d}</div>
      ${evs.map(c => `<button class="cal-event" type="button" data-action="open-contact" data-id="${esc(c.id)}" title="${esc(c.name)}">${esc(String(c.name).split(' ')[0])}</button>`).join('')}
    </div>`;
  }
  const rem = (7 - ((first + days) % 7)) % 7;
  for (let i = 1; i <= rem; i++) html += `<div class="cal-cell other"><div class="cal-num">${i}</div></div>`;
  $('#cal-grid').innerHTML = html;
}

/* ---------------------------------------------------------------- companies */

function renderCompanies() {
  let list = state.companies;
  if (coView === 'dream') list = state.companies.filter(c => c.priority === 'High');
  if (coView === 'applied') list = state.companies.filter(c => ['Applied', 'Interviewing', 'Offer'].includes(c.appstatus));
  const el = $('#co-cards');
  const empty = $('#co-empty');
  if (!list.length) { el.innerHTML = ''; empty.hidden = false; return; }
  empty.hidden = true;
  el.innerHTML = list.map(c => `<article class="co-card">
    <div class="co-top"><div class="co-name">${esc(c.name)}</div>${pills.priority(c.priority)}</div>
    <div class="co-role">${esc(c.industry || '')}${c.role ? ` · ${esc(c.role)}` : ''}</div>
    <div class="co-tags"><span class="pill pill-medium">${esc(c.appstatus || 'Researching')}</span><span class="pill pill-noresp">${esc(c.hirstatus || 'Unknown')}</span></div>
    ${c.why ? `<div class="co-why">${esc(c.why)}</div>` : ''}
    ${c.skills ? `<div class="co-skills">Skills needed: ${esc(c.skills)}</div>` : ''}
    <button class="co-rm" type="button" data-action="remove-company" data-id="${esc(c.id)}" aria-label="Remove ${esc(c.name)}">Remove</button>
  </article>`).join('');
}

/* ----------------------------------------------------------------- templates */

const TEMPLATES = [
  { title: 'Cold Outreach — Industry Professional', tag: 'LinkedIn DM', body: `Hi [Name],

I came across your profile while researching [Company / Industry] and was genuinely impressed by your trajectory at [Company].

I'm currently a PGDM student at [Institute], building a career in [field]. I'd love to get 15 minutes of your time to understand your journey and hear any advice you'd offer someone just starting out.

Would you be open to a brief chat this week or next?

Thank you for considering this.

Best regards,
Atul Raj Prasad` },
  { title: 'Alumni Outreach — Warm Connection', tag: 'LinkedIn DM', body: `Hi [Name],

I noticed we're both connected to [Institute / College] — always great to come across a fellow alumnus.

I'm currently in my PGDM at [Institute] and am keenly interested in [field / role]. I've been following your career at [Company] and would love to hear about your transition from campus to industry.

Would you have 15–20 minutes for a call at your convenience?

Thank you,
Atul Raj Prasad` },
  { title: 'Referral Request — After Building Rapport', tag: 'LinkedIn DM / Email', body: `Hi [Name],

Thank you again for our conversation last [week / month] — your insights on [topic] were genuinely valuable and I've been acting on them.

I noticed that [Company] is looking for a [Role], which aligns closely with my background in [skill / domain]. I was wondering if you'd be comfortable referring me or pointing me toward the right person on the recruiting team.

I understand this is a significant ask — please do say no if it doesn't feel right. Either way, I deeply value the connection we've built.

Warm regards,
Atul Raj Prasad` },
  { title: 'Follow-Up After No Response', tag: 'Follow-Up', body: `Hi [Name],

I wanted to follow up on my earlier message — completely understand if things have been busy.

If you'd have even 10 minutes at some point, I'd still love to hear about your experience at [Company]. If now isn't the right time, I'm happy to reconnect whenever suits you.

Thank you for your time.

Best,
Atul Raj Prasad` },
  { title: 'Thank You After a Call', tag: 'Post-Conversation', body: `Hi [Name],

Thank you so much for taking the time to speak with me today. It was one of the most insightful conversations I've had — your perspective on [specific topic] gave me a great deal to reflect on.

I'll be working on [action you committed to] and would love to share an update with you down the line.

Thank you again for your generosity with your time.

Warm regards,
Atul Raj Prasad` },
  { title: 'Networking Request — No Specific Agenda', tag: 'Networking', body: `Hi [Name],

I've been following your work at [Company] and find your perspective on [topic] particularly thoughtful.

I'm a PGDM student with a serious interest in [field] — no specific ask, just genuinely curious about your path and what you're currently working on.

Would a 15-minute informal chat work at any point this month?

Thank you,
Atul Raj Prasad` }
];

function renderTemplates() {
  $('#tmpl-list').innerHTML = TEMPLATES.map((t, i) => `<div class="tmpl-item">
    <button class="tmpl-header" type="button" data-action="toggle-template" data-index="${i}" aria-expanded="false" aria-controls="tmpl-b-${i}">
      <span class="tmpl-header-left">
        <span class="tmpl-title">${esc(t.title)}</span>
        <span class="pill pill-medium ml8">${esc(t.tag)}</span>
      </span>
      <svg class="tmpl-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
    </button>
    <div class="tmpl-body" id="tmpl-b-${i}">
      <pre class="tmpl-text">${esc(t.body)}</pre>
      <button class="tb-btn" type="button" data-action="copy-template" data-index="${i}">Copy to clipboard</button>
    </div>
  </div>`).join('');
}

/* ------------------------------------------------------------------ insights */

const INSCATS = ['Recruiter Advice', 'Conversation Lesson', 'Skills Recommended', 'Interview Insight', 'Pattern Noticed'];

function renderInsights() {
  const grid = $('#insights-grid');
  grid.innerHTML = INSCATS.map((cat, ci) => {
    const items = state.insights.filter(i => i.cat === cat);
    return `<div class="insight-card">
      <div class="insight-card-header">
        <span class="insight-dot dot-${ci}" aria-hidden="true"></span>
        <h3 class="insight-card-title">${esc(cat)}</h3>
      </div>
      <div class="insight-entries">
        ${items.map(i => `<div class="insight-entry">
          <div class="insight-entry-text">${esc(i.text)}</div>
          <button class="insight-rm" type="button" data-action="remove-insight" data-id="${esc(i.id)}" title="Remove insight" aria-label="Remove insight">✕</button>
        </div>`).join('')}
        ${items.length ? '' : '<div class="insight-empty">No entries yet.</div>'}
      </div>
    </div>`;
  }).join('');
}

/* -------------------------------------------------------------- contact form */

function readForm() {
  const val = id => $(`#${id}`).value.trim();
  return {
    name: val('f-name'), company: val('f-company'), role: val('f-role'), industry: val('f-industry'),
    linkedin: safeUrl(val('f-linkedin')), status: $('#f-status').value, priority: $('#f-priority').value,
    interaction: $('#f-interaction').value, response: $('#f-response').value,
    datesent: val('f-datesent'), followup: val('f-followup'), benefit: $('#f-benefit').value,
    referral: $('#f-referral').value, common: val('f-common'), message: val('f-message'),
    notes: val('f-notes'), insight: val('f-insight'), lastdate: val('f-lastdate'), warmup: val('f-warmup')
  };
}

function resetForm() {
  $('#contact-form').reset();
  $('#edit-id').value = '';
  $('#form-h2').textContent = 'Add New Contact';
  $('#form-error').hidden = true;
}

function submitContact(e) {
  e.preventDefault();
  const data = readForm();
  const errEl = $('#form-error');
  if (!data.name) {
    errEl.textContent = 'A name is required.';
    errEl.hidden = false;
    $('#f-name').focus();
    return;
  }
  errEl.hidden = true;
  const id = $('#edit-id').value;
  if (id) {
    updateContact(id, data);
    persist();
    toast('Contact updated');
  } else {
    addContact(data);
    persist();
    toast('Contact saved');
  }
  resetForm();
  go('contacts');
  renderContacts();
}

/* ---------------------------------------------------------------- detail panel */

function openDetail(id) {
  const c = state.contacts.find(x => x.id === id);
  if (!c) return;
  activeContactId = id;
  const ac = avClass(c.name);
  const field = (label, val, mono) => val
    ? `<div class="d-field"><div class="d-field-label">${esc(label)}</div><div class="d-field-val${mono ? ' mono12' : ''}">${esc(val)}</div></div>`
    : '';
  const link = safeUrl(c.linkedin);

  $('#detail-inner').innerHTML = `
    <div class="d-avatar ${ac}" aria-hidden="true">${esc(initials(c.name))}</div>
    <h3 class="d-name" id="detail-title">${esc(c.name)}</h3>
    <div class="d-role">${esc(c.role || '')}${c.company ? ` · ${esc(c.company)}` : ''}</div>
    <div class="d-pills">${pills.priority(c.priority)}${pills.status(c.status)}${pills.response(c.response)}</div>
    <hr class="d-sep">
    ${field('Industry', c.industry)}${field('Interaction Level', c.interaction)}${field('Potential Benefit', c.benefit)}${field('Referral Potential', c.referral)}
    <hr class="d-sep">
    ${field('Date Sent', prettyDay(c.datesent), true)}${field('Follow-Up Date', prettyDay(c.followup), true)}${field('Last Interaction', prettyDay(c.lastdate), true)}
    <hr class="d-sep">
    ${link ? `<div class="d-field"><div class="d-field-label">LinkedIn</div><a class="d-link" href="${esc(link)}" target="_blank" rel="noopener noreferrer">View profile ↗</a></div>` : ''}
    ${field('Common Ground', c.common)}
    ${c.notes ? `<div class="d-field"><div class="d-field-label">Notes</div><div class="d-field-val prewrap">${esc(c.notes)}</div></div>` : ''}
    ${field('Last Insight', c.insight)}${field('Warm-Up Actions', c.warmup)}
    <hr class="d-sep">
    <div class="d-actions">
      <button class="tb-btn flex1" type="button" data-action="edit-contact" data-id="${esc(c.id)}">Edit</button>
      <button class="tb-btn flex1" type="button" data-action="draft-for-contact" data-id="${esc(c.id)}">Draft message</button>
      <button class="tb-btn btn-danger" type="button" data-action="delete-contact" data-id="${esc(c.id)}">Delete</button>
    </div>`;

  const panel = $('#detail');
  panel.hidden = false;
  panel.classList.add('open');
  panel.setAttribute('aria-hidden', 'false');
}

function closeDetail() {
  activeContactId = null;
  const panel = $('#detail');
  if (!panel.hidden) {
    panel.classList.remove('open');
    panel.hidden = true;
  }
}

function editContact(id) {
  const c = state.contacts.find(x => x.id === id);
  if (!c) return;
  closeDetail();
  go('add');
  $('#form-h2').textContent = 'Edit Contact';
  $('#edit-id').value = c.id;
  const map = {
    name: 'f-name', company: 'f-company', role: 'f-role', industry: 'f-industry', linkedin: 'f-linkedin',
    common: 'f-common', message: 'f-message', notes: 'f-notes', insight: 'f-insight', warmup: 'f-warmup',
    datesent: 'f-datesent', followup: 'f-followup', lastdate: 'f-lastdate'
  };
  for (const [key, domId] of Object.entries(map)) $(`#${domId}`).value = c[key] || '';
  const selects = { status: 'f-status', priority: 'f-priority', interaction: 'f-interaction', response: 'f-response', benefit: 'f-benefit', referral: 'f-referral' };
  for (const [key, domId] of Object.entries(selects)) $(`#${domId}`).value = c[key] || '';
}

function deleteContact(id) {
  const c = state.contacts.find(x => x.id === id);
  if (!c) return;
  if (!confirm(`Delete ${c.name}? You can undo this straight after.`)) return;
  const undo = makeUndo();
  removeContact(id);
  persist();
  closeDetail();
  renderAll();
  toast('Contact removed', { label: 'Undo', run: undo });
}

/* ------------------------------------------------------------------ companies */

function submitCompany(e) {
  e.preventDefault();
  const name = $('#co-name').value.trim();
  if (!name) { $('#co-name').focus(); return; }
  addCompany({
    name, industry: $('#co-industry').value.trim(), role: $('#co-role').value.trim(),
    priority: $('#co-priority').value, appstatus: $('#co-appstatus').value,
    hirstatus: $('#co-hirstatus').value, why: $('#co-why').value.trim(), skills: $('#co-skills').value.trim()
  });
  persist();
  $('#co-form').reset();
  $('#co-form').hidden = true;
  renderCompanies();
  toast('Company saved');
}

/* --------------------------------------------------------- data & backup */

function openDataDialog() {
  const dlg = $('#dlg-data');
  const saved = state.meta.updatedAt ? new Date(state.meta.updatedAt).toLocaleString() : 'not yet';
  $('#dlg-meta').textContent = `${state.contacts.length} contacts · ${state.companies.length} companies · ${state.insights.length} insights · last saved ${saved}`;
  $('#demo-btn-label').textContent = state.meta.demo ? 'Remove sample data' : 'Load sample data';
  if (!dlg.open) dlg.showModal();
}

function download(filename, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

const stamp = () => new Date().toISOString().slice(0, 10);

function toggleDemo() {
  $('#dlg-data').close();
  if (state.meta.demo) {
    wipe();
    persist();
    renderAll();
    toast('Sample data removed');
    return;
  }
  if (state.contacts.length && !confirm('Replace your current records with sample data? Export a backup first if unsure.')) return;
  loadSample();
  persist();
  renderAll();
  toast('Sample data loaded — explore freely, then clear it');
}

function wipeAll() {
  if (!confirm('Erase every contact, company and insight from this browser?')) return;
  const undo = makeUndo();
  wipe();
  persist();
  renderAll();
  $('#dlg-data').close();
  toast('All data erased', { label: 'Undo', run: undo });
}

async function importFile(file) {
  try {
    const text = await file.text();
    fromBackup(text);
    persist();
    renderAll();
    toast(`Restored ${state.contacts.length} contacts`);
  } catch (err) {
    toast(err.message || 'Could not read that file.');
  }
}

/* -------------------------------------------------------------------- events */

function openNav() {
  $('#sidebar').classList.add('open');
  $('#nav-scrim').classList.add('show');
  $('.nav-toggle').setAttribute('aria-expanded', 'true');
}
function closeNav() {
  $('#sidebar').classList.remove('open');
  $('#nav-scrim').classList.remove('show');
  $('.nav-toggle').setAttribute('aria-expanded', 'false');
}

function onClick(e) {
  const navEl = e.target.closest('[data-nav]');
  if (navEl) { e.preventDefault(); go(navEl.dataset.nav); return; }

  const el = e.target.closest('[data-action]');
  if (!el) return;
  const id = el.dataset.id;
  const action = el.dataset.action;

  switch (action) {
    case 'toggle-nav': return $('#sidebar').classList.contains('open') ? closeNav() : openNav();
    case 'close-nav': return closeNav();
    case 'open-data': return openDataDialog();
    case 'open-ai': return openCopilot();
    case 'open-ai-settings': return openAiSettings();
    case 'close-ai-settings': return $('#dlg-ai').close();
    case 'close-detail': return closeDetail();
    case 'reset-form': return resetForm();
    case 'prev-month': calMonth--; if (calMonth < 0) { calMonth = 11; calYear--; } return renderCalendar();
    case 'next-month': calMonth++; if (calMonth > 11) { calMonth = 0; calYear++; } return renderCalendar();
    case 'toggle-co-form': {
      const f = $('#co-form');
      f.hidden = !f.hidden;
      if (!f.hidden) $('#co-name').focus();
      return;
    }
    case 'open-contact': return openDetail(id);
    case 'edit-contact': return editContact(id);
    case 'delete-contact': return deleteContact(id);
    case 'remove-company': {
      const co = state.companies.find(x => x.id === id);
      if (!co || !confirm(`Remove ${co.name}?`)) return;
      const undo = makeUndo();
      removeCompany(id);
      persist();
      renderCompanies();
      return toast('Company removed', { label: 'Undo', run: undo });
    }
    case 'remove-insight': {
      const undo = makeUndo();
      removeInsight(id);
      persist();
      renderInsights();
      return toast('Insight removed', { label: 'Undo', run: undo });
    }
    case 'toggle-template': {
      const body = $(`#tmpl-b-${el.dataset.index}`);
      const open = body.classList.toggle('open');
      el.setAttribute('aria-expanded', String(open));
      el.classList.toggle('open', open);
      return;
    }
    case 'copy-template': {
      const t = TEMPLATES[Number(el.dataset.index)];
      if (!t) return;
      navigator.clipboard?.writeText(t.body).then(
        () => { el.textContent = 'Copied ✓'; setTimeout(() => { el.textContent = 'Copy to clipboard'; }, 2000); },
        () => toast('Clipboard blocked by the browser — select the text and copy manually.')
      );
      return;
    }
    case 'export-json': $('#dlg-data').close(); download(`networking-crm-backup-${stamp()}.json`, toBackup(), 'application/json'); return toast('Backup downloaded');
    case 'export-csv':
      $('#dlg-data').close();
      if (!state.contacts.length) return toast('No contacts to export');
      download(`networking-crm-contacts-${stamp()}.csv`, toCsv(), 'text/csv;charset=utf-8');
      return toast('CSV downloaded');
    case 'import-json': return $('#import-file').click();
    case 'toggle-demo': return toggleDemo();
    case 'wipe': return wipeAll();
    case 'draft-for-contact': {
      closeDetail();
      openCopilot();
      window.dispatchEvent(new CustomEvent('crm:draft', { detail: { id } }));
      return;
    }
    default: return;
  }
}

function onKeydown(e) {
  if (e.key === 'Escape') {
    closeDetail();
    closeNav();
  }
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('tr[data-action]')) {
    e.preventDefault();
    e.target.click();
  }
}

function bindEvents() {
  document.addEventListener('click', onClick);
  document.addEventListener('keydown', onKeydown);
  window.addEventListener('hashchange', () => render(pageFromHash()));

  $('#contact-form').addEventListener('submit', submitContact);
  $('#co-form').addEventListener('submit', submitCompany);

  $('#c-search').addEventListener('input', renderContacts);
  $('#c-fstatus').addEventListener('change', renderContacts);
  $('#c-fpriority').addEventListener('change', renderContacts);

  $$('[data-ct-view]').forEach(btn => btn.addEventListener('click', () => {
    ctView = btn.dataset.ctView;
    $$('[data-ct-view]').forEach(b => { b.classList.toggle('active', b === btn); b.setAttribute('aria-selected', String(b === btn)); });
    renderContacts();
  }));
  $$('[data-fu-view]').forEach(btn => btn.addEventListener('click', () => {
    fuView = btn.dataset.fuView;
    $$('[data-fu-view]').forEach(b => { b.classList.toggle('active', b === btn); b.setAttribute('aria-selected', String(b === btn)); });
    renderFollowUps();
  }));
  $$('[data-co-view]').forEach(btn => btn.addEventListener('click', () => {
    coView = btn.dataset.coView;
    $$('[data-co-view]').forEach(b => { b.classList.toggle('active', b === btn); b.setAttribute('aria-selected', String(b === btn)); });
    renderCompanies();
  }));

  $('#insight-form').addEventListener('submit', e => {
    e.preventDefault();
    const text = $('#ins-text').value.trim();
    if (!text) return $('#ins-text').focus();
    addInsight($('#ins-cat').value, text);
    persist();
    $('#ins-text').value = '';
    renderInsights();
    toast('Insight added');
  });

  $('#import-file').addEventListener('change', e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    $('#dlg-data').close();
    importFile(file);
  });

  // Close the mobile drawer when a destination is picked.
  $$('.sb-item').forEach(b => b.addEventListener('click', closeNav));
}

/* ------------------------------------------------------------------- AI glue */

function snapshot() {
  const t = today();
  const compact = state.contacts.slice(0, 60).map(c => ({
    id: c.id, name: c.name, company: c.company, role: c.role, industry: c.industry,
    status: c.status, priority: c.priority, response: c.response, interaction: c.interaction,
    datesent: c.datesent, followup: c.followup, benefit: c.benefit, referral: c.referral,
    lastdate: c.lastdate, common: clip(c.common, 160), notes: clip(c.notes, 320),
    insight: clip(c.insight, 200)
  }));
  const sent = state.contacts.filter(c => c.datesent).length;
  const replied = state.contacts.filter(c => c.response === 'Replied').length;
  return {
    today: `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`,
    contacts: compact,
    contactsOmitted: Math.max(0, state.contacts.length - compact.length),
    companies: state.companies.map(c => ({ name: c.name, industry: c.industry, role: c.role, priority: c.priority, appstatus: c.appstatus, hirstatus: c.hirstatus, why: clip(c.why, 160), skills: clip(c.skills, 120) })),
    insights: state.insights.slice(0, 40).map(i => ({ cat: i.cat, text: clip(i.text, 200) })),
    stats: {
      contacts: state.contacts.length, highPriority: state.contacts.filter(c => c.priority === 'High').length,
      outreachSent: sent, replied, responseRate: sent ? `${Math.round((replied / sent) * 100)}%` : 'n/a'
    }
  };
}

/** Applies validated copilot operations. Returns a short report per operation. */
function applyOps(ops) {
  if (!Array.isArray(ops) || !ops.length) return { applied: 0, report: [] };
  const undo = makeUndo();
  const report = [];
  let applied = 0;

  for (const op of ops) {
    try {
      if (!op || typeof op !== 'object') continue;
      const contact = op.contactId ? state.contacts.find(c => c.id === op.contactId) : null;

      switch (op.op) {
        case 'set_followup': {
          if (!contact || !parseDay(op.date)) { report.push(`skipped follow-up for unknown contact`); break; }
          contact.followup = op.date;
          report.push(`follow-up for ${contact.name} → ${op.date}`);
          applied++;
          break;
        }
        case 'set_priority': {
          const valid = ['High', 'Medium', 'Low'];
          if (!contact || !valid.includes(op.priority)) { report.push('skipped priority change'); break; }
          contact.priority = op.priority;
          report.push(`${contact.name} priority → ${op.priority}`);
          applied++;
          break;
        }
        case 'set_response': {
          const valid = ['Pending', 'Replied', 'No Response', 'Follow-Up Required'];
          if (!contact || !valid.includes(op.response)) { report.push('skipped response change'); break; }
          contact.response = op.response;
          report.push(`${contact.name} response → ${op.response}`);
          applied++;
          break;
        }
        case 'add_note': {
          if (!contact || !op.text) { report.push('skipped note'); break; }
          const line = `[${new Date().toISOString().slice(0, 10)}] ${String(op.text).slice(0, 500)}`;
          contact.notes = contact.notes ? `${contact.notes}\n${line}` : line;
          report.push(`note added to ${contact.name}`);
          applied++;
          break;
        }
        case 'add_insight': {
          if (!op.text) { report.push('skipped empty insight'); break; }
          addInsight(INSCATS.includes(op.category) ? op.category : 'Conversation Lesson', String(op.text).slice(0, 500));
          report.push('insight added');
          applied++;
          break;
        }
        case 'add_contact': {
          if (!op.name) { report.push('skipped contact without a name'); break; }
          addContact({
            name: String(op.name), company: String(op.company || ''), role: String(op.role || ''),
            industry: String(op.industry || ''), priority: ['High', 'Medium', 'Low'].includes(op.priority) ? op.priority : 'Medium',
            status: 'Not Connected', response: 'Pending', interaction: 'None', notes: String(op.note || '')
          });
          report.push(`contact added: ${op.name}`);
          applied++;
          break;
        }
        default:
          break;
      }
    } catch (err) {
      report.push(`error: ${err.message}`);
    }
  }

  if (applied) {
    persist();
    renderAll();
    window.__crmUndo = undo;
  }
  return { applied, report };
}

/* --------------------------------------------------------------------- boot */

load();
bindEvents();
render(pageFromHash());
if (!location.hash) history.replaceState(null, '', '#/dashboard');

initCopilot({
  getSnapshot: snapshot,
  getActiveContact: () => (activeContactId ? state.contacts.find(c => c.id === activeContactId) || null : null),
  applyOps,
  notify: toast,
  statusLabel: aiStatusLabel,
  refreshStatus: () => { const el = $('#cop-model'); if (el) el.textContent = aiStatusLabel(); }
});

// Small courtesy: first-time visitors get a populated demo instead of an empty shell.
let firstVisit = false;
try { firstVisit = localStorage.getItem('nvcrm.v2.seen') !== '1'; } catch { /* storage blocked */ }
if (!state.contacts.length && !state.companies.length && firstVisit) {
  try {
    localStorage.setItem('nvcrm.v2.seen', '1');
    loadSample();
    persist();
    renderAll();
    toast('Loaded sample data — clear it any time from Data & backup', {
      label: 'Clear', run: () => { wipe(); persist(); renderAll(); toast('Sample data cleared'); }
    });
  } catch { /* storage unavailable: stay empty */ }
}
