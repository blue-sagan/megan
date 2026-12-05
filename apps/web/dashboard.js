(() => {
  const root = document.querySelector("[data-megan-dashboard]");
  if (!root) return;
  const $ = id => root.querySelector("#" + id);
  const set = (id, value) => { const node = $(id); if (node) node.textContent = value; };
  const safe = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const boundedPercent = value => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(0, Math.min(100, number)) : null;
  };
  async function get(path) {
    const response = await fetch(path, { credentials:"same-origin", cache:"no-store", headers:{Accept:"application/json"} });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Request failed");
    return data;
  }
  function formatTime(value) {
    if (!value) return "TIME UNAVAILABLE";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString(undefined, {month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"});
  }
  function updateClock() {
    const now = new Date();
    set("dashboard-date", now.toLocaleDateString(undefined, {weekday:"long",day:"2-digit",month:"long",year:"numeric"}).toUpperCase());
    set("dashboard-clock", now.toLocaleTimeString(undefined, {hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false}));
  }
  function renderPlatforms(items) {
    const host = $("dashboard-platforms");
    if (!host) return;
    host.innerHTML = items.map(item => {
      const state = item.available === false ? "UNAVAILABLE" : item.connected ? "CONNECTED" : "NOT LINKED";
      const cls = item.available === false ? "is-unavailable" : item.connected ? "is-connected" : "is-disconnected";
      return '<span class="reference-platform ' + cls + '"><i></i>' + safe(item.name) + '<b>' + state + '</b></span>';
    }).join("");
  }
  function renderProviders(data) {
    const host = $("dashboard-provider-status");
    if (!host) return;
    const rows = [];
    if (data?.workers_ai_connected) rows.push({name:"Cloudflare Workers AI",connected:true,active:data.active_provider === "workers_ai"});
    for (const provider of data?.providers || []) {
      rows.push({name:provider.name || provider.id,connected:provider.connected === true,active:data.active_provider === provider.id});
    }
    const connected = rows.filter(item => item.connected);
    host.innerHTML = rows.length ? rows.map(item =>
      '<div class="reference-provider"><span class="reference-provider-led ' + (item.connected ? "is-connected" : "") + '"></span><span>' + safe(item.name) + '</span><b class="' + (item.connected ? "is-connected" : "is-disconnected") + '">' + (item.active ? "ACTIVE" : item.connected ? "READY" : "OFFLINE") + '</b></div>'
    ).join("") : "<p>No provider status available.</p>";
    const count = connected.length;
    set("dashboard-model-count", String(count));
  }
  function renderAgents(agents) {
    const host = $("dashboard-agents");
    if (!host) return;
    set("dashboard-agent-count", agents.length + " ROUTING PROFILES");
    host.innerHTML = agents.length ? agents.slice(0,6).map((agent,index) =>
      '<article class="reference-agent"><span class="reference-agent-icon">' + ["◎","⌕","◷","⌘","◈","◇"][index % 6] + '</span><div><strong>' + safe(agent.name || "Megan agent") + '</strong><small>' + safe((agent.capabilities || []).slice(0,2).join(" · ") || agent.description || "Available assistant capability") + '</small></div><b>AVAILABLE</b></article>'
    ).join("") : "<p>Agent profiles are unavailable.</p>";
  }
  function renderFeed(actions) {
    const host = $("dashboard-live-feed");
    if (!host) return;
    const items = actions.slice(0,4);
    host.innerHTML = items.length ? items.map(item =>
      '<article class="reference-feed-item"><i class="' + (item.status === "failed" ? "feed-error" : item.status === "completed" ? "feed-done" : "feed-pending") + '"></i><div><strong>' + safe(item.summary || item.kind || "Megan activity") + '</strong><small>' + safe(String(item.status || "updated").replaceAll("_"," ").toUpperCase()) + ' · ' + safe(formatTime(item.updated_at || item.created_at)) + '</small></div></article>'
    ).join("") : "<p>No recent mission activity.</p>";
  }
  function renderAlerts(actions) {
    const host = $("dashboard-alerts");
    if (!host) return;
    const alerts = actions.filter(item => item.status === "failed" || item.status === "pending_approval");
    set("dashboard-alert-count", String(alerts.length));
    host.innerHTML = alerts.length ? alerts.slice(0,2).map(item =>
      '<div class="reference-alert-item"><b>' + safe(item.status === "failed" ? "FAILED" : "APPROVAL") + '</b><span>' + safe(item.summary || item.kind || "Mission alert") + '</span></div>'
    ).join("") : '<p class="reference-no-alerts">NO ACTIVE ALERTS</p>';
  }
  function renderTimeline(events, actions) {
    const host = $("dashboard-timeline");
    if (!host) return;
    const rows = [
      ...events.map(item => ({title:item.summary || "Calendar event",time:item.start,kind:"CALENDAR"})),
      ...actions.slice(0,3).map(item => ({title:item.summary || item.kind || "Mission",time:item.updated_at || item.created_at,kind:String(item.status || "TASK").replaceAll("_"," ").toUpperCase()}))
    ].filter(item => item.time).sort((a,b) => new Date(a.time) - new Date(b.time)).slice(0,5);
    host.innerHTML = rows.length ? rows.map(item =>
      '<article class="reference-timeline-item"><span class="reference-timeline-time">' + safe(formatTime(item.time)) + '</span><span class="reference-timeline-marker"></span><div><strong>' + safe(item.title) + '</strong><small>' + safe(item.kind) + '</small></div></article>'
    ).join("") : "<p>No upcoming calendar events or recent missions.</p>";
  }
  function setDial(id, value) {
    const dial = $(id);
    if (!dial) return;
    dial.style.setProperty("--dial-value", value === null ? "0%" : String(value) + "%");
  }
  function renderTelemetry(agentList) {
    const activeAgent = agentList.some(agent => agent.status === "active");
    const freshTelemetry = agentList
      .filter(agent => agent.status === "active" && agent.telemetry && agent.telemetry_updated_at)
      .filter(agent => Date.now() - new Date(agent.telemetry_updated_at).getTime() <= 90000)
      .sort((a,b) => new Date(b.telemetry_updated_at) - new Date(a.telemetry_updated_at))[0]?.telemetry;
    const cpu = freshTelemetry ? boundedPercent(freshTelemetry.cpu_percent) : null;
    const ram = freshTelemetry ? boundedPercent(freshTelemetry.ram_percent) : null;
    const network = freshTelemetry?.network_status ? String(freshTelemetry.network_status).toUpperCase() : null;
    set("dashboard-cpu", cpu === null ? "UNAVAILABLE" : cpu.toFixed(1) + "%");
    set("dashboard-ram", ram === null ? "UNAVAILABLE" : ram.toFixed(1) + "%");
    set("dashboard-network", network || (activeAgent ? "WAITING FOR TELEMETRY" : "NO DEVICE"));
    set("dashboard-network-label", network || "—");
    set("dashboard-device-state", activeAgent ? (freshTelemetry ? "ONLINE" : "PAIRED · WAITING") : "NOT PAIRED");
    set("dashboard-cpu-dial-value", cpu === null ? "—" : cpu.toFixed(0) + "%");
    set("dashboard-ram-dial-value", ram === null ? "—" : ram.toFixed(0) + "%");
    setDial("dashboard-cpu-dial", cpu);
    setDial("dashboard-ram-dial", ram);
    const cpuMeter = $("dashboard-cpu-meter"), ramMeter = $("dashboard-ram-meter");
    if (cpuMeter) cpuMeter.style.width = (cpu ?? 0) + "%";
    if (ramMeter) ramMeter.style.width = (ram ?? 0) + "%";
    set("dashboard-telemetry-note", freshTelemetry ? "Latest authenticated Windows snapshot · " + formatTime(agentList.find(agent => agent.telemetry === freshTelemetry)?.telemetry_updated_at) : "Waiting for authenticated Windows telemetry. Missing or stale values are not estimated.");
  }
  let trackedActionCount = 0;
  function renderMemory(actions) {
    if (Array.isArray(actions)) trackedActionCount = actions.length;
    const messages = document.querySelectorAll("#chat-messages .chat-message").length;
    set("dashboard-session-messages", String(messages));
    set("dashboard-action-count", String(trackedActionCount));
  }
  async function refresh() {
    const [health, providers, google, microsoft, me, agents, actions, agentProfiles] = await Promise.all([
      get("/api/health").catch(() => null),
      get("/api/ai/providers").catch(() => null),
      get("/api/integrations/google/status").catch(() => null),
      get("/api/workspace/microsoft/status").catch(() => null),
      get("/api/me").catch(() => null),
      get("/api/desktop/agents").catch(() => null),
      get("/api/actions?limit=100").catch(() => []),
      get("/api/agents").catch(() => ({agents:[]}))
    ]);
    const actionList = Array.isArray(actions) ? actions : Array.isArray(actions?.actions) ? actions.actions : [];
    const agentList = Array.isArray(agents?.agents) ? agents.agents : [];
    const providerCount = providers ? (providers.workers_ai_connected ? 1 : 0) + (providers.providers || []).filter(p => p.connected).length : null;
    set("dashboard-model-count", providerCount === null ? "—" : String(providerCount));
    const active = providers?.active_model || health?.model;
    set("dashboard-active-models", active ? String(active) : "Unavailable");
    set("dashboard-system", health?.status === "ok" ? "MEGAN CORE ONLINE" : "CORE UNAVAILABLE");
    set("dashboard-owner", me?.email || "Account information unavailable");
    renderTelemetry(agentList);
    renderProviders(providers);
    renderAgents(Array.isArray(agentProfiles?.agents) ? agentProfiles.agents : []);
    renderFeed(actionList);
    renderAlerts(actionList);
    renderMemory(actionList);
    const [github, cloudflare, supabase, whatsapp, notion, slack] = await Promise.all([
      get("/api/workspace/github/status").catch(() => null),
      get("/api/workspace/cloudflare/status").catch(() => null),
      get("/api/integrations/supabase/status").catch(() => null),
      get("/api/workspace/whatsapp/status").catch(() => null),
      get("/api/workspace/notion/status").catch(() => null),
      get("/api/workspace/slack/status").catch(() => null)
    ]);
    renderPlatforms([
      {name:"Google",available:google !== null,connected:google?.connected === true},
      {name:"GitHub",available:github !== null,connected:github?.connected === true},
      {name:"Cloudflare",available:cloudflare !== null,connected:cloudflare?.connected === true},
      {name:"Supabase",available:supabase !== null,connected:supabase?.connected === true},
      {name:"Microsoft",available:microsoft !== null,connected:microsoft?.connected === true},
      {name:"WhatsApp",available:whatsapp !== null,connected:whatsapp?.connected === true},
      {name:"Notion",available:notion !== null,connected:notion?.connected === true},
      {name:"Slack",available:slack !== null,connected:slack?.connected === true}
    ]);
    const eventRequests = [];
    if (google?.connected) eventRequests.push(get("/api/integrations/google/calendar/events?maxResults=15").then(data => (data.events || []).map(event => ({summary:event.summary,start:event.start,location:event.location}))).catch(() => []));
    if (microsoft?.connected) eventRequests.push(get("/api/workspace/microsoft/calendar/events?days=30").then(data => (data.events || []).map(event => ({summary:event.subject,start:event.start,location:event.location}))).catch(() => []));
    const eventGroups = await Promise.all(eventRequests);
    const events = eventGroups.flat().sort((a,b) => new Date(a.start || 0) - new Date(b.start || 0));
    renderTimeline(events, actionList);
    if (!eventRequests.length) set("dashboard-timeline", "Connect Google Calendar or Microsoft Outlook to show upcoming events.");
  }
  window.addEventListener("megan:voice-state", event => {
    const state = ["standby","listening","thinking","speaking"].includes(event.detail?.state) ? event.detail.state : "standby";
    const core = $("dashboard-core");
    if (!core) return;
    core.dataset.coreState = state;
    core.classList.toggle("is-speaking", state === "speaking");
    set("dashboard-core-status", state.toUpperCase());
  });
  const searchForm = $("dashboard-search-form");
  searchForm?.addEventListener("submit", event => {
    event.preventDefault();
    const query = $("dashboard-search")?.value.trim();
    const chatInput = document.getElementById("chat-input");
    const chatForm = document.getElementById("chat-form");
    if (!query || !chatInput || !chatForm) return;
    chatInput.value = query;
    chatForm.requestSubmit();
    $("dashboard-search").value = "";
  });
  const chatMessages = document.getElementById("chat-messages");
  if (chatMessages && typeof MutationObserver !== "undefined") {
    new MutationObserver(() => renderMemory([])).observe(chatMessages, {childList:true,subtree:true});
  }
  updateClock();
  window.setInterval(updateClock, 1000);
  refresh();
  window.setInterval(refresh, 60000);
})();