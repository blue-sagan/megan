# Melyqra AI — technical architecture

## Current state: local prototype

```text
Browser dashboard
       |
       | localhost HTTP
       v
FastAPI local API
  | permission policy and approval state machine
  | SQLite actions, audit events and memory
  | local agent queue
       |
       | loopback HTTP
       v
Windows companion
  | Notepad / Calculator / Explorer / VS Code allowlist

FastAPI chat route
       |
       | localhost HTTP
       v
Ollama (qwen2.5:1.5b)
```

The current API binds to `127.0.0.1`. It has no user authentication and is not suitable for public exposure. Dashboard API routes are local-only by deployment convention, not protected by a cloud identity system.

## Planned Cloudflare architecture

```text
Browser
   |
   | HTTPS
   v
Cloudflare Workers Static Assets
   |
   v
Cloudflare Worker
   | identity and authorization boundary
   | API and server-side business logic
   | approval enforcement
   | audit event handling
   |
   v
Cloudflare D1

Windows companion
   |
   | authenticated outbound connection
   v
Cloudflare Worker
```

The repository contains an initial Worker implementation with Cloudflare Access JWT verification, owner-scoped D1 queries, a D1 migration, same-origin checks for state-changing requests and protected static assets. The D1 resource and Access application are not provisioned/configured, and the Worker has not been deployed. The Windows companion bridge remains future implementation work. No cloud resource should be provisioned, migration applied or Worker deployed without explicit approval.

## Responsibilities

1. **Dashboard** — task creation, approvals, chat, memory and activity.
2. **Local FastAPI API** — current local development API.
3. **SQLite** — current local data store; retain it while the cloud backend is developed and tested.
4. **Ollama** — local inference runtime.
5. **Windows companion** — user-started process with a fixed application allowlist. It must remain outbound-only when a cloud connection is added.
6. **Cloudflare Worker** — scaffolded authenticated cloud API, server-side permission checks and static asset gateway; not deployed.
7. **Cloudflare D1** — owner-scoped schema and migration are checked in; no cloud database created and no migration applied.
8. **Workers Static Assets** — configured in Wrangler to deliver the existing dashboard through the Worker authentication check.

## Controlled autonomy policy

| Class | Examples | Expected behavior |
|---|---|---|
| Automatic | Research, summarization, draft preparation | Allowed only within explicitly defined read-only scope |
| Approval required | Send messages, publish posts, edit files, launch apps, run tests, deploy | Wait for a verified user approval; re-check before execution |
| Blocked | Arbitrary shell, destructive actions, credential changes, money transfers | Reject regardless of model recommendation |

Approval is not proof of authorization by itself. The server must verify the actor, action scope, current state and any required connector permissions when execution begins. The model cannot approve its own actions.

## Trust boundaries

- Never expose the local FastAPI service to the public internet.
- The cloud API must authenticate users and authorize every private read/write.
- The Windows companion must initiate authenticated outbound connections; no inbound PC port.
- Do not give the model unrestricted shell, filesystem, browser profile or credential access.
- Treat web pages, emails, documents, messages and saved memories as untrusted input.
- External sends, publishing, destructive file changes and deployments require approval at the point of execution.
- Keep secrets server-side and out of browser assets, logs and Git history.
- Record approvals, executions, failures and cancellations in an auditable event trail.

## Project separation

Melyqra AI is an independent project. It must not reuse Melyqra Pay or iHotel databases, credentials, deployments or production integrations.
