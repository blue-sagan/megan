import { buildMemoryContext, normalizeMemory, shouldAutoRemember } from "./memory-utils.js";

const COMPANION = "http://127.0.0.1:8766";
const API = "/api";
const AUTH_REDIRECT = "https://megan.melyqratech.site/app/";
const SESSION_KEY = "megan_supabase_session";
let token = "";
let connected = false;
let approvalPending = false;
let session = null;
let activeThreadId = null;
let conversation = [];
let voiceOutputEnabled = "speechSynthesis" in window;
const $ = (id) => document.getElementById(id);

function renderAuthShell() {
  const shell = document.createElement("section");
  shell.id = "authScreen";
  shell.className = "auth-screen";
  shell.innerHTML = `
    <div class="auth-card">
      <div class="auth-brand"><span class="auth-orb">M</span><div><b>MEGAN</b><small>BY MELYQRA TECH</small></div></div>
      <p class="auth-kicker">YOUR PRIVATE AI WORKSPACE</p>
      <h1>Welcome back.</h1>
      <p class="auth-description">Sign in to unlock your assistant and private, persistent memory.</p>
      <form id="authForm">
        <label for="authEmail">Email address</label>
        <input id="authEmail" type="email" autocomplete="email" required value="munyi@melyqratech.site" placeholder="you@example.com">
        <button id="authSubmit" type="submit">Send secure sign-in link</button>
      </form>
      <p id="authStatus" class="auth-status" aria-live="polite">A secure sign-in link will be sent to your inbox.</p>
      <small class="auth-privacy">Your memories are private to your signed-in account.</small>
    </div>`;
  document.body.prepend(shell);
  document.body.classList.add("auth-required");
  $("authForm").addEventListener("submit", sendMagicLink);
}

function readSession() {
  try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null"); }
  catch { return null; }
}
function storeSession(value) {
  session = value;
  if (value) sessionStorage.setItem(SESSION_KEY, JSON.stringify(value));
  else sessionStorage.removeItem(SESSION_KEY);
}
function saveAuthTokens(data) {
  storeSession({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: data.expires_at || (Math.floor(Date.now() / 1000) + (data.expires_in || 3600)),
    user: data.user || session?.user || null
  });
}
async function sendMagicLink(event) {
  event.preventDefault();
  const email = $("authEmail").value.trim();
  const button = $("authSubmit");
  const status = $("authStatus");
  button.disabled = true;
  status.textContent = "Sending your secure sign-in link…";
  try {
    const response = await fetch(API + "/auth/otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, create_user: true, options: { emailRedirectTo: AUTH_REDIRECT } })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.msg || data.message || data.error_description || "Sign-in link could not be sent.");
    status.textContent = "Check your inbox for the secure Megan sign-in link. You can close this tab and return using that link.";
  } catch (error) {
    status.textContent = error.message + " Check that this redirect URL is allowed in Supabase Auth settings.";
  } finally { button.disabled = false; }
}
async function refreshSession() {
  if (!session?.refresh_token) return false;
  const response = await fetch(API + "/auth/token?grant_type=refresh_token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: session.refresh_token })
  });
  const data = await response.json();
  if (!response.ok || !data.access_token) { storeSession(null); return false; }
  saveAuthTokens(data);
  return true;
}
async function ensureValidSession() {
  session = readSession();
  if (!session?.access_token) return false;
  if (!session.expires_at || session.expires_at < Math.floor(Date.now() / 1000) + 60) {
    if (!(await refreshSession())) return false;
  }
  return true;
}
async function authFetch(path, options = {}) {
  if (!(await ensureValidSession())) throw new Error("Your session expired. Sign in again.");
  const headers = new Headers(options.headers || {});
  
  headers.set("Authorization", "Bearer " + session.access_token);
  if (options.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(API + "/rest/v1/" + path, { ...options, headers });
  const raw = await response.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!response.ok) throw new Error(data?.message || data?.hint || data?.details || "Memory service returned HTTP " + response.status);
  return data;
}
function consumeAuthRedirect() {
  if (!location.hash || !location.hash.includes("access_token=")) return false;
  const params = new URLSearchParams(location.hash.slice(1));
  const access_token = params.get("access_token");
  const refresh_token = params.get("refresh_token");
  if (!access_token || !refresh_token) return false;
  saveAuthTokens({
    access_token, refresh_token,
    expires_in: Number(params.get("expires_in") || 3600),
    user: null
  });
  history.replaceState(null, document.title, location.pathname + location.search);
  return true;
}
async function identifySessionUser() {
  const response = await fetch(API + "/auth/user", {
    headers: { Authorization: "Bearer " + session.access_token }
  });
  const data = await response.json();
  if (!response.ok) throw new Error("Could not validate your Megan session.");
  session.user = data;
  storeSession(session);
}
function showWorkspace() {
  document.body.classList.remove("auth-required");
  $("authScreen")?.remove();
  const account = document.createElement("div");
  account.className = "account-chip";
  account.innerHTML = `<span id="accountEmail"></span><button id="signOut" type="button">Sign out</button>`;
  document.querySelector("header")?.append(account);
  $("accountEmail").textContent = session?.user?.email || "Signed in";
  $("signOut").addEventListener("click", signOut);
  setupMemoryUI();
  setupProviderUI();
  setupComposioUI();
}
async function signOut() {
  try {
    if (session?.access_token) await fetch(API + "/auth/logout", {
      method: "POST", headers: { Authorization: "Bearer " + session.access_token }
    });
  } catch {}
  storeSession(null);
  location.reload();
}
function addMessage(role, content) {
  const row = document.createElement("div");
  row.className = "message " + role;
  const icon = document.createElement("span");
  icon.className = "msg-icon";
  icon.textContent = "M";
  const body = document.createElement("div");
  const name = document.createElement("b");
  name.textContent = role === "assistant" ? "Megan" : "You";
  const p = document.createElement("p");
  p.textContent = content;
  body.append(name, p); row.append(icon, body);
  $("messages").append(row); $("messages").scrollTop = $("messages").scrollHeight;
  if (role === "assistant") speakReply(content);
}
function speakReply(content) {
  if (!voiceOutputEnabled || !("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(content);
  utterance.rate = 1; utterance.pitch = 0.96;
  window.speechSynthesis.speak(utterance);
}
function setStatus(online, label) {
  connected = online;
  $("connection").textContent = "● " + label;
  $("sideDot").style.background = online ? "#54d6a2" : "#e6a84f";
  $("sideStatus").textContent = online ? "Companion connected" : "Companion offline";
  $("deviceTag").textContent = online ? "DEVICE CONNECTED" : "NOT CONNECTED";
  $("deviceTag").classList.toggle("online", online);
  $("prompt").disabled = !online || approvalPending;
  $("send").disabled = !online || approvalPending;
  $("voice").disabled = !online || !(window.SpeechRecognition || window.webkitSpeechRecognition);
}
async function connect() {
  const value = $("token").value.trim();
  if (!value) { $("hint").textContent = "Enter the token shown by your local companion."; return; }
  $("connect").disabled = true; $("hint").textContent = "Checking local companion…";
  try {
    const response = await fetch(COMPANION + "/health", { headers: { Authorization: "Bearer " + value } });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const data = await response.json();
    if (!data.ok) throw new Error("Companion is not ready");
    const modelResponse = await fetch(COMPANION + "/v1/models", { headers: { Authorization: "Bearer " + value } });
    if (!modelResponse.ok) throw new Error("OpenJarvis model discovery failed (" + modelResponse.status + ")");
    const modelData = await modelResponse.json();
    const availableModels = Array.isArray(modelData.data) ? modelData.data : [];
    if (!availableModels.length) throw new Error("No models are available. Configure a model in OpenJarvis first.");
    const selector = $("model"); selector.replaceChildren();
    availableModels.forEach((model) => {
      if (!model.id) return;
      const option = document.createElement("option"); option.value = model.id; option.textContent = model.id === "auto" ? "Megan · Auto-select" : model.id; selector.append(option);
    });
    if (!selector.options.length) throw new Error("OpenJarvis returned no usable model IDs.");
    token = value; $("token").value = ""; setStatus(true, "Device connected");
    $("hint").textContent = "Connected to OpenJarvis. Your local token remains in this tab's memory.";
  } catch (error) {
    token = ""; setStatus(false, "Device unavailable");
    $("hint").textContent = "Could not connect. Start the companion and verify the token. " + error.message;
  } finally { $("connect").disabled = false; }
}
async function ensureThread(firstMessage = "Megan conversation") {
  if (activeThreadId) return activeThreadId;
  const rows = await authFetch("conversation_threads?select=id&order=updated_at.desc&limit=1");
  if (rows?.length) { activeThreadId = rows[0].id; return activeThreadId; }
  const created = await authFetch("conversation_threads?select=id", {
    method: "POST", headers: { Prefer: "return=representation" },
    body: JSON.stringify({ title: firstMessage.slice(0, 80) || "Megan conversation" })
  });
  activeThreadId = created?.[0]?.id || null;
  return activeThreadId;
}
async function persistMessage(role, content) {
  const threadId = await ensureThread(role === "user" ? content : "Megan conversation");
  await authFetch("conversation_messages", {
    method: "POST",
    body: JSON.stringify({ thread_id: threadId, role, content: String(content).slice(0, 20000) })
  });
  if (threadId) await authFetch("conversation_threads?id=eq." + encodeURIComponent(threadId), {
    method: "PATCH", body: JSON.stringify({ updated_at: new Date().toISOString() })
  });
}
async function loadConversation() {
  const threads = await authFetch("conversation_threads?select=id&order=updated_at.desc&limit=1");
  if (!threads?.length) return;
  activeThreadId = threads[0].id;
  const rows = await authFetch("conversation_messages?select=role,content&thread_id=eq." + encodeURIComponent(activeThreadId) + "&order=created_at.asc&limit=40");
  conversation = (rows || []).filter((item) => item.role === "user" || item.role === "assistant").map((item) => ({ role: item.role, content: item.content }));
  $("messages").replaceChildren();
  conversation.forEach((item) => {
    const row = document.createElement("div"); row.className = "message " + (item.role === "assistant" ? "assistant" : "user");
    const icon = document.createElement("span"); icon.className = "msg-icon"; icon.textContent = "M";
    const body = document.createElement("div"); const name = document.createElement("b"); name.textContent = item.role === "assistant" ? "Megan" : "You";
    const p = document.createElement("p"); p.textContent = item.content; body.append(name,p); row.append(icon,body); $("messages").append(row);
  });
  $("messages").scrollTop = $("messages").scrollHeight;
}
async function sendMessage(content) {
  if (!connected || approvalPending || !token || !content.trim()) return;
  const clean = content.trim();
  conversation.push({ role: "user", content: clean });
  addMessage("user", clean);
  $("prompt").value = "";
  try {
    await persistMessage("user", clean);
    if (shouldAutoRemember(clean)) {
      const memoryText = normalizeMemory(clean.replace(/^\s*(please\s+)?remember\s+(that\s+)?/i, ""));
      await authFetch("memory_items", { method: "POST", body: JSON.stringify({ content: memoryText, memory_type: "fact", importance: 4, source: "explicit-chat" }) });
    }
  } catch (error) { $("hint").textContent = "Conversation could not be saved: " + error.message; }
  await requestChat(clean);
}
async function requestChat(query) {
  $("send").disabled = true;
  try {
    let memoryContext = "";
    try {
      const found = await authFetch("rpc/search_user_memories", {
        method: "POST", body: JSON.stringify({ search_query: query, result_limit: 6 })
      });
      memoryContext = buildMemoryContext(found);
    } catch (error) { $("hint").textContent = "Memory lookup unavailable: " + error.message; }
    const messages = memoryContext ? [{ role: "system", content: memoryContext }, ...conversation] : conversation;
    const response = await fetch(COMPANION + "/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ model: $("model").value, messages, stream: false })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "Chat failed (" + response.status + ")");
    await handleAssistantResult(data);
  } catch (error) {
    addMessage("assistant", "I couldn't complete that request: " + error.message);
  } finally {
    $("send").disabled = !connected || approvalPending;
    $("prompt").disabled = !connected || approvalPending;
  }
}
async function handleAssistantResult(data) {
  if (data.requires_approval) { addApprovalCard(data); return; }
  const response = data.response || data;
  const message = response.choices?.[0]?.message;
  const answer = message?.content || "The local runtime returned an empty response.";
  const cleanAnswer = typeof answer === "string" ? answer : JSON.stringify(answer);
  conversation.push({ role: "assistant", content: cleanAnswer });
  addMessage("assistant", cleanAnswer);
  try { await persistMessage("assistant", cleanAnswer); }
  catch (error) { $("hint").textContent = "Assistant reply could not be saved: " + error.message; }
}
function addApprovalCard(pending) {
  approvalPending = true; $("prompt").disabled = true; $("send").disabled = true;
  const row = document.createElement("div"); row.className = "message approval-message";
  const icon = document.createElement("span"); icon.className = "msg-icon"; icon.textContent = "!";
  const body = document.createElement("div"); body.className = "approval-card";
  const heading = document.createElement("b"); heading.textContent = "Approval required";
  const explanation = document.createElement("p"); explanation.textContent = pending.notice || "Megan wants permission to perform these actions. Nothing has run yet.";
  body.append(heading, explanation);
  (pending.actions || []).forEach((action) => {
    const item = document.createElement("div"); item.className = "approval-item";
    const name = document.createElement("strong"); name.textContent = action.name;
    const args = document.createElement("pre"); args.textContent = JSON.stringify(action.arguments, null, 2);
    item.append(name,args); body.append(item);
  });
  const controls = document.createElement("div"); controls.className = "approval-actions";
  const approve = document.createElement("button"); approve.type = "button"; approve.className = "approval-button approve"; approve.textContent = "Approve";
  const deny = document.createElement("button"); deny.type = "button"; deny.className = "approval-button deny"; deny.textContent = "Deny";
  approve.addEventListener("click", () => resolveApproval(pending.approval_id, "approve", row, approve, deny));
  deny.addEventListener("click", () => resolveApproval(pending.approval_id, "deny", row, approve, deny));
  controls.append(approve,deny); body.append(controls); row.append(icon,body); $("messages").append(row); $("messages").scrollTop = $("messages").scrollHeight;
}
async function resolveApproval(approvalId, decision, card, approveButton, denyButton) {
  approveButton.disabled = true; denyButton.disabled = true;
  try {
    const response = await fetch(COMPANION + "/v1/approvals/" + encodeURIComponent(approvalId), {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ decision })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "Approval could not be resolved.");
    card.remove(); approvalPending = false; await handleAssistantResult(data);
  } catch (error) {
    const note = document.createElement("p"); note.textContent = "Approval response: " + error.message + ". Review before retrying.";
    card.querySelector(".approval-card").append(note); approveButton.disabled = false; denyButton.disabled = false;
  } finally { $("prompt").disabled = !connected || approvalPending; $("send").disabled = !connected || approvalPending; }
}
function setupMemoryUI() {
  const nav = [...document.querySelectorAll(".nav")].find((item) => item.textContent.trim().startsWith("⌁") || item.textContent.trim().startsWith("Memory"));
  if (nav) {
    nav.classList.remove("muted"); nav.querySelector("small")?.remove(); nav.id = "memoryNav"; nav.setAttribute("role","button"); nav.setAttribute("aria-label","Open long-term memory"); nav.tabIndex = 0;
    nav.addEventListener("click", openMemoryView);
    nav.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") openMemoryView(); });
  }
  const panel = document.createElement("section");
  panel.id = "memoryPanel"; panel.className = "panel memory-panel"; panel.hidden = true;
  panel.innerHTML = `
    <div class="panel-title"><div><small>LONG-TERM MEMORY</small><h3>What Megan remembers</h3></div><span class="tag online">PRIVATE</span></div>
    <p>Save useful facts, preferences and project context. Megan retrieves relevant memories during future conversations.</p>
    <form id="memoryForm" class="memory-form">
      <textarea id="memoryText" rows="2" maxlength="4000" placeholder="Add a memory for Megan…" required></textarea>
      <div class="memory-controls"><select id="memoryType" aria-label="Memory type"><option value="fact">Fact</option><option value="preference">Preference</option><option value="instruction">Instruction</option><option value="project">Project</option><option value="personal">Personal</option></select><button id="memorySave" type="submit">Save memory</button></div>
    </form>
    <div class="memory-search"><input id="memorySearch" type="search" placeholder="Search your memories…"><button id="memorySearchButton" type="button">Search</button></div>
    <div id="memoryList" class="memory-list" aria-live="polite"></div>`;
  document.querySelector("main").insertBefore(panel, document.querySelector("footer"));
  $("memoryForm").addEventListener("submit", saveMemory);
  $("memorySearchButton").addEventListener("click", () => loadMemories($("memorySearch").value));
  $("memorySearch").addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); loadMemories($("memorySearch").value); } });
}
async function openMemoryView() {
  const panel = $("memoryPanel");
  panel.hidden = !panel.hidden;
  $("memoryNav")?.classList.toggle("active", !panel.hidden);
  document.querySelector(".nav.active:not(#memoryNav)")?.classList.toggle("active", panel.hidden);
  if (!panel.hidden) { panel.scrollIntoView({ behavior: "smooth", block: "start" }); await loadMemories(""); }
}
async function saveMemory(event) {
  event.preventDefault();
  const button = $("memorySave"); button.disabled = true;
  try {
    const content = normalizeMemory($("memoryText").value);
    await authFetch("memory_items", { method: "POST", body: JSON.stringify({ content, memory_type: $("memoryType").value, importance: 3, source: "manual" }) });
    $("memoryText").value = "";
    await loadMemories($("memorySearch").value);
  } catch (error) { $("memoryList").textContent = error.message; }
  finally { button.disabled = false; }
}
async function loadMemories(query = "") {
  const list = $("memoryList"); list.textContent = "Loading memories…";
  try {
    let rows;
    if (query.trim()) {
      rows = await authFetch("rpc/search_user_memories", { method: "POST", body: JSON.stringify({ search_query: query.trim(), result_limit: 20 }) });
    } else {
      rows = await authFetch("memory_items?select=id,content,memory_type,importance,created_at&order=created_at.desc&limit=50");
    }
    list.replaceChildren();
    if (!rows?.length) { list.textContent = "No memories found. Add one above or tell Megan: “Remember that…”"; return; }
    rows.forEach((memory) => {
      const item = document.createElement("article"); item.className = "memory-item";
      const content = document.createElement("p"); content.textContent = memory.content;
      const meta = document.createElement("small"); meta.textContent = memory.memory_type + " · " + new Date(memory.created_at).toLocaleDateString();
      const remove = document.createElement("button"); remove.type = "button"; remove.textContent = "Delete"; remove.setAttribute("aria-label","Delete memory");
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        try { await authFetch("memory_items?id=eq." + encodeURIComponent(memory.id), { method: "DELETE" }); await loadMemories(query); }
        catch (error) { meta.textContent = error.message; remove.disabled = false; }
      });
      item.append(content,meta,remove); list.append(item);
    });
  } catch (error) { list.textContent = error.message; }
}
async function providerFetch(path, options = {}) {
  if (!token) throw new Error("Connect your Windows companion first.");
  const headers = new Headers(options.headers || {});
  headers.set("Authorization", "Bearer " + token);
  if (options.body) headers.set("Content-Type", "application/json");
  const response = await fetch(COMPANION + path, { ...options, headers });
  const data = await response.json();
  if (!response.ok) throw new Error(data.detail || "Provider request failed (" + response.status + ")");
  return data;
}
async function refreshModelChoices() {
  const data = await providerFetch("/v1/models");
  const selector = $("model");
  const selected = selector.value;
  selector.replaceChildren();
  (data.data || []).forEach((model) => {
    if (!model.id) return;
    const option = document.createElement("option");
    option.value = model.id;
    option.textContent = model.id === "auto" ? "Megan · Auto-select" : model.id;
    selector.append(option);
  });
  if ([...selector.options].some((option) => option.value === selected)) selector.value = selected;
  else selector.value = "auto";
}
async function loadProviderCards() {
  const list = $("providerList");
  if (!list) return;
  try {
    const data = await providerFetch("/providers");
    list.replaceChildren();
    if (!(data.data || []).length) {
      list.textContent = "No AI providers connected yet. Add an OpenAI-compatible provider below.";
      return;
    }
    data.data.forEach((provider) => {
      const row = document.createElement("div");
      row.className = "provider-row";
      const info = document.createElement("div");
      const name = document.createElement("b");
      name.textContent = provider.name;
      const profiles = document.createElement("small");
      profiles.textContent = Object.entries(provider.models || {}).map(([key, value]) => key + ": " + value).join(" · ");
      info.append(name, profiles);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        try {
          await providerFetch("/providers/" + encodeURIComponent(provider.id), { method: "DELETE" });
          await loadProviderCards();
          await refreshModelChoices();
        } catch (error) {
          profiles.textContent = error.message;
          remove.disabled = false;
        }
      });
      row.append(info, remove);
      list.append(row);
    });
  } catch (error) {
    list.textContent = error.message;
  }
}
function setupProviderUI() {
  if ($("providerSettings")) return;
  const tools = document.querySelector(".chat-tools");
  if (tools) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "voice-output";
    button.textContent = "MODEL SETTINGS";
    button.addEventListener("click", () => {
      const panel = $("providerSettings");
      panel.hidden = !panel.hidden;
      if (!panel.hidden) {
        panel.scrollIntoView({ behavior: "smooth", block: "start" });
        loadProviderCards();
      }
    });
    tools.prepend(button);
  }
  const panel = document.createElement("section");
  panel.id = "providerSettings";
  panel.className = "panel provider-settings";
  panel.hidden = true;
  panel.innerHTML = `
    <div class="panel-title"><div><small>YOUR AI PROVIDERS</small><h3>Connect API-key models</h3></div><span class="tag online">LOCAL KEY STORAGE</span></div>
    <p>Connect an OpenAI-compatible API provider. API keys are stored by your Windows Credential Manager through the local companion, never in Megan's cloud or browser storage. Set one model for each task type; Megan automatically chooses the matching profile.</p>
    <div id="providerList" class="provider-list" aria-live="polite"></div>
    <form id="providerForm" class="provider-form">
      <label>Provider ID<input id="providerId" required pattern="[a-z0-9][a-z0-9_-]{1,39}" placeholder="openai"></label>
      <label>Display name<input id="providerName" required maxlength="80" placeholder="OpenAI"></label>
      <label>API base URL<input id="providerUrl" type="url" required placeholder="https://api.openai.com/v1"></label>
      <label>API key<input id="providerKey" type="password" required autocomplete="off" placeholder="Paste API key"></label>
      <div class="profile-grid">
        <label>Fast / everyday model<input id="modelFast" placeholder="gpt-4.1-mini"></label>
        <label>Reasoning / research model<input id="modelReasoning" placeholder="o3"></label>
        <label>Coding model<input id="modelCoding" placeholder="gpt-4.1"></label>
        <label>Vision model<input id="modelVision" placeholder="gpt-4.1"></label>
      </div>
      <button id="providerSave" type="submit">Save provider securely</button>
      <small id="providerStatus" class="hint">Keys are kept on this Windows device. Use a unique provider ID for each provider.</small>
    </form>
  `;
  document.querySelector("main").insertBefore(panel, document.querySelector(".chat"));
  $("providerForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = $("providerSave");
    button.disabled = true;
    $("providerStatus").textContent = "Saving provider and securing its API key…";
    const models = {
      fast: $("modelFast").value,
      reasoning: $("modelReasoning").value,
      coding: $("modelCoding").value,
      vision: $("modelVision").value
    };
    Object.keys(models).forEach((key) => { if (!models[key].trim()) delete models[key]; });
    try {
      await providerFetch("/providers", {
        method: "POST",
        body: JSON.stringify({
          id: $("providerId").value.trim().toLowerCase(),
          name: $("providerName").value.trim(),
          base_url: $("providerUrl").value.trim(),
          api_key: $("providerKey").value,
          models
        })
      });
      $("providerKey").value = "";
      $("providerStatus").textContent = "Provider saved securely. Megan can now select its models automatically.";
      await loadProviderCards();
      await refreshModelChoices();
    } catch (error) {
      $("providerStatus").textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
}
async function loadComposioAccounts() {
  const list = $("composioAccounts");
  if (!list) return;
  list.textContent = "Loading connected apps…";
  try {
    const result = await providerFetch("/composio/accounts", {
      method: "POST",
      body: JSON.stringify({ supabase_access_token: session?.access_token || "" })
    });
    list.replaceChildren();
    if (!(result.data || []).length) {
      list.textContent = "No apps connected yet.";
      return;
    }
    result.data.forEach((account) => {
      const row = document.createElement("div");
      row.className = "provider-row";
      const info = document.createElement("div");
      const name = document.createElement("b");
      name.textContent = (account.alias || account.toolkit || "Connected app") + " · " + (account.toolkit || "app");
      const status = document.createElement("small");
      status.textContent = (account.status || "UNKNOWN") + (account.status_reason ? " · " + account.status_reason : "");
      info.append(name, status);
      row.append(info);
      list.append(row);
    });
  } catch (error) {
    list.textContent = error.message;
  }
}
function setupComposioUI() {
  if ($("composioPanel")) return;
  const nav = [...document.querySelectorAll(".nav")].find((item) => item.textContent.toLowerCase().includes("integrations"));
  if (nav) {
    nav.classList.remove("muted");
    nav.removeAttribute("aria-disabled");
    nav.querySelector("small")?.remove();
    nav.id = "integrationsNav";
    nav.setAttribute("role", "button");
    nav.tabIndex = 0;
    const open = () => {
      const panel = $("composioPanel");
      panel.hidden = !panel.hidden;
      if (!panel.hidden) {
        panel.scrollIntoView({ behavior: "smooth", block: "start" });
        loadComposioAccounts();
      }
    };
    nav.addEventListener("click", open);
    nav.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") open();
    });
  }
  const panel = document.createElement("section");
  panel.id = "composioPanel";
  panel.className = "panel provider-settings";
  panel.hidden = true;
  panel.innerHTML = `
    <div class="panel-title"><div><small>APP CONNECTIONS</small><h3>Connect your apps with Composio</h3></div><span class="tag online">COMPOSIO</span></div>
    <p>Composio handles app authorization and stores app tokens. Megan verifies your signed-in account before creating a private connection; app credentials never enter Megan's AI model or database. Do not connect sensitive production accounts until Composio callback identity verification is configured for this project.</p>
    <form id="composioKeyForm" class="provider-form">
      <label id="composioKeyLabel">Composio project API key<input id="composioKey" type="password" autocomplete="off" placeholder="Paste Composio project API key"></label>
      <button id="composioKeySave" type="submit">Save Composio key securely</button>
      <small id="composioKeyStatus" class="hint">Stored in the local operating-system credential vault.</small>
    </form>
    <form id="composioConnectForm" class="provider-form">
      <label>App / toolkit slug<input id="composioToolkit" required pattern="[a-z0-9][a-z0-9_-]{1,63}" placeholder="gmail, github, slack, notion"></label>
      <label>Connection label<input id="composioAlias" maxlength="120" placeholder="Work Gmail (optional)"></label>
      <button id="composioConnect" type="submit">Connect app securely</button>
      <small id="composioConnectStatus" class="hint">Megan will open Composio's hosted authorization page.</small>
    </form>
    <div class="panel-title"><div><small>YOUR CONNECTIONS</small><h3>Connected apps</h3></div><button id="composioRefresh" type="button">Refresh</button></div>
    <div id="composioAccounts" class="provider-list" aria-live="polite">No apps loaded.</div>
  `;
  document.querySelector("main").insertBefore(panel, document.querySelector(".chat"));
  $("composioKeyForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = $("composioKeySave");
    button.disabled = true;
    $("composioKeyStatus").textContent = "Saving key in the operating-system vault…";
    try {
      await providerFetch("/composio/key", { method: "POST", body: JSON.stringify({ api_key: $("composioKey").value }) });
      $("composioKey").value = "";
      $("composioKeyStatus").textContent = "Composio project key saved securely.";
    } catch (error) {
      $("composioKeyStatus").textContent = error.message;
    } finally { button.disabled = false; }
  });
  $("composioConnectForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = $("composioConnect");
    button.disabled = true;
    $("composioConnectStatus").textContent = "Preparing your private Composio authorization link…";
    try {
      const result = await providerFetch("/composio/connect", {
        method: "POST",
        body: JSON.stringify({
          toolkit_slug: $("composioToolkit").value.trim().toLowerCase(),
          alias: $("composioAlias").value.trim(),
          supabase_access_token: session?.access_token || ""
        })
      });
      $("composioConnectStatus").textContent = "Opening Composio. Complete the app authorization to return to Megan.";
      location.assign(result.redirect_url);
    } catch (error) {
      $("composioConnectStatus").textContent = error.message;
      button.disabled = false;
    }
  });
  $("composioRefresh").addEventListener("click", loadComposioAccounts);
}
async function initialize() {
  renderAuthShell();
  const redirected = consumeAuthRedirect();
  if (!redirected && !(await ensureValidSession())) return;
  try {
    await identifySessionUser();
    showWorkspace();
    await loadConversation();
    $("authStatus")?.remove();
  } catch {
    storeSession(null);
    $("authStatus").textContent = "Your sign-in link may have expired. Request a new one.";
  }
}
$("voiceOutput").disabled = !("speechSynthesis" in window);
$("voiceOutput").addEventListener("click", () => {
  voiceOutputEnabled = !voiceOutputEnabled;
  $("voiceOutput").textContent = voiceOutputEnabled ? "VOICE ON" : "VOICE OFF";
  $("voiceOutput").setAttribute("aria-pressed", String(voiceOutputEnabled));
  if (!voiceOutputEnabled && "speechSynthesis" in window) window.speechSynthesis.cancel();
});
$("connect").addEventListener("click", connect);
$("chat").addEventListener("submit", (event) => { event.preventDefault(); sendMessage($("prompt").value); });
$("prompt").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); $("chat").requestSubmit(); }
});
$("voice").addEventListener("click", () => {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) return;
  const recognition = new Recognition(); recognition.lang = navigator.language || "en-US"; recognition.interimResults = false;
  recognition.onresult = (event) => { $("prompt").value = event.results[0][0].transcript; $("chat").requestSubmit(); };
  recognition.onerror = () => { $("hint").textContent = "Voice input unavailable; continue typing."; };
  recognition.start();
});
fetch("/api/health").catch(() => {});
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
setStatus(false, "Checking local device");
initialize();
