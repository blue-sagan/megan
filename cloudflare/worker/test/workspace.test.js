import assert from "node:assert/strict";
import { test } from "node:test";
import {
  normalizeWorkspaceEmail,
  isWorkspaceInviteRole,
  canManageWorkspace,
  canWriteWorkspace,
  canManageWorkspaceSettings,
  isPlatformOwnerWorkspace,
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

import {
  createWorkspaceInvitation,
  acceptWorkspaceInvitation
} from "../src/workspace.js";

function fakeWorkspaceDb(role = "owner", invitation = null) {
  const writes = [];
  const db = {
    prepare(sql) {
      const statement = { sql, values: [], bind(...values) { this.values = values; return this; } };
      statement.first = async () => {
        if (sql.includes("SELECT role FROM tenant_memberships")) return role ? { role } : null;
        if (sql.includes("SELECT m.status FROM tenant_memberships")) return null;
        if (sql.includes("SELECT id FROM workspace_invitations")) return null;
        if (sql.includes("SELECT id,tenant_id,email,role,expires_at,accepted_at,revoked_at")) return invitation;
        if (sql.includes("UPDATE workspace_invitations SET accepted_at")) { writes.push({ sql, values: statement.values }); return { tenant_id: invitation?.tenant_id, role: invitation?.role }; }
        return null;
      };
      statement.run = async () => { writes.push({ sql, values: statement.values }); return { meta: { changes: 1 } }; };
      return statement;
    }
  };
  return { db, writes };
}

test("workspace invitation creation is restricted to managers and stores only a token hash", async () => {
  const denied = fakeWorkspaceDb("member");
  await assert.rejects(
    createWorkspaceInvitation(denied.db, { id:"tenant-1",userId:"user-2" }, { email:"new@example.com" }, "https://megan.example"),
    error => error.status === 403
  );

  const allowed = fakeWorkspaceDb("owner");
  const invitation = await createWorkspaceInvitation(
    allowed.db, { id:"tenant-1",userId:"user-1" }, { email:" New@Example.com ",role:"member" }, "https://megan.example"
  );
  assert.equal(invitation.email, "new@example.com");
  assert.match(invitation.invite_url, /^https:\/\/megan\.example\/app\?workspace_invite=/);
  assert.equal(allowed.writes.length, 1);
  assert.notEqual(allowed.writes[0].values[4], new URL(invitation.invite_url).searchParams.get("workspace_invite"));
});

test("workspace invitations can only be accepted by the invited verified email", async () => {
  const token = createInvitationToken();
  const invitation = {
    id:"invite-1",tenant_id:"tenant-1",email:"invited@example.com",role:"viewer",
    expires_at:new Date(Date.now()+60000).toISOString(),accepted_at:null,revoked_at:null
  };
  const denied = fakeWorkspaceDb(null, invitation);
  await assert.rejects(
    acceptWorkspaceInvitation(denied.db, { id:"personal",userId:"wrong-user",email:"other@example.com" }, token),
    error => error.status === 403
  );
  assert.equal(denied.writes.length, 0);

  const allowed = fakeWorkspaceDb(null, invitation);
  const result = await acceptWorkspaceInvitation(
    allowed.db, { id:"personal",userId:"invited-user",email:"INVITED@example.com" }, token
  );
  assert.deepEqual(result, { accepted:true,workspace_id:"tenant-1",role:"viewer" });
  assert.equal(allowed.writes.length, 2);
  assert.equal(allowed.writes[1].values[1], "invited-user");
});

test("viewer memberships are read-only and cannot change shared workspace settings", () => {
  assert.equal(canWriteWorkspace("viewer"), false);
  assert.equal(canWriteWorkspace("member"), true);
  assert.equal(canManageWorkspaceSettings("member"), false);
  assert.equal(canManageWorkspaceSettings("admin"), true);
});

test("platform-owned integrations remain private to the platform owner's original workspace", () => {
  const identity = { id:"workspace:owner",userId:"google-sub",sessionHash:"session-hash",email:"owner@example.com" };
  assert.equal(isPlatformOwnerWorkspace(identity,"owner@example.com","workspace:owner"), true);
  assert.equal(isPlatformOwnerWorkspace({...identity,id:"customer-workspace"},"owner@example.com","workspace:owner"), false);
  assert.equal(isPlatformOwnerWorkspace({...identity,sessionHash:null},"owner@example.com","workspace:owner"), false);
  assert.equal(isPlatformOwnerWorkspace(identity,"other@example.com","workspace:owner"), false);
});
