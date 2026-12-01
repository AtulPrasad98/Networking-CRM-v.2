# Strategic Networking CRM

A privacy-first networking CRM for people who treat relationships as an asset: log every professional you meet, see who is going cold, schedule the next touch, and draft the message you have been putting off.

Built as a portfolio project and used as a real working tool. No backend, no account, no analytics - your records stay in the browser you opened them in.

[**Live demo →**](https://atulprasad98.github.io/Networking-CRM/) · [Report a bug](https://github.com/AtulPrasad98/Networking-CRM/issues) · [Security policy](SECURITY.md)

---

## What it does

- **Dashboard** - network size, high-priority count, follow-ups due in the next seven days, and a real response rate.
- **Master contacts** - searchable table with status, priority, response and interaction history, plus saved views for mentors/alumni, recruiters and consulting.
- **Priority connections** - the relationships that deserve deliberate attention.
- **Follow-up queue** - all pending, this week, or overdue, sorted by date.
- **Calendar** - a month view of every follow-up you have committed to.
- **Target companies** - dream companies, application stage, hiring status and the skills gap to close.
- **Outreach templates** - six tested message patterns you can copy and personalise.
- **Insights journal** - what recruiters and contacts actually told you, grouped by theme.
- **Data & backup** - JSON backup/restore, CSV export for spreadsheets, sample data, and a clean erase.

## What changed in v2

The first version was a single 1,000-line `index.html` holding markup, styles and script together. v2 keeps the design and rebuilds the engineering around it:

| Area | Before | Now |
| --- | --- | --- |
| Structure | one file, inline handlers | `index.html` + CSS + three ES modules |
| Rendering | raw `innerHTML` of stored values | escaped output everywhere, strict CSP, no inline handlers |
| Storage | `JSON.parse` at load, no recovery | versioned schema, corruption-safe load, field whitelisting on import |
| Backups | CSV export only | full JSON backup/restore, CSV with formula-injection guard |
| Responsive | desktop only | off-canvas navigation and single-column layouts down to 375px |
| Accessibility | clickable `div`s, 3.05:1 text | keyboard-operable rows, skip link, labelled controls, WCAG AA contrast |
| AI | none | optional copilot with human-approved record changes |
| Quality | none | ESLint + HTML validation locally and in CI |
| Repo hygiene | no licence, no policy | MIT licence, security policy, dependabot-ready workflow |

## Tech

Plain HTML, CSS and ES modules. No framework, no build step, no runtime dependencies — the repository is the deployable artefact.

```
index.html               app shell, all views, CSP and social metadata
assets/css/fonts.css     self-hosted DM Sans / DM Mono (latin subset)
assets/css/styles.css    design system + responsive + component styles
assets/js/app.js         routing, rendering, forms, exports
assets/js/store.js       schema, persistence, sample data, import/export
assets/js/ai.js          provider adapters, streaming, action proposals
assets/fonts/            woff2 files (no requests to Google Fonts)
assets/img/              favicon and social card
.github/workflows/       CI: lint + HTML validation on every push
```

### Design decisions worth knowing

- **Delegated events.** One click listener on `document` dispatches every action via `data-action`. That is what allows a Content-Security-Policy without `unsafe-inline`, and it keeps rendering functions pure string builders.
- **Hash routing.** `#/contacts`, `#/calendar` and so on — deep-linkable, back-button friendly, and works on any static host.
- **Local dates, not UTC.** `new Date('2026-11-24')` parses as UTC and shifts a day in negative timezones; dates are parsed from parts instead.
- **Optimistic but reversible.** Deleting a contact shows an Undo affordance for seven seconds, and copilot changes can be reverted in one click.

## The AI copilot

Optional. Everything above works without it.

Open **AI Copilot → settings**, pick a provider, paste a key, and the panel can plan your week, audit your pipeline, re-score priorities, and draft outreach or follow-ups using the workspace on screen.

| Provider | Notes |
| --- | --- |
| OpenAI | any chat model ID |
| Anthropic (Claude) | direct browser access enabled |
| Google Gemini | key from AI Studio |
| OpenRouter | one key, many vendors |
| Ollama | local models, no key, nothing leaves the machine |
| Custom | any OpenAI-compatible `/chat/completions` endpoint |

**How the agentic part works.** The model is given a compact JSON snapshot of your records and may return a fenced `actions` block containing typed operations (`set_followup`, `set_priority`, `set_response`, `add_note`, `add_insight`, `add_contact`). The app parses, validates and shows them as a proposal card. Nothing is written until you press **Apply**, and one click undoes it. Malformed or unparseable blocks are ignored rather than executed.

**On the key.** It is held in `sessionStorage`, or `localStorage` only if you tick “remember this device”, and is sent straight from your browser to the provider you chose. There is no server to send it to. Use a key with a spending limit, and never commit one.

## Privacy

- No analytics, no cookies, no third-party requests. Fonts are self-hosted.
- Records live in `localStorage` under `nvcrm.v2.state` and never leave the device unless you export them or explicitly send them to a model provider.
- Clearing site data deletes your records. Export a backup first - that is the whole reason the backup button exists.

## Run locally

```bash
git clone https://github.com/AtulPrasad98/Networking-CRM.git
cd Networking-CRM
python3 -m http.server 8080     # or: npx serve .
```

Open <http://localhost:8080>. Opening `index.html` directly from disk will not work: ES modules and the CSP require a real HTTP origin.

## Deploy

GitHub Pages serves the repository root, so publishing is just a merge to `main`:

1. Repository **Settings → Pages**.
2. Source: **Deploy from a branch**, branch `main`, folder `/ (root)`.
3. Every push to `main` redeploys in about a minute.

## Checks

```bash
npm install
npm run check        # ESLint + html-validate
```

CI runs the same two checks on every push and pull request. There is no test suite: the app is DOM-heavy and the value is in the flows, so verification is a manual pass plus the linters. If this grows, the next step is Playwright against the built page.

## Accessibility

Keyboard operable throughout (rows, templates and calendar events are real buttons or focusable rows), a skip link, visible focus rings, labelled form controls, `aria-live` announcements for toasts, and body text that clears WCAG AA contrast. Reduced-motion preferences are respected.

## Roadmap

- Import contacts from LinkedIn's CSV export.
- Follow-up reminders via the Calendar API, opt-in per contact.
- Playwright smoke tests for the add → follow-up → export path.
- Optional encrypted export for moving between devices.

## Licence

[MIT](LICENSE) © Atul Raj Prasad
