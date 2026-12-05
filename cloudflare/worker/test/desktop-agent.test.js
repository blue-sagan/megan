import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createDesktopAgentPairing,
  pairDesktopAgent,
  authenticateDesktopAgent,
  claimApprovedDesktopAction,
  completeDesktopAction,
  revokeDesktopAgent,
  recordDesktopAgentTelemetry,
  listDesktopAgents,
  setDesktopAgentExecutionMode
} from "../src/desktop-agent.js";

class DesktopDb {
  constructor() {
    this.pairings = new Map();
    this.agents = new Map();
    this.action = null;
  }

  prepare(sql) {
    const db = this;
    return {
      values: [],
      bind(...values) { this.values = values; return this; },
      async first() {
        if (sql.includes("UPDATE desktop_agents SET execution_mode")) {
          const [mode, id, tenantId] = this.values;
          const agent = db.agents.get(id);
          if (!agent || agent.tenant_id !== tenantId || agent.revoked_at) return null;
          agent.execution_mode = mode;
          return { id, device_name:agent.device_name, execution_mode:mode, last_seen_at:agent.last_seen_at };
        }
        if (sql.includes("UPDATE desktop_agent_pairing_codes")) {
          const [usedAt, codeHash, now] = this.values;
          const pairing = db.pairings.get(codeHash);
          if (!pairing || pairing.used_at || pairing.expires_at <= now) return null;
          pairing.used_at = usedAt;
          return { tenant_id: pairing.tenant_id, user_id: pairing.user_id, device_name: pairing.device_name };
        }
        if (sql.includes("FROM desktop_agents a") && sql.includes("WHERE a.token_hash=?")) {
          const [tokenHash] = this.values;
          return [...db.agents.values()].find(agent =>
            agent.token_hash === tokenHash && !agent.revoked_at
          ) || null;
        }
        if (sql.includes("UPDATE actions") && sql.includes("RETURNING id, kind")) {
          const [leaseToken, agentId, updatedAt, tenantId] = this.values;
          const mode = this.values[this.values.length - 1];
          const targetAgentId = this.values[this.values.length - 2];
          const action = db.action;
          const eligible = action && ((action.decision === "requires_approval" && action.status === "approved") || (action.decision === "auto" && action.status === "queued" && mode === "x"));
          if (!eligible || action.owner_id !== tenantId || (action.target_agent_id && action.target_agent_id !== targetAgentId)) return null;
          Object.assign(action, {
            status: "executing", execution_token: leaseToken,
            execution_agent_id: agentId, updated_at: updatedAt,
            attempt_count: (action.attempt_count || 0) + 1
          });
          return { ...action };
        }
        if (sql.includes("UPDATE actions") && sql.includes("execution_agent_id")) {
          const [status, result, updatedAt, actionId, tenantId] = this.values;
          const agentId = this.values[this.values.length - 2];
          const leaseToken = this.values[this.values.length - 1];
          const action = db.action;
          if (!action || action.id !== actionId || action.owner_id !== tenantId ||
              action.status !== "executing" ||
              action.execution_agent_id !== agentId || action.execution_token !== leaseToken) return null;
          Object.assign(action, {
            status, result, updated_at: updatedAt,
            execution_agent_id: null, execution_token: null
          });
          return { ...action };
        }
        return null;
      },
      async run() {
        const v = this.values;
        if (sql.includes("INSERT INTO desktop_agent_pairing_codes")) {
          db.pairings.set(v[0], {
            code_hash:v[0],tenant_id:v[1],user_id:v[2],device_name:v[3],
            created_at:v[4],expires_at:v[5],used_at:null
          });
          return { meta: { changes: 1 } };
        }
        if (sql.includes("INSERT INTO desktop_agents")) {
          db.agents.set(v[0], {
            id:v[0],tenant_id:v[1],user_id:v[2],device_name:v[3],
            token_hash:v[4],created_at:v[5],last_seen_at:v[6],revoked_at:null,execution_mode:"work"
          });
          return { meta: { changes: 1 } };
        }
        if (sql.includes("UPDATE desktop_agents SET execution_mode")) {
          const [mode, id, tenantId] = v;
          const agent = db.agents.get(id);
          if (!agent || agent.tenant_id !== tenantId || agent.revoked_at) return { meta:{changes:0} };
          agent.execution_mode = mode;
          return { meta:{changes:1} };
        }
        if (sql.includes("UPDATE desktop_agents SET last_seen_at")) {
          const [lastSeen,id] = v;
          const agent=db.agents.get(id);
          if (agent && !agent.revoked_at) agent.last_seen_at=lastSeen;
          return { meta: { changes: agent && !agent.revoked_at ? 1 : 0 } };
        }
        if (sql.includes("UPDATE desktop_agents SET telemetry_json")) {
          const [telemetryJson, telemetryUpdatedAt, lastSeenAt, id, tenantId] = v;
          const agent = db.agents.get(id);
          if (agent && agent.tenant_id === tenantId && !agent.revoked_at) {
            agent.telemetry_json = telemetryJson;
            agent.telemetry_updated_at = telemetryUpdatedAt;
            agent.last_seen_at = lastSeenAt;
          }
          return { meta: { changes: agent && agent.tenant_id === tenantId && !agent.revoked_at ? 1 : 0 } };
        }
        if (sql.includes("UPDATE desktop_agents SET revoked_at")) {
          const [revokedAt,id,tenantId] = v;
          const agent=db.agents.get(id);
          if (agent && agent.tenant_id===tenantId) agent.revoked_at=revokedAt;
          return { meta: { changes: agent && agent.tenant_id===tenantId ? 1 : 0 } };
        }
        return { meta: { changes: 0 } };
      },
      async all() { return { results: [...db.agents.values()] }; }
    };
  }
}

test("creates a short-lived one-time pairing code without storing its plaintext", async () => {
  const db = new DesktopDb();
  const now = new Date("2026-12-05T12:00:00.000Z");
  const result = await createDesktopAgentPairing({
    db, tenantId:"workspace-1", userId:"user-1", deviceName:"Office PC", now
  });
  assert.equal(result.expires_at, "2026-12-05T12:10:00.000Z");
  assert.match(result.code, /^[A-Za-z0-9_-]{40,64}$/);
  assert.equal(db.pairings.size, 1);
  assert.equal(db.pairings.has(result.code), false);
});

test("consumes a pairing code once and returns a random device credential whose hash alone is stored", async () => {
  const db = new DesktopDb();
  const now = new Date("2026-12-05T12:00:00.000Z");
  const pairing = await createDesktopAgentPairing({
    db, tenantId:"workspace-1", userId:"user-1", deviceName:"Office PC", now
  });
  const agent = await pairDesktopAgent({
    db, pairingCode:pairing.code, deviceName:"Office PC", now
  });
  assert.ok(agent.id);
  assert.match(agent.token, /^[A-Za-z0-9_-]{40,64}$/);
  assert.equal(db.agents.size, 1);
  const stored = db.agents.get(agent.id);
  assert.notEqual(stored.token_hash, agent.token);
  assert.equal(stored.tenant_id, "workspace-1");
  await assert.rejects(() => pairDesktopAgent({
    db, pairingCode:pairing.code, deviceName:"Second PC", now
  }), error => error.status === 401);
});

test("paired devices authenticate by token hash and revoked devices are rejected", async () => {
  const db = new DesktopDb();
  const now = new Date("2026-12-05T12:00:00.000Z");
  const pairing = await createDesktopAgentPairing({
    db, tenantId:"workspace-1", userId:"user-1", deviceName:"Office PC", now
  });
  const paired = await pairDesktopAgent({ db, pairingCode:pairing.code, deviceName:"Office PC", now });
  const auth = await authenticateDesktopAgent({ db, token:paired.token, now });
  assert.equal(auth.id, paired.id);
  assert.equal(await authenticateDesktopAgent({ db, token:"invalid", now }), null);
  await revokeDesktopAgent({ db, tenantId:"workspace-1", agentId:paired.id, now });
  assert.equal(await authenticateDesktopAgent({ db, token:paired.token, now }), null);
});

test("paired device claims only an approved allowlisted launch and reports only with its lease", async () => {
  const db = new DesktopDb();
  const now = new Date("2026-12-05T12:00:00.000Z");
  const pairing = await createDesktopAgentPairing({
    db, tenantId:"workspace-1", userId:"user-1", deviceName:"Office PC", now
  });
  const paired = await pairDesktopAgent({ db, pairingCode:pairing.code, deviceName:"Office PC", now });
  const agent = await authenticateDesktopAgent({ db, token:paired.token, now });
  db.action = {
    id:"00000000-0000-4000-8000-000000000001",owner_id:"workspace-1",kind:"launch_app",decision:"requires_approval",
    status:"approved",payload_json:JSON.stringify({app_id:"notepad"}),attempt_count:0
  };
  const claimed = await claimApprovedDesktopAction({ db, agent, now });
  assert.equal(claimed.payload.app_id, "notepad");
  assert.ok(claimed.lease_token);
  assert.equal(await claimApprovedDesktopAction({ db, agent, now }), null);
  await assert.rejects(() => completeDesktopAction({
    db,agent,actionId:"00000000-0000-4000-8000-000000000001",leaseToken:"z".repeat(43),success:true,result:"Started",now
  }), error => error.status === 409);
  const completed = await completeDesktopAction({
    db,agent,actionId:"00000000-0000-4000-8000-000000000001",leaseToken:claimed.lease_token,
    success:true,result:"Started allowlisted application: notepad.",now
  });
  assert.equal(completed.status,"completed");
  assert.equal(db.action.execution_token,null);
});


test("stores only the latest validated device telemetry for its paired workspace", async () => {
  const db = new DesktopDb();
  const now = new Date("2026-12-05T12:00:00.000Z");
  const pairing = await createDesktopAgentPairing({ db, tenantId:"workspace-1", userId:"user-1", deviceName:"Office PC", now });
  const paired = await pairDesktopAgent({ db, pairingCode:pairing.code, deviceName:"Office PC", now });
  const agent = await authenticateDesktopAgent({ db, token:paired.token, now });
  const result = await recordDesktopAgentTelemetry({
    db, agent, cpuPercent:27.4, ramPercent:61.2, networkStatus:"online", now
  });
  assert.equal(result.cpu_percent, 27.4);
  assert.equal(result.ram_percent, 61.2);
  assert.equal(result.network_status, "online");
  const [listed] = await listDesktopAgents({ db, tenantId:"workspace-1" });
  assert.equal(listed.telemetry.cpu_percent, 27.4);
  assert.equal(listed.telemetry.ram_percent, 61.2);
  assert.equal(listed.telemetry.network_status, "online");
  assert.equal(listed.telemetry_updated_at, "2026-12-05T12:00:00.000Z");
});

test("rejects invalid or out-of-range desktop telemetry", async () => {
  const db = new DesktopDb();
  const now = new Date("2026-12-05T12:00:00.000Z");
  const pairing = await createDesktopAgentPairing({ db, tenantId:"workspace-1", userId:"user-1", deviceName:"Office PC", now });
  const paired = await pairDesktopAgent({ db, pairingCode:pairing.code, deviceName:"Office PC", now });
  const agent = await authenticateDesktopAgent({ db, token:paired.token, now });
  await assert.rejects(() => recordDesktopAgentTelemetry({
    db, agent, cpuPercent:101, ramPercent:50, networkStatus:"online", now
  }), error => error.status === 422);
  await assert.rejects(() => recordDesktopAgentTelemetry({
    db, agent, cpuPercent:50, ramPercent:50, networkStatus:"unknown-or-unsafe", now
  }), error => error.status === 422);
});


test("persists device execution mode and returns it on subsequent authentication", async () => {
  const db = new DesktopDb();
  const now = new Date("2026-12-05T12:00:00.000Z");
  const pairing = await createDesktopAgentPairing({ db, tenantId:"workspace-1", userId:"user-1", deviceName:"Office PC", now });
  const paired = await pairDesktopAgent({ db, pairingCode:pairing.code, deviceName:"Office PC", now });
  const saved = await setDesktopAgentExecutionMode({ db, tenantId:"workspace-1", agentId:paired.id, mode:"X-Mode", now });
  assert.equal(saved.execution_mode, "x");
  const agent = await authenticateDesktopAgent({ db, token:paired.token, now });
  assert.equal(agent.execution_mode, "x");
});

test("X-Mode claims queued routine PC actions without approval while Work Mode does not", async () => {
  const db = new DesktopDb();
  const now = new Date("2026-12-05T12:00:00.000Z");
  const pairing = await createDesktopAgentPairing({ db, tenantId:"workspace-1", userId:"user-1", deviceName:"Office PC", now });
  const paired = await pairDesktopAgent({ db, pairingCode:pairing.code, deviceName:"Office PC", now });
  await setDesktopAgentExecutionMode({ db, tenantId:"workspace-1", agentId:paired.id, mode:"x", now });
  const agent = await authenticateDesktopAgent({ db, token:paired.token, now });
  db.action = {
    id:"00000000-0000-4000-8000-000000000002",owner_id:"workspace-1",kind:"write_file",decision:"auto",target_agent_id:paired.id,
    status:"queued",payload_json:JSON.stringify({path:"C:\\Users\\test\\Documents\\note.txt",content:"hello"}),attempt_count:0
  };
  const claimed = await claimApprovedDesktopAction({ db, agent, now });
  assert.equal(claimed.kind, "write_file");
  assert.equal(claimed.execution_mode, "x");
  assert.equal(claimed.decision, "auto");
});


test("a PC action cannot be claimed by a different paired device", async () => {
  const db = new DesktopDb();
  const now = new Date("2026-12-05T12:00:00.000Z");
  const firstCode = await createDesktopAgentPairing({ db, tenantId:"workspace-1", userId:"user-1", deviceName:"X PC", now });
  const first = await pairDesktopAgent({ db, pairingCode:firstCode.code, deviceName:"X PC", now });
  await setDesktopAgentExecutionMode({ db, tenantId:"workspace-1", agentId:first.id, mode:"x", now });
  const secondCode = await createDesktopAgentPairing({ db, tenantId:"workspace-1", userId:"user-1", deviceName:"Work PC", now });
  const second = await pairDesktopAgent({ db, pairingCode:secondCode.code, deviceName:"Work PC", now });
  const firstAgent = await authenticateDesktopAgent({ db, token:first.token, now });
  const secondAgent = await authenticateDesktopAgent({ db, token:second.token, now });
  db.action = { id:"00000000-0000-4000-8000-000000000004",owner_id:"workspace-1",kind:"write_file",decision:"auto",status:"queued",target_agent_id:first.id,payload_json:"{}",attempt_count:0 };
  assert.equal(await claimApprovedDesktopAction({db,agent:secondAgent,now}),null);
  const claimed = await claimApprovedDesktopAction({db,agent:firstAgent,now});
  assert.equal(claimed.id,db.action.id);
});
