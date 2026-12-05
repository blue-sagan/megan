import assert from "node:assert/strict";
import { test } from "node:test";
import {
  connectWorkspaceGitHub,
  disconnectWorkspaceGitHub,
  listWorkspaceGitHubBranches,
  listWorkspaceGitHubCommits,
  listWorkspaceGitHubIssues,
  listWorkspaceGitHubPullRequests,
  listWorkspaceGitHubRepositories,
  workspaceGitHubStatus
} from "../src/workspace-github.js";
import { decryptProviderSecret } from "../src/provider-vault.js";

const token = "github_pat_" + "a".repeat(65);
const key = crypto.getRandomValues(new Uint8Array(32));

class GitHubDatabase {
  constructor() { this.credentials = new Map(); this.statements = []; }
  prepare(sql) {
    const db = this;
    return {
      values: [],
      bind(...values) { this.values = values; return this; },
      async first() {
        db.statements.push({ sql, values: this.values });
        if (sql.includes("tenant_github_credentials")) return db.credentials.get(this.values[0]) || null;
        return null;
      },
      async run() {
        db.statements.push({ sql, values: this.values });
        if (sql.includes("INSERT INTO tenant_github_credentials")) {
          db.credentials.set(this.values[0], {
            tenant_id: this.values[0],
            encrypted_access_token: this.values[1],
            account_login: this.values[2],
            connected_at: this.values[3],
            updated_at: this.values[4],
            last_verified_at: this.values[5]
          });
        }
        if (sql.includes("DELETE FROM tenant_github_credentials")) db.credentials.delete(this.values[0]);
        return { meta: { changes: 1 } };
      }
    };
  }
}

const repoPayload = [{
  id: 77,
  name: "megan",
  full_name: "blue-sagan/megan",
  private: true,
  description: "Personal AI command center",
  html_url: "https://github.com/blue-sagan/megan",
  default_branch: "main",
  updated_at: "2026-12-05T00:00:00Z",
  owner: { login: "blue-sagan" },
  permissions: { admin: true, push: true, pull: true }
}];

function responseFor(url) {
  const value = String(url);
  if (value === "https://api.github.com/user") {
    return Response.json({ login: "sagan-workspace-user", email: "private@example.test", two_factor_authentication: true });
  }
  if (value.endsWith("/user/repos?per_page=100&sort=updated&direction=desc&affiliation=owner%2Ccollaborator%2Corganization_member")) {
    return Response.json(repoPayload);
  }
  if (value.includes("/issues?state=all&sort=updated&per_page=20")) {
    return Response.json([
      { number: 1, title: "Bug", state: "open", html_url: "https://github.com/blue-sagan/megan/issues/1", updated_at: "2026-12-04T00:00:00Z", user: { login: "alice" }, pull_request: undefined },
      { number: 2, title: "PR issue mirror", state: "open", html_url: "https://github.com/blue-sagan/megan/pull/2", pull_request: { url: "https://api.github.com/repos/blue-sagan/megan/pulls/2" } }
    ]);
  }
  if (value.includes("/pulls?state=all&sort=updated&per_page=20")) {
    return Response.json([{ number: 2, title: "Improve dashboard", state: "open", html_url: "https://github.com/blue-sagan/megan/pull/2", updated_at: "2026-12-04T00:00:00Z", user: { login: "bob" }, head: { ref: "feature", sha: "abc" }, base: { ref: "main" } }]);
  }
  if (value.includes("/branches?per_page=50")) {
    return Response.json([{ name: "main", protected: true, commit: { sha: "deadbeef" } }]);
  }
  if (value.includes("/commits?per_page=20")) {
    return Response.json([{ sha: "abcdef0123456789", commit: { message: "Fix dashboard", author: { name: "A", date: "2026-12-04T00:00:00Z" } }, html_url: "https://github.com/blue-sagan/megan/commit/abcdef0123456789" }]);
  }
  throw new Error("Unexpected GitHub endpoint: " + value);
}

test("reports GitHub as connected only for the selected workspace", () => {
  assert.deepEqual(workspaceGitHubStatus(null), {
    configured: false, connected: false, account_login: null, mode: "read_only", last_verified_at: null
  });
  assert.equal(workspaceGitHubStatus({ encrypted_access_token: "cipher", account_login: "alice" }).connected, true);
});

test("verifies and encrypts a fine-grained token using the fixed GitHub repository endpoint", async () => {
  const db = new GitHubDatabase();
  const captured = [];
  const result = await connectWorkspaceGitHub({
    db, tenantId: "tenant-one", accessToken: token, encryptionKey: key,
    fetchImpl: async (url, init) => {
      captured.push({ url: String(url), init });
      return responseFor(url);
    }
  });
  assert.equal(captured[0].url, "https://api.github.com/user");
  assert.equal(captured[1].url, "https://api.github.com/user/repos?per_page=100&sort=updated&direction=desc&affiliation=owner%2Ccollaborator%2Corganization_member");
  assert.equal(captured[0].init.redirect, "error");
  assert.equal(captured[0].init.headers.Authorization, "Bearer " + token);
  assert.equal(captured[1].init.method, "GET");
  assert.equal(captured[1].init.redirect, "error");
  assert.equal(captured[1].init.headers.Authorization, "Bearer " + token);
  assert.equal(captured[1].init.headers["X-GitHub-Api-Version"], "2022-11-28");
  const stored = db.credentials.get("tenant-one");
  assert.notEqual(stored.encrypted_access_token, token);
  assert.equal(await decryptProviderSecret(stored.encrypted_access_token, key), token);
  assert.equal(stored.account_login, "sagan-workspace-user");
  assert.deepEqual(result, { connected: true, mode: "read_only", account_login: "sagan-workspace-user", repositories_count: 1 });
  assert.equal(JSON.stringify(result).includes(token), false);
});

test("lists sanitized repository metadata and never returns permission or secret fields", async () => {
  const db = new GitHubDatabase();
  await connectWorkspaceGitHub({ db, tenantId: "tenant-one", accessToken: token, encryptionKey: key, fetchImpl: responseFor });
  const result = await listWorkspaceGitHubRepositories({ db, tenantId: "tenant-one", encryptionKey: key, fetchImpl: responseFor });
  assert.deepEqual(result.repositories, [{
    id: 77,
    name: "megan",
    full_name: "blue-sagan/megan",
    owner: "blue-sagan",
    private: true,
    description: "Personal AI command center",
    html_url: "https://github.com/blue-sagan/megan",
    default_branch: "main",
    updated_at: "2026-12-05T00:00:00Z"
  }]);
  assert.equal(JSON.stringify(result).includes("permissions"), false);
});

test("lists issues, pull requests, branches and commits with sanitized fields", async () => {
  const db = new GitHubDatabase();
  await connectWorkspaceGitHub({ db, tenantId: "tenant-one", accessToken: token, encryptionKey: key, fetchImpl: responseFor });
  const options = { db, tenantId: "tenant-one", encryptionKey: key, repository: "blue-sagan/megan", fetchImpl: responseFor };
  const issues = await listWorkspaceGitHubIssues(options);
  const pulls = await listWorkspaceGitHubPullRequests(options);
  const branches = await listWorkspaceGitHubBranches(options);
  const commits = await listWorkspaceGitHubCommits(options);
  assert.equal(issues.issues.length, 1, "pull requests must not appear in the issue list");
  assert.deepEqual(pulls.pull_requests[0], {
    number: 2, title: "Improve dashboard", state: "open",
    html_url: "https://github.com/blue-sagan/megan/pull/2",
    updated_at: "2026-12-04T00:00:00Z",
    author: "bob", head_branch: "feature", base_branch: "main"
  });
  assert.deepEqual(branches.branches, [{ name: "main", protected: true, commit_sha: "deadbeef" }]);
  assert.deepEqual(commits.commits, [{
    sha: "abcdef0123456789", message: "Fix dashboard", author: "A",
    date: "2026-12-04T00:00:00Z",
    html_url: "https://github.com/blue-sagan/megan/commit/abcdef0123456789"
  }]);
});

test("refuses classic PATs, malformed repository names and cross-workspace credential use", async () => {
  const db = new GitHubDatabase();
  let outbound = 0;
  await assert.rejects(() => connectWorkspaceGitHub({
    db, tenantId: "tenant-one", accessToken: "ghp_" + "x".repeat(40), encryptionKey: key,
    fetchImpl: async () => { outbound += 1; return Response.json(repoPayload); }
  }), error => error.status === 422);
  assert.equal(outbound, 0);
  await connectWorkspaceGitHub({ db, tenantId: "tenant-one", accessToken: token, encryptionKey: key, fetchImpl: responseFor });
  await assert.rejects(() => listWorkspaceGitHubRepositories({
    db, tenantId: "tenant-two", encryptionKey: key, fetchImpl: responseFor
  }), error => error.status === 404);
  await assert.rejects(() => listWorkspaceGitHubIssues({
    db, tenantId: "tenant-one", encryptionKey: key, repository: "../other/repo", fetchImpl: responseFor
  }), error => error.status === 422);
});

test("does not persist a token when GitHub rejects authorization and supports disconnect", async () => {
  const db = new GitHubDatabase();
  await assert.rejects(() => connectWorkspaceGitHub({
    db, tenantId: "tenant-one", accessToken: token, encryptionKey: key,
    fetchImpl: async () => new Response("secret github response", { status: 403 })
  }), error => error.status === 422 && !error.message.includes("secret github response"));
  assert.equal(db.credentials.size, 0);
  await connectWorkspaceGitHub({ db, tenantId: "tenant-one", accessToken: token, encryptionKey: key, fetchImpl: responseFor });
  assert.deepEqual(await disconnectWorkspaceGitHub({ db, tenantId: "tenant-one" }), { disconnected: true });
  assert.equal(db.credentials.size, 0);
});
