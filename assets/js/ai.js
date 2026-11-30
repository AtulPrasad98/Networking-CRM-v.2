/**
 * ai.js — model-agnostic copilot.
 *
 * Design notes
 *  - One chat code path for every provider (OpenAI-compatible, Anthropic, Gemini).
 *  - The key never leaves this browser: requests go straight to the provider's API.
 *  - The model can only *propose* record changes. The app applies them after the
 *    user presses Apply, which keeps a static page honest and reversible.
 */

const SETTINGS_KEY = 'nvcrm.ai.settings';
const KEY_SESSION = 'nvcrm.ai.key';
const KEY_LOCAL = 'nvcrm.ai.key.remembered';
const MAX_HISTORY = 16;

export const PROVIDERS = {
  openai: {
    label: 'OpenAI', kind: 'openai', base: 'https://api.openai.com/v1',
    models: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o-mini'], needsKey: true,
    hint: 'Any chat model ID from your OpenAI account works.'
  },
  anthropic: {
    label: 'Anthropic (Claude)', kind: 'anthropic', base: 'https://api.anthropic.com/v1',
    models: ['claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-opus-4-1'], needsKey: true,
    hint: 'Browser access is enabled with Anthropic’s direct-browser header.'
  },
  google: {
    label: 'Google Gemini', kind: 'google', base: 'https://generativelanguage.googleapis.com/v1beta',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro'], needsKey: true,
    hint: 'Use an API key from Google AI Studio.'
  },
  openrouter: {
    label: 'OpenRouter', kind: 'openai', base: 'https://openrouter.ai/api/v1',
    models: ['openai/gpt-4.1-mini', 'anthropic/claude-sonnet-4.5', 'google/gemini-2.5-flash'], needsKey: true,
    hint: 'One key for many vendors. Enter the vendor-prefixed model ID.'
  },
  ollama: {
    label: 'Ollama (local)', kind: 'openai', base: 'http://localhost:11434/v1',
    models: ['llama3.2', 'qwen2.5', 'mistral'], needsKey: false,
    hint: 'Runs on your own machine — no key, no cost, nothing leaves the device.'
  },
  custom: {
    label: 'Custom OpenAI-compatible', kind: 'openai', base: '',
    models: [], needsKey: true,
    hint: 'Any endpoint that speaks the /chat/completions API.'
  }
};

const DEFAULT_SETTINGS = { provider: 'openai', model: 'gpt-4.1-mini', base: '', remember: false };

let settings = { ...DEFAULT_SETTINGS };
let ctx = null;
let history = [];
let busy = false;

const $ = (sel, root = document) => root.querySelector(sel);

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = v => String(v ?? '').replace(/[&<>"']/g, ch => ESC[ch]);

/* ------------------------------------------------------------------ settings */

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) settings = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch { /* ignore broken settings */ }
  if (!PROVIDERS[settings.provider]) settings = { ...DEFAULT_SETTINGS };
  return settings;
}

export function saveSettings(next) {
  settings = { ...settings, ...next };
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...settings, key: undefined })); } catch { /* ignore */ }
  return settings;
}

function readKey() {
  try {
    return sessionStorage.getItem(KEY_SESSION) || localStorage.getItem(KEY_LOCAL) || '';
  } catch { return ''; }
}

function writeKey(key, remember) {
  try {
    if (remember) {
      localStorage.setItem(KEY_LOCAL, key);
      sessionStorage.removeItem(KEY_SESSION);
    } else {
      sessionStorage.setItem(KEY_SESSION, key);
      localStorage.removeItem(KEY_LOCAL);
    }
  } catch { /* storage blocked; keep in memory for this session */ }
  if (remember) settings.remember = true;
}

export const currentProvider = () => PROVIDERS[settings.provider] || PROVIDERS.openai;
export const isConfigured = () => {
  const p = currentProvider();
  return Boolean(settings.model && (p.needsKey ? readKey() : true) && (settings.base || p.base));
};

export function aiStatusLabel() {
  if (!isConfigured()) return 'Not configured — add a key';
  return `${currentProvider().label} · ${settings.model}`;
}

/* -------------------------------------------------------------------- config */

function baseUrl() {
  return (settings.base || currentProvider().base).replace(/\/+$/, '');
}

function headers(key) {
  const p = currentProvider();
  if (p.kind === 'anthropic') {
    return {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true'
    };
  }
  if (p.kind === 'google') return { 'content-type': 'application/json' };
  return { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) };
}

function endpoint() {
  const p = currentProvider();
  const base = baseUrl();
  if (p.kind === 'anthropic') return `${base}/messages`;
  if (p.kind === 'google') {
    const key = encodeURIComponent(readKey());
    return `${base}/models/${encodeURIComponent(settings.model)}:streamGenerateContent?alt=sse&key=${key}`;
  }
  return `${base}/chat/completions`;
}

function payload(messages, stream) {
  const p = currentProvider();
  const system = messages.find(m => m.role === 'system')?.content || '';
  const rest = messages.filter(m => m.role !== 'system');

  if (p.kind === 'anthropic') {
    return {
      model: settings.model, system, max_tokens: 1500, temperature: 0.4, stream,
      messages: rest.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }))
    };
  }
  if (p.kind === 'google') {
    return {
      systemInstruction: { parts: [{ text: system }] },
      contents: rest.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      generationConfig: { temperature: 0.4, maxOutputTokens: 1500 }
    };
  }
  return {
    model: settings.model,
    stream,
    temperature: 0.4,
    max_tokens: 1500,
    messages: [{ role: 'system', content: system }, ...rest]
  };
}

async function errorMessage(res) {
  let detail = '';
  try {
    const body = await res.json();
    detail = body?.error?.message || body?.message || JSON.stringify(body).slice(0, 240);
  } catch {
    try { detail = (await res.text()).slice(0, 240); } catch { /* ignore */ }
  }
  if (res.status === 401 || res.status === 403) return `The provider rejected this key (${res.status}). Check it in AI settings.`;
  if (res.status === 404) return `Model “${settings.model}” was not found at this endpoint (404). Try another model ID.`;
  if (res.status === 429) return 'Rate limit or quota reached. Wait a moment, or switch model/provider.';
  return `Request failed (${res.status}). ${detail || 'No detail returned.'}`;
}

/* ------------------------------------------------------------------ streaming */

async function* sseLines(res) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let idx;
    while ((idx = buffer.indexOf('\n\n')) >= 0) {
      const chunk = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      for (const line of chunk.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data && data !== '[DONE]') yield data;
      }
    }
  }
}

function textFromChunk(kind, json) {
  if (kind === 'anthropic') {
    if (json.type === 'content_block_delta') return json.delta?.text || '';
    return '';
  }
  if (kind === 'google') {
    return json.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  }
  return json.choices?.[0]?.delta?.content || '';
}

async function streamChat(messages, onDelta) {
  const p = currentProvider();
  const key = readKey();
  if (p.needsKey && !key) throw new Error('No API key saved. Open AI settings to add one.');

  const res = await fetch(endpoint(), {
    method: 'POST',
    headers: headers(key),
    body: JSON.stringify(payload(messages, true)),
    signal: AbortSignal.timeout(120000)
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  if (!res.body) throw new Error('This browser could not read a streaming response.');

  let full = '';
  for await (const data of sseLines(res)) {
    let json;
    try { json = JSON.parse(data); } catch { continue; }
    const delta = textFromChunk(p.kind, json);
    if (delta) { full += delta; onDelta(delta); }
  }
  return full;
}

export async function testConnection(candidate) {
  const prev = { ...settings };
  try {
    if (candidate) settings = { ...settings, ...candidate };
    const p = currentProvider();
    const key = readKey();
    if (p.needsKey && !key) return { ok: false, message: 'Add an API key first.' };
    const body = p.kind === 'anthropic'
      ? { model: settings.model, max_tokens: 8, messages: [{ role: 'user', content: 'ping' }] }
      : p.kind === 'google'
        ? { contents: [{ role: 'user', parts: [{ text: 'ping' }] }], generationConfig: { maxOutputTokens: 8 } }
        : { model: settings.model, max_tokens: 8, messages: [{ role: 'user', content: 'ping' }] };

    const url = p.kind === 'google'
      ? `${baseUrl()}/models/${encodeURIComponent(settings.model)}:generateContent?key=${encodeURIComponent(key)}`
      : p.kind === 'anthropic' ? `${baseUrl()}/messages` : `${baseUrl()}/chat/completions`;

    const res = await fetch(url, {
      method: 'POST',
      headers: headers(key),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000)
    });
    if (!res.ok) return { ok: false, message: await errorMessage(res) };
    return { ok: true, message: `${p.label} answered — ${settings.model} is ready.` };
  } catch (err) {
    return { ok: false, message: friendlyError(err) };
  } finally {
    if (candidate) settings = prev;
  }
}

function friendlyError(err) {
  const msg = String(err?.message || err);
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) {
    return 'Could not reach the provider. Check the base URL, your network, and whether the endpoint allows browser requests (CORS).';
  }
  if (/timeout|aborted/i.test(msg)) return 'The provider took too long to answer. Try again or pick a smaller model.';
  return msg;
}

/* ------------------------------------------------------------ prompt building */

const SYSTEM_PROMPT = `You are the copilot inside a personal networking CRM (a static web app). The user is a PGDM marketing student in India managing professional relationships, outreach and follow-ups.

How to answer:
- Be direct and concrete. Short paragraphs or tight bullets. No preamble, no praise, no filler.
- Ground every claim in the WORKSPACE JSON. Never invent contacts, companies or dates.
- Dates are ISO (YYYY-MM-DD). Today is given in the workspace.
- When drafting a message, write it ready to send: no placeholders the user has to guess, first-person, warm but not sycophantic, under 150 words unless asked otherwise.
- Prioritise by warmth, reciprocity, value to the user's goals, and overdue follow-ups.

You may propose record changes. Only do this when it clearly helps, and always in ONE fenced block at the very end of your reply:

\`\`\`actions
[{"op":"set_followup","contactId":"c_abc","date":"2026-12-01","reason":"overdue by 5 days"}]
\`\`\`

Allowed ops (exact shapes):
- {"op":"set_followup","contactId":"…","date":"YYYY-MM-DD"}
- {"op":"set_priority","contactId":"…","priority":"High|Medium|Low"}
- {"op":"set_response","contactId":"…","response":"Pending|Replied|No Response|Follow-Up Required"}
- {"op":"add_note","contactId":"…","text":"…"}
- {"op":"add_insight","category":"Recruiter Advice|Conversation Lesson|Skills Recommended|Interview Insight|Pattern Noticed","text":"…"}
- {"op":"add_contact","name":"…","company":"…","role":"…","industry":"…","priority":"High|Medium|Low","note":"…"}

Use contactId values exactly as they appear in the workspace. Never claim you already changed something — the app applies actions only after the user approves. If no change is needed, omit the block entirely.`;

function workspaceMessage() {
  const snap = ctx.getSnapshot();
  return `WORKSPACE (JSON):\n${JSON.stringify(snap)}`;
}

function activeContactLine() {
  const c = ctx.getActiveContact();
  if (!c) return '';
  return `\nThe contact currently open on screen is ${c.name} (id: ${c.id}).`;
}

const QUICK = {
  'plan-week': () => `Look at the workspace and plan my networking week. Group it as: Today, Next 3 days, This week. For each item name the person, the action, and why now. End with the follow-up dates you would set, as actions.`,
  audit: () => `Audit my networking pipeline. Cover: overall response rate, contacts going stale (no contact in 21+ days), one-sided relationships (I reach out, they never reply), and the biggest gap between my target companies and the people I actually know. Then give me the three highest-leverage fixes.`,
  prioritise: () => `Re-score my contact priorities from what the data shows — warmth, reciprocity, seniority relevant to my goals, and how close each relationship is to a referral. Propose set_priority actions for up to 5 contacts whose current priority looks wrong, with a one-line reason each.`,
  'draft-followup': () => {
    const c = ctx.getActiveContact();
    return c
      ? `Draft a follow-up message to ${c.name} (${c.role || 'contact'}${c.company ? ` at ${c.company}` : ''}). Use what we discussed and the days since our last contact. Keep it under 110 words, no placeholders.`
      : `Pick the contact most overdue for a follow-up from the workspace and draft the message. Name the person first, then the message, then propose the next follow-up date.`;
  }
};

/* ------------------------------------------------------------------- rendering */

function addMessage(role, text) {
  const log = $('#cop-log');
  const wrap = document.createElement('div');
  wrap.className = `msg ${role}`;
  const label = document.createElement('div');
  label.className = 'msg-role';
  label.textContent = role === 'me' ? 'You' : 'Copilot';
  const body = document.createElement('div');
  body.className = 'msg-body';
  body.textContent = text;
  wrap.append(label, body);
  log.append(wrap);
  log.scrollTop = log.scrollHeight;
  return body;
}

function addError(text) {
  const log = $('#cop-log');
  const div = document.createElement('div');
  div.className = 'msg-err';
  div.textContent = text;
  log.append(div);
  log.scrollTop = log.scrollHeight;
}

/** Escape first, then apply a very small subset of markdown. */
function richHtml(text) {
  return esc(text)
    .replace(/^### (.+)$/gm, '<b>$1</b>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

const ACTION_BLOCK = /```(?:actions|json)\s*([\s\S]*?)```/gi;

function splitActions(text) {
  const ops = [];
  let cleaned = text;
  let match;
  ACTION_BLOCK.lastIndex = 0;
  while ((match = ACTION_BLOCK.exec(text))) {
    cleaned = cleaned.replace(match[0], '');
    try {
      const parsed = JSON.parse(match[1].trim());
      if (Array.isArray(parsed)) ops.push(...parsed);
    } catch { /* ignore malformed block: never execute anything unparsed */ }
  }
  return { cleaned: cleaned.trim(), ops };
}

function describe(op) {
  const c = op.contactId ? ctx.getSnapshot().contacts.find(x => x.id === op.contactId) : null;
  const who = c ? c.name : (op.name || 'contact');
  switch (op.op) {
    case 'set_followup': return `Set <b>${esc(who)}</b>’s follow-up to ${esc(op.date)}`;
    case 'set_priority': return `Change <b>${esc(who)}</b>’s priority to ${esc(op.priority)}`;
    case 'set_response': return `Mark <b>${esc(who)}</b> as “${esc(op.response)}”`;
    case 'add_note': return `Add a note to <b>${esc(who)}</b>`;
    case 'add_insight': return `Save an insight: “${esc(String(op.text || '').slice(0, 70))}”`;
    case 'add_contact': return `Add a new contact: <b>${esc(who)}</b>${op.company ? ` at ${esc(op.company)}` : ''}`;
    default: return null;
  }
}

function addProposal(ops) {
  const valid = ops.map(op => ({ op, text: describe(op) })).filter(x => x.text);
  if (!valid.length) return;

  const box = document.createElement('div');
  box.className = 'proposal';
  box.innerHTML = `<div class="proposal-head"><span>${valid.length} proposed change${valid.length > 1 ? 's' : ''}</span><span>needs approval</span></div>
    <ul class="proposal-list">${valid.map(v => `<li>${v.text}</li>`).join('')}</ul>
    <div class="proposal-foot">
      <button class="tb-btn tb-primary" type="button" data-apply>Apply ${valid.length}</button>
      <button class="tb-btn" type="button" data-dismiss>Dismiss</button>
    </div>`;

  box.querySelector('[data-dismiss]').addEventListener('click', () => box.remove());
  box.querySelector('[data-apply]').addEventListener('click', () => {
    const result = ctx.applyOps(valid.map(v => v.op));
    box.querySelector('.proposal-head span:last-child').textContent = result.applied ? 'applied' : 'nothing applied';
    box.classList.add('applied');
    box.querySelector('.proposal-foot').innerHTML = '';
    if (window.__crmUndo) {
      const undo = document.createElement('button');
      undo.className = 'tb-btn';
      undo.type = 'button';
      undo.textContent = 'Undo';
      undo.addEventListener('click', () => { window.__crmUndo?.(); box.remove(); });
      box.querySelector('.proposal-foot').append(undo);
    }
    ctx.notify(result.applied ? `${result.applied} change${result.applied > 1 ? 's' : ''} applied` : 'No changes could be applied');
  });

  $('#cop-log').append(box);
}

/* ------------------------------------------------------------------ chat loop */

async function send(userText) {
  if (busy) return;
  if (!isConfigured()) {
    addError('Add a provider and API key in AI settings first — the copilot has nothing to talk to yet.');
    openAiSettings();
    return;
  }
  busy = true;
  $('#cop-send').disabled = true;

  addMessage('me', userText);
  const body = addMessage('ai', '');
  body.innerHTML = '<span class="dots" aria-label="Thinking"><i></i><i></i><i></i></span>';

  history.push({ role: 'user', content: userText });
  const messages = [
    { role: 'system', content: `${SYSTEM_PROMPT}\n\n${workspaceMessage()}${activeContactLine()}` },
    ...history.slice(-MAX_HISTORY)
  ];

  let shown = '';
  let answer;
  try {
    answer = await streamChat(messages, delta => {
      shown += delta;
      body.innerHTML = richHtml(shown);
      $('#cop-log').scrollTop = $('#cop-log').scrollHeight;
    });
    if (!answer.trim()) {
      body.textContent = 'The model returned an empty reply. Try rephrasing, or switch model.';
    } else {
      const { cleaned, ops } = splitActions(answer);
      body.innerHTML = richHtml(cleaned || 'Here is what I would change:');
      if (ops.length) addProposal(ops);
      history.push({ role: 'assistant', content: cleaned.slice(0, 4000) });
    }
  } catch (err) {
    body.parentElement?.remove();
    addError(friendlyError(err));
    history.pop();
  } finally {
    busy = false;
    $('#cop-send').disabled = false;
    $('#cop-text').focus();
  }
}

/* ---------------------------------------------------------------- panel setup */

export function openCopilot() {
  const panel = $('#copilot');
  panel.hidden = false;
  $('#cop-model').textContent = aiStatusLabel();
  if (!$('#cop-log').children.length) {
    const empty = document.createElement('div');
    empty.className = 'cop-empty';
    empty.innerHTML = isConfigured()
      ? '<strong>Ready.</strong> Ask about your pipeline, draft an outreach message, or use a shortcut above. I can propose changes to your records — nothing is saved until you approve it.'
      : '<strong>One step first.</strong> The copilot needs a model: open <em>settings</em> (top right) and add a provider and API key. The key stays in this browser and goes only to that provider. Everything else in the app works without it.';
    $('#cop-log').append(empty);
  }
  setTimeout(() => $('#cop-text')?.focus(), 60);
}

export function closeCopilot() {
  $('#copilot').hidden = true;
}

export function openAiSettings() {
  loadSettings();
  const dlg = $('#dlg-ai');
  const sel = $('#ai-provider');
  sel.innerHTML = Object.entries(PROVIDERS).map(([id, p]) => `<option value="${esc(id)}">${esc(p.label)}</option>`).join('');
  sel.value = settings.provider;
  syncProviderFields();
  $('#ai-key').value = readKey();
  $('#ai-remember').checked = Boolean(settings.remember || localStorage.getItem(KEY_LOCAL));
  $('#ai-error').hidden = true;
  if (!dlg.open) dlg.showModal();
}

function syncProviderFields() {
  const p = currentProvider();
  $('#ai-model').value = settings.model || (p.models[0] || '');
  $('#ai-models').innerHTML = p.models.map(m => `<option value="${esc(m)}"></option>`).join('');
  $('#ai-model-hint').textContent = p.hint || '';
  $('#ai-base').value = settings.base || p.base;
  $('#ai-base-wrap').hidden = settings.provider !== 'custom' && settings.provider !== 'ollama';
  $('#ai-key-wrap').hidden = !p.needsKey;
  $('#ai-error').hidden = true;
}

function formSettings() {
  return {
    provider: $('#ai-provider').value,
    model: $('#ai-model').value.trim(),
    base: $('#ai-base').value.trim(),
    remember: $('#ai-remember').checked
  };
}

export function initCopilot(context) {
  ctx = context;
  loadSettings();

  $('#ai-provider').addEventListener('change', () => {
    const next = formSettings();
    settings = { ...settings, ...next };
    const p = PROVIDERS[settings.provider];
    settings.model = p.models[0] || '';
    settings.base = p.base;
    syncProviderFields();
  });

  $('#ai-form').addEventListener('submit', e => {
    e.preventDefault();
    const next = formSettings();
    if (!next.model) {
      $('#ai-error').textContent = 'A model ID is required.';
      $('#ai-error').hidden = false;
      return;
    }
    const p = PROVIDERS[next.provider];
    if (p.needsKey && !$('#ai-key').value.trim()) {
      $('#ai-error').textContent = 'This provider needs an API key.';
      $('#ai-error').hidden = false;
      return;
    }
    saveSettings(next);
    writeKey($('#ai-key').value.trim(), next.remember);
    $('#dlg-ai').close();
    $('#cop-model').textContent = aiStatusLabel();
    ctx.notify(isConfigured() ? 'Copilot connected' : 'Settings saved');
  });

  $('#ai-test').addEventListener('click', async () => {
    const btn = $('#ai-test');
    const err = $('#ai-error');
    btn.disabled = true;
    btn.textContent = 'Testing…';
    const candidate = formSettings();
    writeKey($('#ai-key').value.trim(), candidate.remember);
    const result = await testConnection(candidate);
    btn.disabled = false;
    btn.textContent = 'Test connection';
    err.textContent = result.message;
    err.hidden = false;
    err.style.color = result.ok ? 'var(--green)' : '';
    err.style.background = result.ok ? 'var(--green-dim)' : '';
    err.style.borderColor = result.ok ? '#1f4a34' : '';
  });

  $('#cop-form').addEventListener('submit', e => {
    e.preventDefault();
    const input = $('#cop-text');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    input.style.height = 'auto';
    send(text);
  });

  $('#cop-text').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      $('#cop-form').requestSubmit();
    }
  });
  $('#cop-text').addEventListener('input', e => {
    e.target.style.height = 'auto';
    e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
  });

  $('#cop-chips').addEventListener('click', e => {
    const btn = e.target.closest('[data-ai-prompt]');
    if (!btn) return;
    const build = QUICK[btn.dataset.aiPrompt];
    if (build) send(build());
  });

  $('#copilot').addEventListener('click', e => {
    const action = e.target.closest('[data-action]')?.dataset.action;
    if (action === 'close-ai') closeCopilot();
    if (action === 'clear-chat') {
      history = [];
      $('#cop-log').innerHTML = '';
      openCopilot();
    }
  });

  window.addEventListener('crm:draft', e => {
    const c = ctx.getSnapshot().contacts.find(x => x.id === e.detail?.id);
    if (!c) return;
    send(`Draft a warm outreach message to ${c.name}${c.role ? `, ${c.role}` : ''}${c.company ? ` at ${c.company}` : ''}. Context: ${c.common || 'none recorded'}; notes: ${c.notes || 'none'}. Under 120 words, no placeholders, and suggest a follow-up date.`);
  });

  $('#cop-model').textContent = aiStatusLabel();
}
