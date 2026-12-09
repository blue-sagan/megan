const COMPANION = "http://127.0.0.1:8766";
let token = "";
let connected = false;
let approvalPending = false;
const conversation = [];
let voiceOutputEnabled = "speechSynthesis" in window;
const $ = (id) => document.getElementById(id);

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
function addMessage(role, content) {
  const row = document.createElement("div");
  row.className = "message " + role;
  const icon = document.createElement("span");
  icon.className = "msg-icon";
  icon.textContent = role === "assistant" ? "J" : "M";
  const body = document.createElement("div");
  const name = document.createElement("b");
  name.textContent = role === "assistant" ? "Jarvis" : "You";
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
  utterance.rate = 1;
  utterance.pitch = 0.96;
  window.speechSynthesis.speak(utterance);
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
    const selector = $("model");
    selector.replaceChildren();
    availableModels.forEach((model) => {
      if (!model.id) return;
      const option = document.createElement("option");
      option.value = model.id;
      option.textContent = model.id;
      selector.append(option);
    });
    if (!selector.options.length) throw new Error("OpenJarvis returned no usable model IDs.");
    token = value; $("token").value = ""; setStatus(true, "Device connected");
    $("hint").textContent = "Connected to OpenJarvis. Choose a model above; token remains in this tab's memory.";
  } catch (error) {
    token = ""; setStatus(false, "Device unavailable");
    $("hint").textContent = "Could not connect. Start the companion and verify the token. " + error.message;
  } finally { $("connect").disabled = false; }
}
async function sendMessage(content) {
  if (!connected || approvalPending || !token || !content.trim()) return;
  conversation.push({ role: "user", content });
  addMessage("user", content);
  $("prompt").value = "";
  await requestChat();
}
async function requestChat() {
  $("send").disabled = true;
  try {
    const response = await fetch(COMPANION + "/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ model: $("model").value, messages: conversation, stream: false })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "Chat failed (" + response.status + ")");
    handleAssistantResult(data);
  } catch (error) {
    addMessage("assistant", "I couldn't complete that request: " + error.message);
  } finally {
    $("send").disabled = !connected || approvalPending;
    $("prompt").disabled = !connected || approvalPending;
  }
}
function handleAssistantResult(data) {
  if (data.requires_approval) {
    addApprovalCard(data);
    return;
  }
  const response = data.response || data;
  const message = response.choices?.[0]?.message;
  const answer = message?.content || "The local runtime returned an empty response.";
  conversation.push({ role: "assistant", content: answer });
  addMessage("assistant", typeof answer === "string" ? answer : JSON.stringify(answer));
}
function addApprovalCard(pending) {
  approvalPending = true;
  $("prompt").disabled = true;
  $("send").disabled = true;
  const row = document.createElement("div");
  row.className = "message approval-message";
  const icon = document.createElement("span");
  icon.className = "msg-icon";
  icon.textContent = "!";
  const body = document.createElement("div");
  body.className = "approval-card";
  const heading = document.createElement("b");
  heading.textContent = "Approval required";
  const explanation = document.createElement("p");
  explanation.textContent = pending.notice || "Jarvis wants permission to perform these actions. Nothing has run yet.";
  body.append(heading, explanation);
  (pending.actions || []).forEach((action) => {
    const item = document.createElement("div");
    item.className = "approval-item";
    const name = document.createElement("strong");
    name.textContent = action.name;
    const args = document.createElement("pre");
    args.textContent = JSON.stringify(action.arguments, null, 2);
    item.append(name, args);
    body.append(item);
  });
  const controls = document.createElement("div");
  controls.className = "approval-actions";
  const approve = document.createElement("button");
  approve.type = "button";
  approve.className = "approval-button approve";
  approve.textContent = "Approve";
  const deny = document.createElement("button");
  deny.type = "button";
  deny.className = "approval-button deny";
  deny.textContent = "Deny";
  approve.addEventListener("click", () => resolveApproval(pending.approval_id, "approve", row, approve, deny));
  deny.addEventListener("click", () => resolveApproval(pending.approval_id, "deny", row, approve, deny));
  controls.append(approve, deny);
  body.append(controls);
  row.append(icon, body);
  $("messages").append(row);
  $("messages").scrollTop = $("messages").scrollHeight;
}
async function resolveApproval(approvalId, decision, card, approveButton, denyButton) {
  approveButton.disabled = true;
  denyButton.disabled = true;
  try {
    const response = await fetch(COMPANION + "/v1/approvals/" + encodeURIComponent(approvalId), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ decision })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "Approval could not be resolved.");
    card.remove();
    approvalPending = false;
    handleAssistantResult(data);
  } catch (error) {
    const note = document.createElement("p");
    note.textContent = "Approval response: " + error.message + ". This request may have expired; review before retrying.";
    card.querySelector(".approval-card").append(note);
    approveButton.disabled = false;
    denyButton.disabled = false;
  } finally {
    $("prompt").disabled = !connected || approvalPending;
    $("send").disabled = !connected || approvalPending;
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
  const recognition = new Recognition(); recognition.lang = navigator.language || "en-US";
  recognition.interimResults = false;
  recognition.onresult = (event) => { $("prompt").value = event.results[0][0].transcript; $("chat").requestSubmit(); };
  recognition.onerror = () => { $("hint").textContent = "Voice input unavailable; continue typing."; };
  recognition.start();
});
fetch("/api/health").catch(() => { $("hint").textContent = "Dashboard API is unavailable."; });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
setStatus(false, "Checking local device");
