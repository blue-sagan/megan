const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
const chatMessages = document.getElementById("chat-messages");
const chatSend = document.getElementById("chat-send");
const chatStatus = document.getElementById("chat-status");

if (chatForm && chatInput && chatMessages && chatSend) {
  const providerStatus = document.getElementById("chat-provider-status");
  fetch("/api/ai/providers").then(response => response.ok ? response.json() : Promise.reject())
    .then(data => {
      const connected = (data.providers || []).filter(provider => provider.connected).map(provider => provider.id);
      const available = [...(data.workers_ai_connected ? ["workers AI"] : []), ...connected];
      if (providerStatus) providerStatus.textContent = available.length ? `Connected: ${available.join(", ")}.` : "No AI provider keys connected yet.";
    })
    .catch(() => { if (providerStatus) providerStatus.textContent = "Provider status unavailable."; });
  let conversationId = null;

  function addMessage(role, content) {
    const bubble = document.createElement("div");
    bubble.className = `chat-message ${role}`;
    bubble.textContent = content;
    chatMessages.appendChild(bubble);
    chatMessages.scrollTop = chatMessages.scrollHeight;
    return bubble;
  }

  chatForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const message = chatInput.value.trim();
    if (!message || chatSend.disabled) return;

    addMessage("user", message);
    chatInput.value = "";
    chatSend.disabled = true;
    if (chatStatus) chatStatus.textContent = "Megan is thinking…";
    const waiting = addMessage("assistant", "Thinking…");

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message,
          personality: document.getElementById("assistant-personality")?.value || "balanced",
          ...(conversationId ? { conversation_id: conversationId } : {})
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "The cloud AI request failed.");
      conversationId = data.conversation_id || conversationId;
      waiting.textContent = data.reply;
      window.dispatchEvent(new CustomEvent("megan:reply", { detail: { reply: data.reply } }));
      const specialist = typeof data.agent?.name === "string" ? data.agent.name : "Megan";
      const modelLabel = data.model || "Cloud AI";
      const fallbackLabel = data.fallback_used ? " · backup model" : "";
      if (chatStatus) chatStatus.textContent = `${specialist} · ${modelLabel}${fallbackLabel}`;
    } catch (error) {
      waiting.textContent = `Sorry, I couldn't respond: ${error.message}`;
      waiting.classList.add("error");
      if (chatStatus) chatStatus.textContent = "Connection issue";
    } finally {
      chatSend.disabled = false;
      chatInput.focus();
      chatMessages.scrollTop = chatMessages.scrollHeight;
    }
  });
}
