const encoder = new TextEncoder();

export function normalizeWorkspaceEmail(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return null;
  return email;
}

export function isWorkspaceInviteRole(value) {
  return value === "member" || value === "viewer";
}

export function canManageWorkspace(role) {
  return role === "owner" || role === "admin";
}

export function canWriteWorkspace(role) {
  return role === "owner" || role === "admin" || role === "member";
}

export function canManageWorkspaceSettings(role) {
  return role === "owner" || role === "admin";
}

export function isPlatformOwnerWorkspace(identity, configuredEmail, ownerTenantId) {
  return Boolean(
    identity?.userId &&
    identity?.sessionHash &&
    typeof identity.email === "string" &&
    typeof configuredEmail === "string" &&
    identity.email.trim().toLowerCase() === configuredEmail.trim().toLowerCase() &&
    typeof ownerTenantId === "string" &&
    identity.id === ownerTenantId
  );
}

export function createInvitationToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function hashInvitationToken(token) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(token)));
  return btoa(String.fromCharCode(...digest)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function requireManager(db, identity) {
  const row = await db.prepare(
    "SELECT role FROM tenant_memberships WHERE tenant_id=? AND user_id=? AND status='active'"
  ).bind(identity.id, identity.userId).first();
  if (!row || !canManageWorkspace(row.role)) {
    throw Object.assign(new Error("Only workspace owners and admins can manage members."), { status: 403 });
  }
  return row.role;
}

export async function listWorkspace(db, identity) {
  const [tenant, membership, members, workspaces] = await Promise.all([
    db.prepare("SELECT id,name,plan,created_at FROM tenants WHERE id=? AND status='active'").bind(identity.id).first(),
    db.prepare("SELECT role,status FROM tenant_memberships WHERE tenant_id=? AND user_id=?").bind(identity.id, identity.userId).first(),
    db.prepare(
      "SELECT u.id,u.email,u.display_name,m.role,m.status,m.created_at FROM tenant_memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=? AND m.status='active' ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,m.created_at"
    ).bind(identity.id).all(),
    db.prepare(
      "SELECT t.id,t.name,t.plan,m.role FROM tenant_memberships m JOIN tenants t ON t.id=m.tenant_id WHERE m.user_id=? AND m.status='active' AND t.status='active' ORDER BY t.created_at"
    ).bind(identity.userId).all()
  ]);
  if (!tenant || membership?.status !== "active") {
    throw Object.assign(new Error("Workspace membership is unavailable."), { status: 403 });
  }
  const result = { workspace: tenant, current_role: membership.role, members: members.results || [], workspaces: workspaces.results || [], invitations: [] };
  if (canManageWorkspace(membership.role)) {
    const invitations = await db.prepare(
      "SELECT id,email,role,created_at,expires_at FROM workspace_invitations WHERE tenant_id=? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>? ORDER BY created_at DESC"
    ).bind(identity.id, new Date().toISOString()).all();
    result.invitations = invitations.results || [];
  }
  return result;
}

export async function createWorkspaceInvitation(db, identity, input, origin) {
  await requireManager(db, identity);
  const email = normalizeWorkspaceEmail(input?.email);
  const role = input?.role || "member";
  if (!email) throw Object.assign(new Error("Enter a valid email address."), { status: 422 });
  if (!isWorkspaceInviteRole(role)) throw Object.assign(new Error("Invitations can grant member or viewer access only."), { status: 422 });
  const existing = await db.prepare(
    "SELECT m.status FROM tenant_memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=? AND lower(u.email)=?"
  ).bind(identity.id, email).first();
  if (existing?.status === "active") throw Object.assign(new Error("This person is already a workspace member."), { status: 409 });
  const pending = await db.prepare(
    "SELECT id FROM workspace_invitations WHERE tenant_id=? AND email=? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>?"
  ).bind(identity.id, email, new Date().toISOString()).first();
  if (pending) throw Object.assign(new Error("An active invitation already exists for this email."), { status: 409 });

  const token = createInvitationToken();
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  await db.prepare(
    "INSERT INTO workspace_invitations(id,tenant_id,email,role,token_hash,invited_by,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)"
  ).bind(id, identity.id, email, role, await hashInvitationToken(token), identity.userId, createdAt, expiresAt).run();
  return {
    id, email, role, created_at: createdAt, expires_at: expiresAt,
    invite_url: new URL("/app?workspace_invite=" + encodeURIComponent(token), origin).toString()
  };
}

export async function acceptWorkspaceInvitation(db, identity, token) {
  if (typeof token !== "string" || token.length < 40 || token.length > 128) {
    throw Object.assign(new Error("Invitation link is invalid or expired."), { status: 404 });
  }
  const invitation = await db.prepare(
    "SELECT id,tenant_id,email,role,expires_at,accepted_at,revoked_at FROM workspace_invitations WHERE token_hash=?"
  ).bind(await hashInvitationToken(token)).first();
  if (!invitation || invitation.accepted_at || invitation.revoked_at || invitation.expires_at <= new Date().toISOString()) {
    throw Object.assign(new Error("Invitation link is invalid, expired or already used."), { status: 404 });
  }
  if (normalizeWorkspaceEmail(identity.email) !== invitation.email) {
    throw Object.assign(new Error("Sign in with the Google account invited to this workspace."), { status: 403 });
  }
  const timestamp = new Date().toISOString();
  const claimed = await db.prepare(
    "UPDATE workspace_invitations SET accepted_at=? WHERE id=? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>? RETURNING tenant_id,role"
  ).bind(timestamp, invitation.id, timestamp).first();
  if (!claimed) throw Object.assign(new Error("This invitation has already been used or expired."), { status: 409 });
  await db.prepare(
    "INSERT INTO tenant_memberships(tenant_id,user_id,role,status,created_at) VALUES(?,?,?,'active',?) ON CONFLICT(tenant_id,user_id) DO UPDATE SET role=excluded.role,status='active'"
  ).bind(claimed.tenant_id, identity.userId, claimed.role, timestamp).run();
  return { accepted: true, workspace_id: claimed.tenant_id, role: claimed.role };
}

export async function revokeWorkspaceInvitation(db, identity, invitationId) {
  await requireManager(db, identity);
  const result = await db.prepare(
    "UPDATE workspace_invitations SET revoked_at=? WHERE id=? AND tenant_id=? AND accepted_at IS NULL AND revoked_at IS NULL"
  ).bind(new Date().toISOString(), invitationId, identity.id).run();
  if (!result.meta?.changes) throw Object.assign(new Error("Invitation not found or already used."), { status: 404 });
  return { revoked: true };
}
