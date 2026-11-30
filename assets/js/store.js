/**
 * store.js — single source of truth for CRM records.
 *
 * Responsibilities
 *  - read/write a versioned record set in localStorage
 *  - survive corrupt or hand-edited storage instead of bricking the app
 *  - whitelist fields on import (no prototype pollution, no unknown keys)
 *  - seed/clear optional sample data
 */

const KEY = 'nvcrm.v2.state';
const CORRUPT_KEY = 'nvcrm.v2.corrupt';

export const SCHEMA = 2;

export const CONTACT_FIELDS = [
  'name', 'company', 'role', 'industry', 'linkedin', 'status', 'priority',
  'interaction', 'response', 'datesent', 'followup', 'benefit', 'referral',
  'common', 'message', 'notes', 'insight', 'lastdate', 'warmup'
];
const COMPANY_FIELDS = ['name', 'industry', 'role', 'priority', 'appstatus', 'hirstatus', 'why', 'skills'];
const INSIGHT_FIELDS = ['cat', 'text'];

export const state = {
  schema: SCHEMA,
  contacts: [],
  companies: [],
  insights: [],
  meta: { demo: false, createdAt: null, updatedAt: null }
};

export function uid(prefix = 'c') {
  const rand = crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
  return `${prefix}_${Date.now().toString(36)}${rand}`;
}

const str = (v, max = 4000) => (typeof v === 'string' ? v.slice(0, max) : v == null ? '' : String(v).slice(0, max));
const isoDay = v => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
// Guard against regex coercion: /^\w+$/.test(undefined) is true because it stringifies.
const validId = v => typeof v === 'string' && /^[\w-]{1,64}$/.test(v);

function pick(raw, fields) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const f of fields) {
    if (!Object.prototype.hasOwnProperty.call(raw, f)) continue;
    out[f] = isoDay(str(raw[f], 500)) === '' && /date|followup/.test(f) ? '' : str(raw[f], 5000);
  }
  return out;
}

export function normaliseContact(raw) {
  const c = pick(raw, CONTACT_FIELDS);
  c.id = validId(raw?.id) ? raw.id : uid();
  c.name = c.name || 'Unnamed contact';
  c.status = c.status || 'Not Connected';
  c.priority = c.priority || 'Medium';
  c.response = c.response || 'Pending';
  c.interaction = c.interaction || 'None';
  return c;
}

export function normaliseCompany(raw) {
  const c = pick(raw, COMPANY_FIELDS);
  c.id = validId(raw?.id) ? raw.id : uid('co');
  c.name = c.name || 'Unnamed company';
  c.priority = c.priority || 'Medium';
  c.appstatus = c.appstatus || 'Researching';
  c.hirstatus = c.hirstatus || 'Unknown';
  return c;
}

export function normaliseInsight(raw) {
  const i = pick(raw, INSIGHT_FIELDS);
  i.id = validId(raw?.id) ? raw.id : uid('i');
  i.cat = i.cat || 'Conversation Lesson';
  i.text = i.text || '';
  return i;
}

function adopt(payload) {
  if (!payload || typeof payload !== 'object') throw new Error('Backup is not a valid object.');
  const contacts = Array.isArray(payload.contacts) ? payload.contacts.map(normaliseContact) : [];
  const companies = Array.isArray(payload.companies) ? payload.companies.map(normaliseCompany) : [];
  const insights = Array.isArray(payload.insights) ? payload.insights.map(normaliseInsight) : [];
  state.schema = SCHEMA;
  state.contacts = contacts;
  state.companies = companies;
  state.insights = insights;
  state.meta = {
    demo: Boolean(payload.meta?.demo),
    createdAt: typeof payload.meta?.createdAt === 'string' ? payload.meta.createdAt : new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  return state;
}

export function load() {
  state.meta.createdAt = new Date().toISOString();
  let raw;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return state; // private mode / storage blocked: run in-memory
  }
  if (!raw) return state;
  try {
    adopt(JSON.parse(raw));
  } catch (err) {
    // Keep the unreadable payload so a user can still recover it by hand.
    try { localStorage.setItem(CORRUPT_KEY, raw); } catch { /* ignore */ }
    console.warn('Stored CRM data could not be read. A copy was kept under', CORRUPT_KEY, err);
  }
  return state;
}

export function save() {
  state.meta.updatedAt = new Date().toISOString();
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch (err) {
    const quota = err && (err.name === 'QuotaExceededError' || err.code === 22);
    throw new Error(quota
      ? 'This browser’s storage is full. Export a backup, then remove some records.'
      : 'Could not save to this browser’s storage. Export a backup to be safe.', { cause: err });
  }
}

/* ------------------------------------------------------------------ records */

export function addContact(data) {
  const c = normaliseContact({ ...data, id: uid() });
  state.contacts.unshift(c);
  return c;
}

export function updateContact(id, patch) {
  const c = state.contacts.find(x => x.id === id);
  if (!c) return null;
  Object.assign(c, pick({ ...c, ...patch }, CONTACT_FIELDS));
  return c;
}

export function removeContact(id) {
  const i = state.contacts.findIndex(x => x.id === id);
  if (i < 0) return null;
  return state.contacts.splice(i, 1)[0];
}

export function addCompany(data) {
  const c = normaliseCompany({ ...data, id: uid('co') });
  state.companies.unshift(c);
  return c;
}

export function removeCompany(id) {
  const i = state.companies.findIndex(x => x.id === id);
  if (i < 0) return null;
  return state.companies.splice(i, 1)[0];
}

export function addInsight(cat, text) {
  const i = normaliseInsight({ cat, text: String(text || '').trim(), id: uid('i') });
  if (!i.text) return null;
  state.insights.unshift(i);
  return i;
}

export function removeInsight(id) {
  const i = state.insights.findIndex(x => x.id === id);
  if (i < 0) return null;
  return state.insights.splice(i, 1)[0];
}

export function replaceAll(next) {
  adopt(next);
}

export function wipe() {
  state.contacts = [];
  state.companies = [];
  state.insights = [];
  state.meta = { demo: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
}

/* -------------------------------------------------------------- sample data */

const dayOffset = n => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function sampleData() {
  const contacts = [
    { name: 'Priya Mehta', company: 'McKinsey & Company', role: 'Engagement Manager', industry: 'Consulting', status: 'Connected', priority: 'High', interaction: 'Conversation Done', response: 'Replied', datesent: dayOffset(-26), followup: dayOffset(2), benefit: 'Mentorship', referral: 'High', common: 'Same campus alumni network', notes: 'Prefers short emails. Suggested I build one case end-to-end before applying.', insight: 'Structure beats polish in case interviews.', lastdate: dayOffset(-6), warmup: 'Commented on her strategy post' },
    { name: 'Rohan Iyer', company: 'Hindustan Unilever', role: 'Assistant Brand Manager', industry: 'FMCG', status: 'Strong Connection', priority: 'High', interaction: 'Call Scheduled', response: 'Replied', datesent: dayOffset(-40), followup: dayOffset(5), benefit: 'Referral', referral: 'High', common: 'Both from Kolkata', notes: 'Loved the brand-teardown deck I sent. Open to referring for the summer role.', insight: 'Show a teardown, not a résumé.', lastdate: dayOffset(-3), warmup: 'Shared a category report' },
    { name: 'Ananya Rao', company: 'Zomato', role: 'Growth Marketing Lead', industry: 'Consumer Tech', status: 'Connected', priority: 'Medium', interaction: 'DM Sent', response: 'Pending', datesent: dayOffset(-9), followup: dayOffset(1), benefit: 'Industry Insights', referral: 'Medium', common: 'Met at a marketing meetup', notes: 'Asked about lifecycle marketing; no reply yet.', insight: '', lastdate: dayOffset(-9), warmup: 'Liked 2 posts' },
    { name: 'Vikram Shah', company: 'Bain & Company', role: 'Senior Associate Consultant', industry: 'Consulting', status: 'Following', priority: 'High', interaction: 'Liked Posts', response: 'No Response', datesent: dayOffset(-14), followup: dayOffset(-2), benefit: 'Mock Interview', referral: 'Medium', common: 'IIT alum, same hostel', notes: 'Needs a warmer approach — engage with his posts first.', insight: '', lastdate: '', warmup: 'Liked 3 posts' },
    { name: 'Sneha Kulkarni', company: 'Deloitte India', role: 'HR Business Partner', industry: 'Professional Services', status: 'Connected', priority: 'Medium', interaction: 'DM Sent', response: 'Replied', datesent: dayOffset(-18), followup: dayOffset(4), benefit: 'Job Opportunity', referral: 'High', common: 'Recruiter for campus hiring', notes: 'Confirmed the analyst role opens in January.', insight: 'Applications close mid-January — set a reminder.', lastdate: dayOffset(-8), warmup: '' },
    { name: 'Arjun Nair', company: 'Accenture Strategy', role: 'Consultant', industry: 'Consulting', status: 'Not Connected', priority: 'Low', interaction: 'None', response: 'Pending', datesent: '', followup: '', benefit: 'Industry Insights', referral: 'Unknown', common: 'Same LinkedIn group', notes: '', insight: '', lastdate: '', warmup: '' },
    { name: 'Meera Joshi', company: 'Nykaa', role: 'Category Manager', industry: 'Retail', status: 'Connected', priority: 'Medium', interaction: 'Conversation Done', response: 'Replied', datesent: dayOffset(-30), followup: dayOffset(9), benefit: 'Mentorship', referral: 'Low', common: 'Both did the same retail case competition', notes: 'Offered to review my category strategy deck.', insight: 'Retail hiring values category P&L literacy.', lastdate: dayOffset(-12), warmup: '' },
    { name: 'Karan Bhatia', company: 'Amazon India', role: 'Program Manager', industry: 'E-commerce', status: 'Following', priority: 'Medium', interaction: 'Liked Posts', response: 'No Response', datesent: dayOffset(-21), followup: dayOffset(-5), benefit: 'Referral', referral: 'Medium', common: 'Same MBA cohort group', notes: 'Second follow-up due — keep it to two lines.', insight: '', lastdate: '', warmup: 'Liked 1 post' },
    { name: 'Dr. Nandita Sen', company: 'XLRI Jamshedpur', role: 'Professor, Marketing', industry: 'Academia', status: 'Strong Connection', priority: 'High', interaction: 'Conversation Done', response: 'Replied', datesent: dayOffset(-50), followup: dayOffset(14), benefit: 'Mentorship', referral: 'Medium', common: 'Course mentor', notes: 'Suggested I publish the CRM project as a case study.', insight: 'Turn coursework into public artefacts.', lastdate: dayOffset(-4), warmup: '' },
    { name: 'Sameer Qureshi', company: 'Flipkart', role: 'Talent Acquisition Partner', industry: 'E-commerce', status: 'Connected', priority: 'Medium', interaction: 'DM Sent', response: 'Follow-Up Required', datesent: dayOffset(-7), followup: dayOffset(0), benefit: 'Job Opportunity', referral: 'High', common: 'Campus recruiter', notes: 'Asked for my updated CV — send it today.', insight: '', lastdate: dayOffset(-7), warmup: '' }
  ].map(normaliseContact);

  const companies = [
    { name: 'McKinsey & Company', industry: 'Consulting', role: 'Business Analyst', priority: 'High', appstatus: 'Researching', hirstatus: 'Actively Hiring', why: 'Best fit for structured problem solving and my case work.', skills: 'Case structuring, Excel, communication' },
    { name: 'Hindustan Unilever', industry: 'FMCG', role: 'Management Trainee — Marketing', priority: 'High', appstatus: 'Applied', hirstatus: 'Actively Hiring', why: 'Strongest brand-management track record in India.', skills: 'Brand strategy, consumer insight, P&L basics' },
    { name: 'Bain & Company', industry: 'Consulting', role: 'Associate Consultant', priority: 'High', appstatus: 'Researching', hirstatus: 'Off-Campus', why: 'Smaller teams, more ownership early on.', skills: 'Case maths, slide writing' },
    { name: 'Zomato', industry: 'Consumer Tech', role: 'Growth Marketing Associate', priority: 'Medium', appstatus: 'Interviewing', hirstatus: 'Actively Hiring', why: 'Fast feedback loops and measurable growth work.', skills: 'SQL, lifecycle marketing, experimentation' },
    { name: 'Deloitte India', industry: 'Professional Services', role: 'Analyst — Strategy', priority: 'Medium', appstatus: 'Applied', hirstatus: 'Actively Hiring', why: 'Broad exposure across sectors in year one.', skills: 'Research, deck building, client comms' }
  ].map(normaliseCompany);

  const insights = [
    { cat: 'Recruiter Advice', text: 'Always send a personalised connection note — generic requests are often ignored.' },
    { cat: 'Conversation Lesson', text: 'Ask about their career journey, not just advice — people open up when recalling their own story.' },
    { cat: 'Skills Recommended', text: 'SQL and Excel come up in almost every analytics and consulting conversation.' },
    { cat: 'Pattern Noticed', text: 'Tuesday–Thursday mornings get the highest reply rate.' },
    { cat: 'Interview Insight', text: 'Structured storytelling (STAR) is expected — rehearse it out loud before calls.' }
  ].map(normaliseInsight);

  return { schema: SCHEMA, contacts, companies, insights, meta: { demo: true } };
}

export function loadSample() {
  return adopt({ ...sampleData(), meta: { demo: true, createdAt: new Date().toISOString() } });
}

/* ------------------------------------------------------------ import/export */

export function toBackup() {
  return JSON.stringify({
    app: 'networking-crm',
    schema: SCHEMA,
    exportedAt: new Date().toISOString(),
    ...state
  }, null, 2);
}

export function fromBackup(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  if (!parsed || !Array.isArray(parsed.contacts)) throw new Error('That backup has no contacts list.');
  return adopt(parsed);
}

export function toCsv() {
  const H = ['Name', 'Company', 'Role', 'Industry', 'LinkedIn', 'Status', 'Priority', 'Interaction', 'Response', 'Date Sent', 'Follow-Up', 'Benefit', 'Referral', 'Common Ground', 'Notes', 'Last Insight', 'Last Interaction', 'Warm-Up'];
  const K = CONTACT_FIELDS;
  const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  // Prefixed so spreadsheet apps never execute a leading =, +, - or @ as a formula.
  const safe = v => {
    const s = String(v ?? '');
    return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  };
  const rows = state.contacts.map(c => K.map(k => cell(safe(c[k]))).join(','));
  return [H.join(','), ...rows].join('\r\n');
}
