import assert from "node:assert/strict";
import { test } from "node:test";
import { detectWorkspaceChatIntent, fetchWorkspaceChatContext } from "../src/workspace-chat-tools.js";

const fakeConnectors = {
  github: {
    repositories: async () => ({ repositories: [{ full_name: "blue-sagan/megan", private: true, description: "Megan assistant", default_branch: "main" }] }),
    issues: async input => ({ issues: [{ number: 7, title: input.repository + " issue" }] }),
    pullRequests: async input => ({ pull_requests: [{ number: 8, title: input.repository + " pull request" }] }),
    branches: async input => ({ branches: [{ name: "main", protected: true }] }),
    commits: async input => ({ commits: [{ sha: "abc123", message: "Ship workflow updates", author: "Developer" }] })
  },
  cloudflare: {
    workers: async () => ({ workers: [{ id: "megan-assistant", modified_on: "2026-12-05T00:00:00Z" }] }),
    deployments: async input => ({ deployments: [{ script: input.scriptName, version: "v1" }] })
  },
  supabase: { projects: async () => ({ projects: [{ name: "Megan DB", ref: "project-ref", status: "ACTIVE" }] }) },
  outlook: {
    messages: async () => ({ messages: [{ subject: "Invoice", preview: "Please review this", from: "finance@example.com" }] }),
    events: async () => ({ events: [{ subject: "Meeting", start: "2026-12-06T09:00:00Z" }] }),
    todoLists: async () => ({ lists: [{ id: "list-1", display_name: "Tasks", well_known_name: "defaultList" }] }),
    todoTasks: async () => ({ tasks: [{ title: "Prepare release", status: "notStarted" }] }),
    contacts: async () => ({ contacts: [{ display_name: "Ada Lovelace", email: "ada@example.test" }] })
  },
  whatsapp: { messages: async () => ({ messages: [{ direction: "inbound", contact_name: "Customer", text: "Can I book a room?", status: "received" }] }) }
};

test("detects explicit workspace integration requests and ignores unrelated or negative mentions", () => {
  assert.deepEqual(detectWorkspaceChatIntent("Show my GitHub repositories"), ["github"]);
  assert.deepEqual(detectWorkspaceChatIntent("List my Cloudflare Workers"), ["cloudflare"]);
  assert.deepEqual(detectWorkspaceChatIntent("Check my Supabase projects"), ["supabase"]);
  assert.deepEqual(detectWorkspaceChatIntent("Show my Outlook inbox"), ["outlook"]);
  assert.deepEqual(detectWorkspaceChatIntent("Show my Microsoft To Do tasks"), ["outlook"]);
  assert.deepEqual(detectWorkspaceChatIntent("Find my Outlook contacts"), ["outlook"]);
  assert.deepEqual(detectWorkspaceChatIntent("Show recent WhatsApp messages"), ["whatsapp"]);
  assert.deepEqual(detectWorkspaceChatIntent("Help me write a project plan"), []);
  assert.deepEqual(detectWorkspaceChatIntent("Do not access GitHub"), []);
  assert.deepEqual(detectWorkspaceChatIntent("Research the latest Cloudflare Workers pricing"), []);
  assert.deepEqual(detectWorkspaceChatIntent("What are the latest GitHub releases?"), []);
  assert.deepEqual(detectWorkspaceChatIntent("Research WhatsApp automation"), []);
  assert.deepEqual(detectWorkspaceChatIntent("Show issues in blue-sagan/megan"), ["github"]);
  assert.deepEqual(detectWorkspaceChatIntent("Show branches in blue-sagan/megan"), ["github"]);
  assert.deepEqual(detectWorkspaceChatIntent("Show commits in blue-sagan/megan"), ["github"]);
  assert.deepEqual(detectWorkspaceChatIntent("Check Cloudflare deployments for worker megan-assistant"), ["cloudflare"]);
  assert.deepEqual(detectWorkspaceChatIntent("Send a WhatsApp message to the customer"), []);
  assert.deepEqual(detectWorkspaceChatIntent("Draft an Outlook reply"), []);
  assert.deepEqual(detectWorkspaceChatIntent("Commit this change to GitHub"), []);
  assert.deepEqual(detectWorkspaceChatIntent("Read my Outlook inbox and draft a reply"), ["outlook"]);
});

test("does not call connected services without explicit intent", async () => {
  let calls = 0;
  const connectors = Object.fromEntries(Object.entries(fakeConnectors).map(([key, value]) => [key,
    Object.fromEntries(Object.keys(value).map(name => [name, async () => { calls += 1; return {}; }]))
  ]));
  const result = await fetchWorkspaceChatContext({ intents: [], db: {}, tenantId: "tenant-1", connectors });
  assert.equal(result, "");
  assert.equal(calls, 0);
});

test("uses the active tenant and selected repository for GitHub issue lookup", async () => {
  let received;
  const connectors = { ...fakeConnectors, github: { ...fakeConnectors.github, issues: async input => { received = input; return { issues: [{ title: "Open issue" }] }; } } };
  const result = await fetchWorkspaceChatContext({
    intents: ["github"],
    message: "Show issues in https://github.com/blue-sagan/megan",
    db: {},
    tenantId: "tenant-123",
    encryptionKey: new Uint8Array(32),
    connectors
  });
  assert.match(result, /Open issue/);
  assert.equal(received.tenantId, "tenant-123");
  assert.equal(received.repository, "blue-sagan/megan");
});

test("uses read-only Outlook message previews or calendar events based on the request", async () => {
  const messages = await fetchWorkspaceChatContext({
    intents: ["outlook"], message: "Check my Outlook inbox",
    db: {}, tenantId: "tenant-1", connectors: fakeConnectors
  });
  assert.match(messages, /Invoice/);
  const calendar = await fetchWorkspaceChatContext({
    intents: ["outlook"], message: "Show my Outlook calendar events",
    db: {}, tenantId: "tenant-1", connectors: fakeConnectors
  });
  assert.match(calendar, /Meeting/);
});

test("limits Cloudflare and Supabase context to metadata", async () => {
  const result = await fetchWorkspaceChatContext({
    intents: ["cloudflare", "supabase"], message: "Check my Cloudflare and Supabase projects",
    db: {}, tenantId: "tenant-1", connectors: fakeConnectors
  });
  assert.match(result, /megan-assistant/);
  assert.match(result, /Megan DB/);
  assert.match(result, /project metadata only/);
  assert.match(result, /Worker source code, secrets and production configuration are not accessible/);
});

test("reads bounded WhatsApp history without exposing phone numbers or sending messages", async () => {
  let received;
  const connectors = { ...fakeConnectors, whatsapp: { messages: async input => { received = input; return { messages: [{ direction: "inbound", wa_id: "254700000000", contact_name: "Customer", text: "Can I book a room?", status: "received" }] }; } } };
  const result = await fetchWorkspaceChatContext({
    intents: ["whatsapp"], message: "Show recent WhatsApp messages",
    db: {}, tenantId: "tenant-1", connectors
  });
  assert.match(result, /Can I book a room/);
  assert.doesNotMatch(result, /254700000000/);
  assert.equal(received.limit, 8);
  assert.equal(received.tenantId, "tenant-1");
});


test("uses explicit Outlook intent to read Microsoft To Do tasks and contacts", async () => {
  const tasks = await fetchWorkspaceChatContext({
    intents: ["outlook"], message: "Show my Microsoft To Do tasks",
    db: {}, tenantId: "tenant-1", connectors: fakeConnectors
  });
  assert.match(tasks, /Prepare release/);
  const contacts = await fetchWorkspaceChatContext({
    intents: ["outlook"], message: "Find my Outlook contacts",
    db: {}, tenantId: "tenant-1", connectors: fakeConnectors
  });
  assert.match(contacts, /Ada Lovelace/);
  assert.match(contacts, /ada@example.test/);
});


test("uses the workflow step resource to select the correct Outlook dataset when requests mention multiple resources", async () => {
  let taskReads = 0;
  let contactReads = 0;
  const connectors = {
    ...fakeConnectors,
    outlook: {
      ...fakeConnectors.outlook,
      todoLists: async () => { taskReads += 1; return { lists: [{ id: "list-1", display_name: "Tasks" }] }; },
      todoTasks: async () => ({ tasks: [{ title: "Prepare release" }] }),
      contacts: async () => { contactReads += 1; return { contacts: [{ display_name: "Ada Lovelace" }] }; }
    }
  };
  const result = await fetchWorkspaceChatContext({
    intents: ["outlook"],
    message: "Show my Microsoft To Do tasks and Outlook contacts.",
    resourceKind: "read_outlook_contacts",
    db: {}, tenantId: "tenant-1", connectors
  });
  assert.match(result, /Ada Lovelace/);
  assert.equal(contactReads, 1);
  assert.equal(taskReads, 0);
});


test("selects GitHub branches or commits for explicit workflow resource kinds", async () => {
  let branchReads = 0;
  let commitReads = 0;
  const connectors = {
    ...fakeConnectors,
    github: {
      ...fakeConnectors.github,
      branches: async input => { branchReads += 1; assert.equal(input.repository, "blue-sagan/megan"); return { branches: [{ name: "main", protected: true }] }; },
      commits: async input => { commitReads += 1; assert.equal(input.repository, "blue-sagan/megan"); return { commits: [{ sha: "abc123", message: "Ship workflow updates" }] }; }
    }
  };
  const branches = await fetchWorkspaceChatContext({
    intents: ["github"], message: "Show branches in blue-sagan/megan",
    resourceKind: "read_github_branches", db: {}, tenantId: "tenant-1", connectors
  });
  const commits = await fetchWorkspaceChatContext({
    intents: ["github"], message: "Show commits in blue-sagan/megan",
    resourceKind: "read_github_commits", db: {}, tenantId: "tenant-1", connectors
  });
  assert.match(branches, /main/);
  assert.match(commits, /Ship workflow updates/);
  assert.equal(branchReads, 1);
  assert.equal(commitReads, 1);
});
