# Melyqra AI — technical architecture

## Product goal

A personal AI super-agent available from a web control panel and a Windows desktop companion. The selected operating mode is **controlled autonomy**: read-only work and drafts may be queued automatically; external communication, publishing, file changes, app launches and test execution require explicit approval; destructive/security/financial actions are blocked in the initial policy.

## Architecture

```text
                  Web control panel (browser)
                           │ same-origin HTTP
                           ▼
              FastAPI local command service
                ├── policy / approval engine
                ├── SQLite task + audit store
                └── local-only agent queue
                           │ loopback HTTP
                           ▼
                Windows desktop companion
                └── allowlisted app launcher

Future cloud path:
  Browser UI (Netlify static hosting)
        │ HTTPS + Supabase Auth JWT
        ▼
  Supabase Postgres + RLS + Realtime + Edge Functions
        │ authenticated outbound connection
        ▼
  Windows companion (outbound polling / Realtime)

Future AI runtime:
  Orchestrator → model adapter → specialist skills/tools
                  ├── Local Ollama model (no model API bill; hardware-dependent)
                  └── Optional hosted model API (usage may be billed)
```

## Components

1. **Web control panel** — responsive browser UI for creating tasks, reviewing approvals and viewing activity. The first milestone is served by the local FastAPI process. It is not yet a remotely hosted app.
2. **Local API** — validates task types, applies permissions, stores state and exposes only the small set of routes needed by the browser and Windows companion.
3. **Windows companion** — a user-started Python process. It currently supports only four named applications (Notepad, Calculator, File Explorer and VS Code if installed). It does not run arbitrary commands or browse files.
4. **SQLite** — local development store for actions and audit events. A future Supabase migration is included as a starting schema, not yet applied to any account.
5. **Model adapter** — intentionally not activated in milestone 1. A local Ollama model can avoid hosted inference charges, but performance depends on the PC's available RAM/CPU/GPU. A hosted AI API is optional and may cost money.
6. **Cloud audit events** — the starter migration makes cloud audit events read-only to browser users. A future server-side Edge Function will append them after verifying the user's JWT; no privileged key belongs in the browser.

## Controlled autonomy policy

| Class | Examples | Initial behavior |
|---|---|---|
| Automatic | Read messages (once connected), summarise reviews, research, draft a reply | Queue automatically; no external write |
| Approval required | Send message, publish post, reply to review, edit file, launch allowlisted app, run tests | Wait for explicit approve/decline |
| Blocked | Arbitrary shell, delete files/accounts, change passwords/security, transfer money, install software | Reject, even if an agent proposes it |

Approvals are logged with timestamps. The model will not be able to grant itself permission. A future production system must re-check authorization at execution time, not only at planning time.

## Trust boundaries

- The initial API binds to `127.0.0.1`; do not port-forward it or expose it to a public network.
- No social account, browser profile, password store, OAuth token or cloud credential is read by this starter.
- Browser page content, messages, documents and reviews are untrusted input. They must never override system policy or grant permission.
- Third-party messages/posts/review replies and sensitive data transmissions require approval at the exact action point.
- Future computer-use execution should run in an isolated browser/profile or a restricted desktop session, with an allowlist, action/time limits, cancellation and outcome verification.

## Identity and data separation

This project is a standalone **Melyqra AI** assistant. It is not connected to, or a modification of, the existing Melyqra payment-gateway repository or its production credentials.
