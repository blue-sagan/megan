const $ = (id) => document.getElementById(id);
let supabaseClient = null;
let currentSession = null;
let currentThreadId = null;
let chatHistory = [];
let providerCache = [];
let pendingImage = null;
let activeWorkspaceUserId = null;

function toast(message, isError = false) {
  const node = document.createElement("div");
  node.className = "toast" + (isError ? " error" : "");
  node.textContent = message;
  document.body.append(node);
  window.setTimeout(() => node.remove(), 4200);
}
function setStatus(id, message, isError = false) {
  const node = $(id);
  if (!node) return;
  node.textContent = message || "";
  node.classList.toggle("error", isError);
}
function escapeText(value) {
  return String(value ?? "");
}
async function api(path, options = {}) {
  if (!supabaseClient) throw new Error("Authentication is not ready.");
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (!session?.access_token) throw new Error("Your session has expired. Sign in again.");
  const headers = new Headers(options.headers || {});
  headers.set("Authorization", "Bearer " + session.access_token);
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  const response = await fetch(path, { ...options, headers, cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Megan could not complete that request.");
  return data;
}
function currentRoute() {
  const currentPath = window.location.pathname;
  const path = currentPath.endsWith("/") && currentPath !== "/"
    ? currentPath.slice(0, -1)
    : currentPath;
  if (path === "/login") return "login";
  if (path === "/app") return "app";
  return "landing";
}
function showLanding(message = "") {
  $("landingPage").hidden = false;
  $("authScreen").hidden = true;
  $("appShell").hidden = true;
  const status = $("landingStatus");
  if (status) {
    status.textContent = message;
    status.hidden = !message;
  }
}
function showAuth(message = "") {
  $("landingPage").hidden = true;
  $("authScreen").hidden = false;
  $("appShell").hidden = true;
  setStatus("authStatus", message);
}
function showWorkspace() {
  $("landingPage").hidden = true;
  $("authScreen").hidden = true;
  $("appShell").hidden = false;
}
function showView(view) {
  const names = { chat: "Assistant", models: "Model settings", memory: "Memory", integrations: "App connections" };
  for (const name of Object.keys(names)) {
    $(name + "View").hidden = name !== view;
    document.querySelector('[data-view="' + name + '"]')?.classList.toggle("active", name === view);
  }
  $("viewTitle").textContent = names[view] || "Assistant";
  if (view === "models") { loadProviders(); loadVoiceSettings(); }
  if (view === "memory") loadMemory();
  if (view === "integrations") { loadComposio(); loadMcpServers(); }
}
function updateHealth(health) {
  const pill = $("healthStatus");
  const services = health.services || {};
  const coreReady = services.supabase && services.encryption;
  pill.className = "health-pill " + (coreReady ? "ok" : "warn");
  pill.innerHTML = "<i></i>" + (coreReady ? "SECURE SERVICES READY" : "SETUP REQUIRED");
  pill.title = "Supabase: " + Boolean(services.supabase) + " · Encryption: " + Boolean(services.encryption) + " · Composio: " + Boolean(services.composio);
}
async function checkHealth() {
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    updateHealth(await response.json());
  } catch {
    $("healthStatus").textContent = "Service unavailable";
    $("healthStatus").className = "health-pill warn";
  }
}
async function handleSession(session) {
  currentSession = session || null;
  const route = currentRoute();

  if (!session) {
    activeWorkspaceUserId = null;
    if (route === "app" || route === "login") {
      showAuth(route === "app" ? "Sign in to open your private workspace." : "");
    } else {
      showLanding();
    }
    return;
  }

  // Do not bounce between /login and /app while Supabase restores or refreshes
  // a session. Update the visible route in place once authentication is known.
  if (route === "login") history.replaceState({}, "", "/app");
  if (route !== "app" && route !== "login") {
    showLanding();
    return;
  }

  showWorkspace();
  const email = session.user?.email || "Signed in";
  $("userEmail").textContent = email;
  $("userAvatar").textContent = (email[0] || "M").toUpperCase();

  if (activeWorkspaceUserId === session.user?.id) return;
  activeWorkspaceUserId = session.user?.id || null;

  await checkHealth();
  await Promise.allSettled([loadProviders(), loadThreads(), loadMemory(), loadComposio(), loadMcpServers(), loadVoiceSettings()]);
  const params = new URLSearchParams(location.search);
  if (params.get("composio") === "connected") {
    toast("App connection verified and completed.");
    history.replaceState({}, "", location.pathname);
    loadComposio();
  } else if (params.get("composio") === "failed") {
    toast("Composio could not verify this connection. Start again from Integrations.", true);
    history.replaceState({}, "", location.pathname);
  }
}
function loadSupabaseLibrary() {
  if (window.supabase?.createClient) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0";
    script.async = true;
    script.onload = resolve;
    script.onerror = () => reject(new Error("The Supabase browser client could not be loaded."));
    document.head.append(script);
  });
}
async function init() {
  if (currentRoute() === "landing") {
    showLanding();
    return;
  }

  try {
    const configResponse = await fetch("/api/config", { cache: "no-store" });
    const config = await configResponse.json();
    if (!configResponse.ok) throw new Error(config.error || "Supabase is not configured.");
    await loadSupabaseLibrary();
    if (!window.supabase?.createClient) throw new Error("The Supabase browser client could not be loaded.");
    supabaseClient = window.supabase.createClient(config.supabase_url, config.supabase_anon_key, {
      auth: {
        storage: window.sessionStorage,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: "pkce"
      }
    });
    const { data: { session } } = await supabaseClient.auth.getSession();
    await handleSession(session);
    supabaseClient.auth.onAuthStateChange((_event, nextSession) => {
      handleSession(nextSession);
    });
  } catch (error) {
    const route = currentRoute();
    if (route === "app" || route === "login") {
      showAuth(error.message);
    } else {
      showLanding(error.message);
    }
  }
}
$("googleSignIn").addEventListener("click", async () => {
  if (!supabaseClient) return setStatus("authStatus", "Authentication is not ready.", true);
  setStatus("authStatus", "Redirecting to Google…");
  const { error } = await supabaseClient.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: window.location.origin + "/app", queryParams: { prompt: "select_account" } }
  });
  if (error) setStatus("authStatus", error.message, true);
});
$("emailForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!supabaseClient) return setStatus("authStatus", "Authentication is not ready.", true);
  const email = $("emailInput").value.trim();
  setStatus("authStatus", "Sending your secure sign-in link…");
  const { error } = await supabaseClient.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: window.location.origin + "/app" }
  });
  setStatus("authStatus", error ? error.message : "Check your inbox for the sign-in link.", Boolean(error));
});
$("signOut").addEventListener("click", async () => {
  await supabaseClient?.auth.signOut();
  currentThreadId = null;
  chatHistory = [];
  activeWorkspaceUserId = null;
  history.replaceState({}, "", "/login");
  showAuth();
});
document.querySelectorAll("[data-view]").forEach((button) => {
  button.addEventListener("click", () => showView(button.dataset.view));
});
function renderProviderList(rows) {
  const list = $("providerList");
  list.replaceChildren();
  if (!rows.length) {
    list.innerHTML = '<div class="empty-state">No AI providers connected. Add one above to enable chat.</div>';
    return;
  }
  rows.forEach((row) => {
    const item = document.createElement("div");
    item.className = "provider-row";
    const details = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = row.display_name + " · " + row.provider;
    const meta = document.createElement("small");
    meta.textContent = row.protocol + " · " + row.base_url + " · key ending " + (row.key_hint || "••••");
    const profiles = document.createElement("small");
    profiles.textContent = Object.entries(row.model_profiles || {}).map(([key, value]) => key + ": " + value).join("  ·  ");
    details.append(title, meta, profiles);
    const remove = document.createElement("button");
    remove.className = "button button-quiet";
    remove.type = "button";
    remove.textContent = "Remove";
    remove.addEventListener("click", async () => {
      if (!confirm("Remove " + row.display_name + " from Megan?")) return;
      try {
        await api("/api/providers/" + encodeURIComponent(row.provider), { method: "DELETE" });
        toast("Provider removed.");
        await loadProviders();
      } catch (error) { toast(error.message, true); }
    });
    item.append(details, remove);
    list.append(item);
  });
}
async function loadProviders() {
  try {
    const result = await api("/api/providers");
    providerCache = result.data || [];
    renderProviderList(providerCache);
    const models = await api("/api/models");
    const select = $("modelSelect");
    const current = select.value || "auto";
    select.replaceChildren();
    (models.data || []).forEach((model) => {
      const option = document.createElement("option");
      option.value = model.id;
      option.textContent = model.label;
      select.append(option);
    });
    select.value = [...select.options].some((option) => option.value === current) ? current : "auto";
    if (!providerCache.length) setStatus("providerStatus", "Connect a provider to activate Megan's chat.");
  } catch (error) {
    renderProviderList([]);
    setStatus("providerStatus", error.message, true);
  }
}
$("discoverModels").addEventListener("click", async () => {
  const button = $("discoverModels");
  button.disabled = true;
  setStatus("providerStatus", "Discovering models from the provider…");
  try {
    const result = await api("/api/providers/discover", {
      method: "POST",
      body: JSON.stringify({
        base_url: $("providerUrl").value.trim(),
        api_key: $("providerKey").value,
        protocol: $("providerProtocol").value
      })
    });
    const datalist = $("availableModels");
    datalist.replaceChildren();
    (result.data || []).forEach((model) => {
      const option = document.createElement("option");
      option.value = model.id;
      datalist.append(option);
    });
    setStatus("providerStatus", "Found " + (result.data || []).length + " models. Assign model profiles, then save.");
  } catch (error) {
    setStatus("providerStatus", error.message, true);
  } finally { button.disabled = false; }
});
$("providerForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("saveProvider");
  button.disabled = true;
  setStatus("providerStatus", "Encrypting and saving provider credentials…");
  try {
    const provider = $("providerId").value.trim().toLowerCase();
    const result = await api("/api/providers", {
      method: "POST",
      body: JSON.stringify({
        provider,
        display_name: $("providerName").value.trim(),
        protocol: $("providerProtocol").value,
        base_url: $("providerUrl").value.trim(),
        api_key: $("providerKey").value,
        model_profiles: {
          fast: $("profileFast").value.trim(),
          reasoning: $("profileReasoning").value.trim(),
          coding: $("profileCoding").value.trim(),
          vision: $("profileVision").value.trim()
        }
      })
    });
    $("providerKey").value = "";
    setStatus("providerStatus", "Provider saved. Its API key is encrypted in your Supabase account.");
    toast(result.provider.display_name + " connected.");
    await loadProviders();
  } catch (error) {
    setStatus("providerStatus", error.message, true);
  } finally { button.disabled = false; }
});
$("refreshProviders").addEventListener("click", loadProviders);
function appendMessage(role, content, meta = "") {
  const container = $("chatMessages");
  const welcome = container.querySelector(".welcome-card");
  if (welcome) welcome.remove();
  const item = document.createElement("div");
  item.className = "message " + role;
  item.textContent = escapeText(content);
  if (meta) {
    const note = document.createElement("div");
    note.className = "message-meta";
    note.textContent = meta;
    item.append(note);
  }
  container.append(item);
  if (role === "assistant") { const speak = document.createElement("button"); speak.type = "button"; speak.className = "button button-quiet button-small"; speak.textContent = "▶ Speak"; speak.addEventListener("click", async () => { speak.disabled = true; try { await speakText(content); } catch (error) { toast(error.message, true); } finally { speak.disabled = false; } }); item.append(speak); if ($("autoSpeak")?.checked) speakText(content).catch((error) => toast(error.message, true)); }
  container.scrollTop = container.scrollHeight;
}
function renderWelcome() {
  $("chatMessages").innerHTML = '<div class="welcome-card"><div class="welcome-icon">✦</div><h3>One assistant. The right model for every task.</h3><p>Connect your AI providers in Model settings. Megan will route each request to the most suitable model profile.</p></div>';
}
async function loadThreads() {
  try {
    const result = await api("/api/threads");
    const list = $("threadList");
    list.replaceChildren();
    if (!(result.data || []).length) {
      list.innerHTML = '<p class="empty-small">Your conversations appear here.</p>';
      return;
    }
    result.data.forEach((thread) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "thread-item" + (thread.id === currentThreadId ? " active" : "");
      button.textContent = thread.title || "Conversation";
      button.title = thread.title || "Conversation";
      button.addEventListener("click", () => loadThread(thread.id));
      list.append(button);
    });
  } catch (error) {
    $("threadList").textContent = error.message;
  }
}
async function loadThread(id) {
  try {
    const result = await api("/api/threads/" + encodeURIComponent(id) + "/messages");
    currentThreadId = id;
    chatHistory = (result.data || []).map((message) => ({ role: message.role, content: message.content }));
    $("chatMessages").replaceChildren();
    if (!chatHistory.length) renderWelcome();
    chatHistory.forEach((message) => appendMessage(message.role, message.content));
    await loadThreads();
    showView("chat");
  } catch (error) { toast(error.message, true); }
}
$("newChat").addEventListener("click", () => {
  currentThreadId = null;
  chatHistory = [];
  renderWelcome();
  loadThreads();
  showView("chat");
  $("chatInput").focus();
});
$("chatForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("chatInput");
  const message = input.value.trim();
  const attachment = pendingImage;
  if (!message && !attachment) return;
  const textMessage = message || "Please analyze this image.";
  const button = $("sendButton");
  const userContent = attachment
    ? [{ type: "text", text: textMessage }, { type: "image_url", image_url: { url: attachment.dataUrl } }]
    : textMessage;
  chatHistory.push({ role: "user", content: userContent });
  appendMessage("user", textMessage + (attachment ? "\n[Image attached: " + attachment.name + "]" : ""));
  input.value = "";
  pendingImage = null;
  $("imageInput").value = "";
  $("imageAttachment").textContent = "";
  button.disabled = true;
  $("routeHint").textContent = "SELECTING MODEL…";
  try {
    const result = await api("/api/chat", {
      method: "POST",
      body: JSON.stringify({ messages: chatHistory, model: $("modelSelect").value || "auto", conversation_id: currentThreadId })
    });
    chatHistory[chatHistory.length - 1] = { role: "user", content: textMessage + (attachment ? " [Image attached: " + attachment.name + "]" : "") };
    currentThreadId = result.thread_id || currentThreadId;
    const assistant = result.choices?.[0]?.message?.content || "The provider returned an empty response.";
    chatHistory.push({ role: "assistant", content: assistant });
    const route = result.routed ? result.routed.provider + " · " + result.routed.profile + " · " + result.routed.model : "";
    appendMessage("assistant", assistant, route + (result.history_saved ? " · saved" : ""));
    $("routeHint").textContent = result.routed ? result.routed.profile.toUpperCase() : "AUTO ROUTING";
    await loadThreads();
  } catch (error) {
    chatHistory[chatHistory.length - 1] = { role: "user", content: textMessage + (attachment ? " [Image attached: " + attachment.name + "]" : "") };
    appendMessage("assistant", "I could not complete that request: " + error.message, "REQUEST FAILED");
    $("routeHint").textContent = "CHECK MODEL SETTINGS";
  } finally {
    button.disabled = false;
    input.focus();
  }
});
$("imageInput").addEventListener("change", () => {
  const file = $("imageInput").files?.[0];
  if (!file) return;
  if (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024) {
    $("imageInput").value = "";
    pendingImage = null;
    $("imageAttachment").textContent = "";
    toast("Choose an image smaller than 5 MB.", true);
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    pendingImage = { dataUrl: String(reader.result), name: file.name };
    $("imageAttachment").textContent = "ATTACHED · " + file.name;
  };
  reader.onerror = () => toast("Megan could not read that image.", true);
  reader.readAsDataURL(file);
});
$("chatInput").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    $("chatForm").requestSubmit();
  }
});

function readVoicePreferences() {
  try { return JSON.parse(localStorage.getItem("megan.voice.preferences") || "{}"); }
  catch { return {}; }
}
function saveVoicePreferences() {
  const preferences = {
    voiceURI: $("voiceSelect").value,
    rate: Number($("voiceRate").value || 1),
    pitch: Number($("voicePitch").value || 1),
    autoSpeak: $("autoSpeak").checked
  };
  try { localStorage.setItem("megan.voice.preferences", JSON.stringify(preferences)); }
  catch { /* Voice still works for this session when storage is unavailable. */ }
  return preferences;
}
function refreshBuiltInVoices() {
  const select = $("voiceSelect");
  if (!select || !("speechSynthesis" in window)) return;
  const voices = window.speechSynthesis.getVoices();
  const saved = readVoicePreferences();
  const previous = saved.voiceURI || select.value;
  select.replaceChildren();
  const systemOption = document.createElement("option");
  systemOption.value = "";
  systemOption.textContent = "System default";
  select.append(systemOption);
  voices.slice().sort((a, b) => a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name)).forEach((voice) => {
    const option = document.createElement("option");
    option.value = voice.voiceURI;
    option.textContent = voice.name + " · " + voice.lang + (voice.default ? " · default" : "");
    select.append(option);
  });
  if (previous && [...select.options].some((option) => option.value === previous)) {
    select.value = previous;
  } else {
    const preferred = voices.find((voice) => /^en-GB/i.test(voice.lang) && /male|daniel|george|david|arthur|james|ryan|oliver/i.test(voice.name)) || voices.find((voice) => /^en-GB/i.test(voice.lang)) || voices.find((voice) => /^en/i.test(voice.lang));
    select.value = preferred?.voiceURI || "";
  }
}
function loadVoiceSettings() {
  if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
    setStatus("voiceStatus", "Built-in speech is not supported by this browser. Try an up-to-date Chrome or Edge browser.", true);
    $("previewVoice").disabled = true;
    return;
  }
  const saved = readVoicePreferences();
  $("voiceRate").value = String(saved.rate || 1);
  $("voicePitch").value = String(saved.pitch || 1);
  $("autoSpeak").checked = Boolean(saved.autoSpeak);
  refreshBuiltInVoices();
  window.speechSynthesis.onvoiceschanged = refreshBuiltInVoices;
  setStatus("voiceStatus", "Ready · voices are supplied by your device. No API key or external voice server is needed.");
}
$("voiceForm").addEventListener("submit", (event) => {
  event.preventDefault();
  saveVoicePreferences();
  setStatus("voiceStatus", "Voice preferences saved on this device.");
});
$("voiceSelect").addEventListener("change", saveVoicePreferences);
$("voiceRate").addEventListener("change", saveVoicePreferences);
$("voicePitch").addEventListener("change", saveVoicePreferences);
$("autoSpeak").addEventListener("change", saveVoicePreferences);
async function speakText(text) {
  if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
    throw new Error("Built-in speech is not supported by this browser.");
  }
  const preferences = saveVoicePreferences();
  const utterance = new SpeechSynthesisUtterance(String(text || "").slice(0, 6000));
  const voices = window.speechSynthesis.getVoices();
  const voice = voices.find((item) => item.voiceURI === preferences.voiceURI);
  if (voice) utterance.voice = voice;
  utterance.rate = Math.min(1.5, Math.max(0.7, preferences.rate));
  utterance.pitch = Math.min(1.5, Math.max(0.7, preferences.pitch));
  utterance.lang = voice?.lang || "en-GB";
  window.speechSynthesis.cancel();
  await new Promise((resolve, reject) => {
    utterance.onend = resolve;
    utterance.onerror = (event) => reject(new Error(event.error === "not-allowed"
      ? "Your browser blocked speech. Press Preview voice once to enable it."
      : "The selected device voice could not speak this message."));
    window.speechSynthesis.speak(utterance);
  });
}
$("previewVoice").addEventListener("click", async () => {
  const button = $("previewVoice");
  button.disabled = true;
  try {
    await speakText("Good evening. All systems are online. I am ready when you are.");
    setStatus("voiceStatus", "Voice preview completed.");
  } catch (error) { setStatus("voiceStatus", error.message, true); }
  finally { button.disabled = false; }
});

async function loadMemory() {
  try {
    const result = await api("/api/memory");
    const list = $("memoryList");
    list.replaceChildren();
    if (!(result.data || []).length) {
      list.innerHTML = '<div class="empty-state">No memories saved yet. Add a useful preference or project detail above.</div>';
      return;
    }
    result.data.forEach((memory) => {
      const row = document.createElement("div");
      row.className = "memory-item";
      const text = document.createElement("div");
      const content = document.createElement("p");
      content.textContent = memory.content;
      const meta = document.createElement("small");
      meta.textContent = (memory.category || "general") + " · importance " + memory.importance + " · " + new Date(memory.created_at).toLocaleDateString();
      text.append(content, meta);
      const remove = document.createElement("button");
      remove.className = "button button-quiet button-small";
      remove.type = "button";
      remove.textContent = "Delete";
      remove.addEventListener("click", async () => {
        try {
          await api("/api/memory/" + encodeURIComponent(memory.id), { method: "DELETE" });
          await loadMemory();
          toast("Memory deleted.");
        } catch (error) { toast(error.message, true); }
      });
      row.append(text, remove);
      list.append(row);
    });
  } catch (error) { $("memoryList").textContent = error.message; }
}
$("memoryForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  if (button) button.disabled = true;
  try {
    await api("/api/memory", {
      method: "POST",
      body: JSON.stringify({
        content: $("memoryContent").value.trim(),
        category: $("memoryCategory").value,
        importance: Number($("memoryImportance").value)
      })
    });
    $("memoryContent").value = "";
    setStatus("memoryStatus", "Memory saved to your private Supabase account.");
    await loadMemory();
  } catch (error) { setStatus("memoryStatus", error.message, true); }
  finally { if (button) button.disabled = false; }
});
$("refreshMemory").addEventListener("click", loadMemory);

async function loadMcpServers() {
  const list = $("mcpServerList");
  try {
    const result = await api("/api/mcp/servers");
    list.replaceChildren();
    if (!(result.data || []).length) {
      list.innerHTML = '<div class="empty-state">No custom MCP servers connected yet.</div>';
      return;
    }
    for (const server of result.data) {
      const row = document.createElement("div");
      row.className = "provider-row";
      const details = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = server.name;
      const meta = document.createElement("small");
      meta.textContent = server.endpoint + (server.key_hint ? " · token ending " + server.key_hint : " · no token");
      const tools = document.createElement("small");
      tools.textContent = "Loading available tools…";
      details.append(title, meta, tools);
      const actions = document.createElement("div");
      actions.style.display = "flex";
      actions.style.gap = "8px";
      const refresh = document.createElement("button");
      refresh.className = "button button-quiet button-small";
      refresh.type = "button";
      refresh.textContent = "Refresh tools";
      refresh.addEventListener("click", async () => {
        try {
          const found = await api("/api/mcp/servers/" + encodeURIComponent(server.id) + "/tools");
          tools.textContent = (found.data || []).length + " tools available";
          toast("MCP tools refreshed.");
        } catch (error) { tools.textContent = error.message; toast(error.message, true); }
      });
      const remove = document.createElement("button");
      remove.className = "button button-quiet button-small";
      remove.type = "button";
      remove.textContent = "Remove";
      remove.addEventListener("click", async () => {
        if (!confirm("Remove " + server.name + " from Megan?")) return;
        try {
          await api("/api/mcp/servers/" + encodeURIComponent(server.id), { method: "DELETE" });
          await loadMcpServers();
          toast("MCP server removed.");
        } catch (error) { toast(error.message, true); }
      });
      actions.append(refresh, remove);
      row.append(details, actions);
      list.append(row);
      try {
        const found = await api("/api/mcp/servers/" + encodeURIComponent(server.id) + "/tools");
        tools.textContent = (found.data || []).length + " tools available";
      } catch (error) { tools.textContent = "Connection issue: " + error.message; }
    }
  } catch (error) { list.textContent = error.message; }
}
$("mcpServerForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("saveMcpServer");
  button.disabled = true;
  setStatus("mcpStatus", "Connecting to MCP server and discovering tools…");
  try {
    const result = await api("/api/mcp/servers", {
      method: "POST",
      body: JSON.stringify({
        name: $("mcpServerName").value.trim(),
        endpoint: $("mcpServerUrl").value.trim(),
        token: $("mcpServerToken").value.trim()
      })
    });
    $("mcpServerToken").value = "";
    setStatus("mcpStatus", "Connected. " + (result.tools || []).length + " tools discovered. Credentials are encrypted.");
    $("mcpServerForm").reset();
    await loadMcpServers();
  } catch (error) { setStatus("mcpStatus", error.message, true); }
  finally { button.disabled = false; }
});
$("refreshMcpServers").addEventListener("click", loadMcpServers);

async function loadComposio() {
  try {
    const status = await fetch("/api/composio/status", { cache: "no-store" }).then((response) => response.json());
    const ready = status.configured && status.verifier_configured;
    $("composioBadge").textContent = ready ? "READY" : "SETUP REQUIRED";
    $("composioBadge").className = "status-badge" + (ready ? " ready" : "");
    $("connectApp").disabled = !ready;
    $("composioCallbackUrl").textContent = status.callback_url;
    if (!status.configured) {
      $("composioStatus").textContent = "Composio API key is not configured. Add COMPOSIO_API_KEY as a Cloudflare Worker secret.";
    } else if (!status.verifier_configured) {
      $("composioStatus").textContent = "Set the callback verifier URL in your Composio project, then set COMPOSIO_VERIFIER_CONFIGURED=true on the Worker.";
    } else {
      $("composioStatus").textContent = "Composio is ready. App connections will be tied to your signed-in Megan account.";
      await loadConnectedApps();
    }
  } catch (error) {
    $("composioStatus").textContent = error.message;
    $("connectApp").disabled = true;
  }
}
async function loadConnectedApps() {
  const list = $("connectedApps");
  list.textContent = "Loading connected apps…";
  try {
    const result = await api("/api/composio/accounts");
    list.replaceChildren();
    if (!(result.data || []).length) {
      list.innerHTML = '<div class="empty-state">No apps connected yet.</div>';
      return;
    }
    result.data.forEach((account) => {
      const row = document.createElement("div");
      row.className = "provider-row";
      const info = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = (account.alias || account.toolkit) + " · " + account.toolkit;
      const meta = document.createElement("small");
      meta.textContent = account.status + (account.created_at ? " · " + new Date(account.created_at).toLocaleDateString() : "");
      info.append(name, meta);
      row.append(info);
      list.append(row);
    });
  } catch (error) { list.textContent = error.message; }
}
$("composioForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("connectApp");
  button.disabled = true;
  setStatus("composioMessage", "Creating a verified Composio authorization link…");
  try {
    const result = await api("/api/composio/connect", {
      method: "POST",
      body: JSON.stringify({ toolkit_slug: $("toolkitSlug").value.trim().toLowerCase(), alias: $("composioAlias").value.trim() })
    });
    location.assign(result.redirect_url);
  } catch (error) {
    setStatus("composioMessage", error.message, true);
    button.disabled = false;
  }
});
$("refreshApps").addEventListener("click", loadConnectedApps);
$("copyCallback").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("composioCallbackUrl").textContent);
    toast("Callback URL copied.");
  } catch { toast("Clipboard access is unavailable.", true); }
});
init();
