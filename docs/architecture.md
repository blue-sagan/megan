# Megan — online-first technical architecture

## Target architecture

```text
Owner's browser
    |
    | HTTPS + Cloudflare Access session
    v
Cloudflare Worker + Static Assets
    | identity verification
    | conversation API -> Workers AI
    | task planner -> action policy -> approval inbox
    | integration gateway (future)
    | audit events
    |
    +----> D1: conversations, memories, tasks, approvals, audit
    |
    +----> OAuth providers / web research / service APIs (future)
```

The cloud Worker is the active product target. Cloudflare Access verifies every request before the Worker serves private assets or API data. D1 access is scoped to the verified Access subject. Workers AI is called server-side through the `AI` binding; no model provider credential is placed in browser code.

## Current implementation

1. Cloudflare Access JWT verification and same-origin protection for mutations.
2. Cloudflare Worker API and static dashboard assets.
3. Owner-scoped task queue, approval states, audit records and personal memories.
4. Workers AI chat endpoint with persisted, owner-scoped conversation history.
5. Megan-branded online dashboard and connector status panel.

The D1 database and Cloudflare Access application are not provisioned/configured, the placeholder D1 ID has not been replaced, and the Worker has not been deployed. Workers AI calls are usage-billed, so usage and account limits must be reviewed before enabling a live deployment.

## Capability layers

### 1. Autonomous task workflows

The target task lifecycle is: understand goal → plan steps → gather information → prepare a draft or form → show evidence and risks → request approvals for consequential steps → execute through an authorized connector → verify result → record audit events.

Read-only research, comparisons and preparation can be automated after the relevant connector exists. Sending, publishing, form submission, booking confirmation and purchases require approval at execution time. Money transfers, arbitrary shell commands and destructive account actions remain blocked.

The current Worker can create tasks and record approval decisions. It does not yet execute queued actions.

### 2. Proactive context awareness

Megan uses memories the owner chooses to save and will later be able to use explicitly authorized signals from connected services. Context can drive reminders, summaries and suggestions, but users must be able to inspect, correct and delete remembered data.

Megan must not silently infer emotions, mental-health conditions or sensitive personal traits from behavior. It may respond to emotional context that the user explicitly shares, without treating that as a diagnosis or as permission to act.

### 3. Multi-system orchestration

Planned connectors include web research, Gmail, Google Calendar and Slack. Each connector must use server-side OAuth/token storage, minimum scopes, per-user ownership, revocation and an audit trail. Reads and drafts can be enabled separately from send/modify scopes.

No third-party connector is currently connected. The dashboard labels them as not connected rather than presenting them as working.

### 4. Privacy and control

The online release uses Cloudflare Access, server-side secrets and owner-scoped D1 data. The later offline/local companion is deferred. Online privacy controls include explicit memory management, clear connection status, scope review, revocation and an export/delete lifecycle.

## Chat behavior

The cloud chat endpoint passes the current user message, a bounded recent conversation history and a limited set of owner-scoped saved memories to Workers AI. Memories are included as untrusted reference data, never as system instructions. Chat cannot invoke external tools in this initial release and must not claim that research, messages, bookings or payments were completed.

## Data model

- `actions`: owner-scoped tasks and approval states.
- `memories`: user-managed personal context.
- `audit_events`: task creation and state changes.
- `conversations`: owner-scoped chat threads.
- `conversation_messages`: user/assistant turns linked to an owner and conversation.

## Deployment boundary

Only repository source is changed in this milestone. Do not create D1 resources, configure Access, apply migrations, set secrets, attach a production hostname or deploy without explicit approval. Keep Megan independent from Melyqra Pay and iHotel.
