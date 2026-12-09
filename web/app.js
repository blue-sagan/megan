const COMPANION = "http://127.0.0.1:8766";
let token = "";
let connected = false;
let voiceOutputEnabled = "speechSynthesis" in window;
const $ = (id) => document.getElementById(id);

function setStatus(online, label) {
  connected = online;
  $("connection").textContent = "● " + label;
  $("sideDot").style.background = online ? "#54d6a2" : "#e6a84f";
  $("sideStatus").textContent = online ? "Companion connected" : "Companion offline";
  $("deviceTag").textContent = online ? "DEVICE CONNECTED" : "NOT CONNECTED";
  $("deviceTag").classList.toggle("online", online);
  $("prompt").disabled = !online;
  $("send").disabled = !online;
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
  if (!connected || !token || !content.trim()) return;
  addMessage("user", content); $("prompt").value = ""; $("send").disabled = true;
  try {
    const response = await fetch(COMPANION + "/v1/chat/completions", {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ model: $("model").value, messages: [{ role: "user", content }], stream: false })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "Chat failed (" + response.status + ")");
    const answer = data.choices?.[0]?.message?.content || "The local runtime returned an empty response.";
    addMessage("assistant", typeof answer === "string" ? answer : JSON.stringify(answer));
  } catch (error) { addMessage("assistant", "I couldn't complete that request: " + error.message); }
  finally { $("send").disabled = !connected; }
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
