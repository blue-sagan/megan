import assert from "node:assert/strict";
import { test } from "node:test";
import {
  normalizeWorkspaceEmail,
  isWorkspaceInviteRole,
  canManageWorkspace,
  createInvitationToken,
  hashInvitationToken
} from "../src/workspace.js";

test("normalizes invite email addresses before storing them", () => {
  assert.equal(normalizeWorkspaceEmail("  TeSt.User@Example.COM "), "test.user@example.com");
  assert.equal(normalizeWorkspaceEmail("not-an-email"), null);
  assert.equal(normalizeWorkspaceEmail("x@localhost"), null);
});

test("only member and viewer roles can be assigned by an invitation", () => {
  assert.equal(isWorkspaceInviteRole("member"), true);
  assert.equal(isWorkspaceInviteRole("viewer"), true);
  assert.equal(isWorkspaceInviteRole("admin"), false);
  assert.equal(isWorkspaceInviteRole("owner"), false);
});

test("only owners and admins can manage workspace members", () => {
  assert.equal(canManageWorkspace("owner"), true);
  assert.equal(canManageWorkspace("admin"), true);
  assert.equal(canManageWorkspace("member"), false);
  assert.equal(canManageWorkspace("viewer"), false);
  assert.equal(canManageWorkspace(null), false);
});

test("invitation tokens are high entropy and stored as one-way hashes", async () => {
  const first = createInvitationToken();
  const second = createInvitationToken();
  assert.equal(typeof first, "string");
  assert.ok(first.length >= 40);
  assert.notEqual(first, second);
  const hash = await hashInvitationToken(first);
  assert.notEqual(hash, first);
  assert.equal(hash, await hashInvitationToken(first));
});
