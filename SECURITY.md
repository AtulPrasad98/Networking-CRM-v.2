# Security policy

## What this project is

A static, single-page web app. There is no server, no database and no account
system. All records are stored in the visitor's own browser via `localStorage`.

## Threat model

| Concern | How it is handled |
| --- | --- |
| Script injection through stored records | Every value rendered into the DOM goes through an escape helper; there is no `innerHTML` of raw user data and no `eval`. A strict Content-Security-Policy allows only same-origin scripts, so inline handlers and injected `<script>` tags cannot run. |
| Malicious links in a contact | `linkedin` values are accepted only with an `http(s)` scheme; `javascript:` and `data:` URLs are dropped. Links open with `rel="noopener noreferrer"`. |
| Backup files as an attack vector | Imports are parsed, shape-checked and field-whitelisted. Unknown keys and `__proto__` payloads are discarded instead of merged into app state. |
| Spreadsheet formula injection on export | CSV cells beginning with `=`, `+`, `-`, `@`, tab or carriage return are prefixed with `'` so Excel and Sheets treat them as text. |
| Third-party tracking | No analytics, no CDN, no third-party fonts. Fonts are self-hosted, so visitors make no requests to Google. |
| API keys | Keys are held in `sessionStorage` (or `localStorage` only if the user opts in) and sent directly from the browser to the chosen model provider. The project never sees them and no key belongs in this repository. |
| Data loss / corruption | Storage is versioned; unreadable payloads are preserved under a backup key instead of crashing the app; JSON backup and restore are built in. |

### Known limits

- Anyone with access to a signed-in browser profile can read that browser's
  local data. This app is a personal tool, not a multi-user vault.
- GitHub Pages serves project sites from `https://<user>.github.io`, an origin
  shared by every project you publish there. Another page on the same origin
  could in principle read this app's `localStorage`. Keep the CSP in place, and
  do not store anything in this app that you would not keep in a browser tab.
- `connect-src` permits `https:` so that a user can point the AI copilot at any
  provider endpoint. Model output is untrusted; it is rendered as text and can
  only propose changes that a human explicitly approves.

## Reporting a vulnerability

Please open a private security advisory on this repository (Security → Advisories
→ Report a vulnerability), or email the maintainer through the contact details on
the GitHub profile. Do not open a public issue for a live vulnerability.

Expect an acknowledgement within a few days. There is no bug bounty.
