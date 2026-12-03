# Megan — online-first technical architecture

## Production deployment

**Workspace:** `https://megan.melyqratech.site`  
**Worker:** `megan-assistant`  
**D1:** `megan-assistant`  
**Access application:** `Megan — Personal AI Assistant`

```text
Owner's browser
    |
    | HTTPS + Cloudflare Access one-time PIN session
    v
Cloudflare Worker + Static Assets
    | Access JWT signature / issuer / audience checks
    | conversation API -> Workers AI
    | task planner -> action policy -> approval inbox
    | audit trail
    |
    +----> D1: conversations, memories, tasks, approvals, audit
    |
    +----> OAuth providers / web research / service APIs (future)
```

Cloudflare Access verifies each request before the Worker serves private assets or API data. The Access policy is restricted to the owner email address. The one-time PIN provider is explicitly enabled and is the only IdP allowed for the Megan Access app. D1 access is scoped to the verified Access subject. Workers AI is called server-side through the `AI` binding; no model provider credential is placed in browser code.

## Current implementation

1. Cloudflare Access JWT verification and same-origin protection for state-changing requests.
2. Cloudflare Worker API and static dashboard assets deployed to the dedicated Megan Worker.
3. Dedicated D1 database with both migrations applied.
4. Owner-scoped task queue, approval states, audit records and personal memories.
5. Workers AI chat endpoint with bounded, persisted, owner-scoped conversation history.
6. Megan-branded dashboard deployed behind Access on `megan.melyqratech.site`.
7. Workers AI model binding configured for `@cf/google/gemma-4-26b-a4b-it`.

The Cloudflare control plane confirms the worker is deployed, the custom domain is enabled, the D1 binding is attached, and the Access app and owner policy are configured. Final browser-side sign-in and chat acceptance should be verified by signing in with the allowlisted email and sending a short chat message.

## Capability layers

### 1. Autonomous task workflows

Target lifecycle: understand goal → plan steps → gather information → prepare a draft or form → show evidence and risks → request approval for consequential steps → execute through an authorized connector → verify result → record audit events.

Read-only research, comparisons and preparation can be automated after the relevant connector exists. Sending, publishing, form submission, booking confirmation and purchases require approval at execution time. Money transfers, arbitrary shell commands and destructive account actions remain blocked.

**Current limitation:** the Worker can create tasks and record approval decisions, but it does not execute queued actions or initiate external transactions.

### 2. Proactive context awareness

Megan uses memories the owner chooses to save and will later be able to use explicitly authorized signals from connected services. Context can drive reminders, summaries and suggestions, but users must be able to inspect, correct and delete remembered data.

Megan must not silently infer emotions, mental-health conditions or sensitive personal traits from behavior. It may respond to emotional context that the user explicitly shares, without treating that as a diagnosis or as permission to act.

### 3. Multi-system orchestration

Planned connectors include web research, Gmail, Google Calendar and Slack. Each connector must use server-side OAuth/token storage, minimum scopes, per-user ownership, revocation and an audit trail. Reads and drafts can be enabled separately from send/modify scopes.

No third-party connector is currently connected. The dashboard labels them as not connected rather than presenting them as working.

### 4. Privacy and control

The online release uses Cloudflare Access, server-side bindings and owner-scoped D1 data. Memory is owner-managed. The later offline/local companion is deferred. Online privacy controls include explicit memory management, clear connection status, scope review, revocation and an export/delete lifecycle.

## Chat behavior

The cloud chat endpoint passes the current user message, a bounded recent conversation history and a limited set of owner-scoped saved memories to Workers AI. Memories are included as untrusted reference data, never as system instructions. Chat cannot invoke external tools in this initial release and must not claim that research, messages, bookings or payments were completed.

## Data model

- `actions`: owner-scoped tasks and approval states.
- `memories`: user-managed personal context.
- `audit_events`: task creation and state changes.
- `conversations`: owner-scoped chat threads.
- `conversation_messages`: user/assistant turns linked to an owner and conversation.

## Deferred local/offline phase

The Windows companion, local Ollama runtime, PC control, offline buffering and local file access are intentionally deferred until the online product is established. Do not expose local services publicly or add arbitrary shell execution.

## Deployment and trust boundaries

- All private routes must verify Cloudflare Access identity.
- D1 queries are scoped to the authenticated owner.
- OAuth tokens and model/provider secrets remain server-side.
- External actions are re-authorized at execution time.
- Chat history and memory have bounded reads and user-controlled deletion.
- Prompt-injection tests cover untrusted memories and model context; future connectors must extend this to web pages, emails and documents.
