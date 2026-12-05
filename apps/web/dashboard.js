(() => {
  const root = document.querySelector("[data-megan-dashboard]");
  if (!root) return;
  const $ = id => root.querySelector("#" + id);
  const set = (id, value) => { const node = $(id); if (node) node.textContent = value; };
  const safe = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  async function get(path) {
    const response = await fetch(path, { credentials:"same-origin", cache:"no-store", headers:{Accept:"application/json"} });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Request failed");
    return data;
  }
  function renderPlatforms(items) {
    const host = $("dashboard-platforms");
    if (!host) return;
    host.innerHTML = items.map(item => {
      const state = item.available === false ? "Unavailable" : item.connected ? "Connected" : "Not connected";
      const className = item.available === false ? "is-unavailable" : item.connected ? "is-connected" : "is-disconnected";
      return '<div class="dashboard-platform"><span>' + safe(item.name) + '</span><b class="' + className + '">' + state + '</b></div>';
    }).join("");
  }
  function renderEvents(events) {
    const host = $("dashboard-events");
    if (!host) return;
    if (!events.length) { host.textContent = "No upcoming events found."; return; }
    host.innerHTML = events.slice(0,5).map(event => '<article class="dashboard-event"><strong>' + safe(event.summary || "Untitled event") + '</strong><small>' + safe(event.start || "Time unavailable") + (event.location ? " · " + safe(event.location) : "") + '</small></article>').join("");
  }
  function renderAlerts(actions) {
    const host = $("dashboard-alerts");
    if (!host) return;
    const alerts = actions.filter(item => item.status === "failed" || item.status === "pending_approval");
    if (!alerts.length) { host.textContent = "No active alerts."; return; }
    host.innerHTML = alerts.slice(0,6).map(item => '<article class="dashboard-alert ' + (item.status === "failed" ? "alert-error" : "alert-pending") + '"><strong>' + safe(item.summary || item.kind || "Task alert") + '</strong><small>' + safe(item.status === "failed" ? "Failed" : "Awaiting your approval") + '</small></article>').join("");
  }
  async function refresh() {
    const [health, providers, google, microsoft, me, agents, actions] = await Promise.all([
      get("/api/health").catch(() => null),
      get("/api/ai/providers").catch(() => null),
      get("/api/integrations/google/status").catch(() => null),
      get("/api/workspace/microsoft/status").catch(() => null),
      get("/api/me").catch(() => null),
      get("/api/desktop/agents").catch(() => null),
      get("/api/actions?limit=100").catch(() => null)
    ]);
    const count = providers ? (providers.workers_ai_connected ? 1 : 0) + (providers.providers || []).filter(p => p.connected).length : null;
    set("dashboard-model-count", count === null ? "—" : String(count));
    const active = providers?.active_model || health?.model;
    set("dashboard-active-models", active ? String(active) : "Unavailable");
    set("dashboard-system", health?.status === "ok" ? "Cloud core online" : "Cloud core unavailable");
    set("dashboard-owner", me?.email || "Account information unavailable");
    const agentList = Array.isArray(agents?.agents) ? agents.agents : [];
    const activeAgent = agentList.some(agent => agent.status === "active");
    const freshTelemetry = agentList
      .filter(agent => agent.status === "active" && agent.telemetry && agent.telemetry_updated_at)
      .filter(agent => Date.now() - new Date(agent.telemetry_updated_at).getTime() <= 90000)
      .sort((a,b) => new Date(b.telemetry_updated_at) - new Date(a.telemetry_updated_at))[0]?.telemetry;
    set("dashboard-cpu", freshTelemetry ? Number(freshTelemetry.cpu_percent).toFixed(1) + "%" : "Unavailable");
    set("dashboard-ram", freshTelemetry ? Number(freshTelemetry.ram_percent).toFixed(1) + "%" : "Unavailable");
    set("dashboard-network", freshTelemetry
      ? String(freshTelemetry.network_status || "unknown").toUpperCase()
      : activeAgent ? "Waiting for Windows telemetry" : "Unavailable");
    const [github, cloudflare, supabase, whatsapp] = await Promise.all([
      get("/api/workspace/github/status").catch(() => null),
      get("/api/workspace/cloudflare/status").catch(() => null),
      get("/api/integrations/supabase/status").catch(() => null),
      get("/api/workspace/whatsapp/status").catch(() => null)
    ]);
    renderPlatforms([
      {name:"Google",available:google !== null,connected:google?.connected === true},
      {name:"GitHub",available:github !== null,connected:github?.connected === true},
      {name:"Cloudflare",available:cloudflare !== null,connected:cloudflare?.connected === true},
      {name:"Supabase",available:supabase !== null,connected:supabase?.connected === true},
      {name:"Microsoft",available:microsoft !== null,connected:microsoft?.connected === true},
      {name:"WhatsApp",available:whatsapp !== null,connected:whatsapp?.connected === true}
    ]);
    renderAlerts(Array.isArray(actions?.actions) ? actions.actions : Array.isArray(actions) ? actions : []);
    const eventRequests = [];
    if (google?.connected) eventRequests.push(get("/api/integrations/google/calendar/events?maxResults=15").then(data => (data.events || []).map(event => ({summary:event.summary,start:event.start,location:event.location}))).catch(() => []));
    if (microsoft?.connected) eventRequests.push(get("/api/workspace/microsoft/calendar/events?days=30").then(data => (data.events || []).map(event => ({summary:event.subject,start:event.start,location:event.location}))).catch(() => []));
    const eventGroups = await Promise.all(eventRequests);
    const events = eventGroups.flat().sort((a,b) => new Date(a.start || 0) - new Date(b.start || 0));
    renderEvents(events);
    if (!eventRequests.length) set("dashboard-events", "Connect Google Calendar or Microsoft Outlook to show upcoming events.");
  }
  window.addEventListener("megan:voice-state", event => {
    const state = ["standby","listening","thinking","speaking"].includes(event.detail?.state) ? event.detail.state : "standby";
    const core = $("dashboard-core");
    if (!core) return;
    core.dataset.coreState = state;
    core.classList.toggle("is-speaking", state === "speaking");
    set("dashboard-core-status", state.toUpperCase());
  });
  refresh();
  window.setInterval(refresh, 60000);
})();
