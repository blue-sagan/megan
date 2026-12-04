import assert from "node:assert/strict";
import { test } from "node:test";
import {
  githubConnectionStatus,
  listGitHubRepositories,
  listGitHubPullRequests,
  listGitHubIssues
} from "../src/github.js";

test("reports GitHub as disconnected when no server-side token is configured", () => {
  assert.deepEqual(githubConnectionStatus({}), { configured: false, connected: false, mode: "read_only" });
});

test("lists only safe repository metadata and never exposes credentials", async () => {
  let request;
  const result = await listGitHubRepositories(
    { GITHUB_TOKEN: "server-only-token" },
    async (url, init) => {
      request = { url, init };
      return Response.json([{
        id: 42, name: "megan", full_name: "blue-sagan/megan",
        private: false, html_url: "https://github.com/blue-sagan/megan",
        description: "Assistant", default_branch: "main", updated_at: "2026-12-04T00:00:00Z"
      }]);
    }
  );
  assert.equal(new URL(request.url).origin, "https://api.github.com");
  assert.equal(request.init.method, "GET");
  assert.equal(request.init.headers.Authorization, "Bearer server-only-token");
  assert.deepEqual(result.repositories, [{
    id: 42, name: "megan", full_name: "blue-sagan/megan", private: false,
    html_url: "https://github.com/blue-sagan/megan", description: "Assistant",
    default_branch: "main", updated_at: "2026-12-04T00:00:00Z"
  }]);
  assert.equal(JSON.stringify(result).includes("server-only-token"), false);
});

test("rejects repository names outside the strict owner/repository form", async () => {
  await assert.rejects(
    () => listGitHubIssues({ GITHUB_TOKEN: "token" }, "../evil", async () => Response.json([])),
    error => error.message.includes("valid owner/repository")
  );
});

test("lists pull requests using a fixed GitHub API origin and a bounded page size", async () => {
  let request;
  const result = await listGitHubPullRequests(
    { GITHUB_TOKEN: "token" },
    "blue-sagan/megan",
    async (url, init) => {
      request = { url, init };
      return Response.json([{ number: 7, title: "Improve auth", state: "open", html_url: "https://github.com/blue-sagan/megan/pull/7", updated_at: "2026-12-04T00:00:00Z" }]);
    }
  );
  const url = new URL(request.url);
  assert.equal(url.origin, "https://api.github.com");
  assert.equal(url.pathname, "/repos/blue-sagan/megan/pulls");
  assert.equal(url.searchParams.get("per_page"), "20");
  assert.equal(request.init.method, "GET");
  assert.equal(result.pull_requests[0].number, 7);
});

test("returns a safe error for GitHub authorization failures without leaking provider bodies", async () => {
  await assert.rejects(
    () => listGitHubRepositories({ GITHUB_TOKEN: "token" }, async () => new Response("private provider diagnostic", { status: 401 })),
    error => error.status === 502 && !error.message.includes("private provider diagnostic")
  );
});
