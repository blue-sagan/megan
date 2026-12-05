const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
const chatMessages = document.getElementById("chat-messages");
const chatSend = document.getElementById("chat-send");
const chatStatus = document.getElementById("chat-status");

if (chatForm && chatInput && chatMessages && chatSend) {
  const providerStatus = document.getElementById("chat-provider-status");
  fetch("/api/ai/providers", { credentials: "same-origin", headers: { Accept: "application/json" } })
    .then(async response => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "AI provider status could not be loaded.");
      const activeProvider = data.active_provider === "workers_ai" ? "Cloudflare Workers AI" : data.active_provider;
      if (providerStatus) providerStatus.textContent = activeProvider + " · " + (data.active_model || "default model");
    })
    .catch(error => { if (providerStatus) providerStatus.textContent = error.message; });
  let conversationId = null;

  function addMessage(role, content) {
    const bubble = document.createElement("div");
    bubble.className = "chat-message " + role;
    bubble.textContent = content;
    chatMessages.appendChild(bubble);
    chatMessages.scrollTop = chatMessages.scrollHeight;
    return bubble;
  }

  chatForm.addEventListener("submit", async event => {
    event.preventDefault();
    const message = chatInput.value.trim();
    if (!message || chatSend.disabled) return;
    addMessage("user", message);
    chatInput.value = "";
    chatSend.disabled = true;
    chatSend.textContent = "Thinking…";
    if (chatStatus) chatStatus.textContent = "MEGAN IS THINKING";
    const waiting = addMessage("assistant", "Listening to your request…");
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          message,
          personality: document.getElementById("assistant-personality")?.value || "balanced",
          ...(conversationId ? { conversation_id: conversationId } : {})
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "Megan could not complete the AI request (HTTP " + response.status + ").");
      if (typeof data.reply !== "string" || !data.reply.trim()) throw new Error("Megan returned an empty response. Please try again.");
      conversationId = data.conversation_id || conversationId;
      waiting.textContent = data.reply;
      window.dispatchEvent(new CustomEvent("megan:reply", { detail: { reply: data.reply } }));
      const specialist = typeof data.agent?.name === "string" ? data.agent.name : "Megan";
      const modelLabel = data.model || "Cloud AI";
      const fallbackLabel = data.fallback_used ? " · backup model" : "";
      if (chatStatus) chatStatus.textContent = specialist.toUpperCase() + " · " + modelLabel + fallbackLabel;
    } catch (error) {
      const messageText = error instanceof TypeError
        ? "Megan could not reach the cloud service. Check your connection and try again."
        : error.message;
      waiting.textContent = "Sorry, I couldn't respond: " + messageText;
      waiting.classList.add("error");
      if (chatStatus) chatStatus.textContent = "CONNECTION ISSUE";
      window.dispatchEvent(new CustomEvent("megan:chat-error", { detail: { message: messageText } }));
    } finally {
      chatSend.disabled = false;
      chatSend.textContent = "Send";
      chatMessages.scrollTop = chatMessages.scrollHeight;
    }
  });
}