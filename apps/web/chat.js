const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
const chatMessages = document.getElementById("chat-messages");
const chatSend = document.getElementById("chat-send");
const chatStatus = document.getElementById("chat-status");

if (chatForm && chatInput && chatMessages && chatSend) {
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
          model_key: document.getElementById("assistant-model")?.value || "general",
          ...(conversationId ? { conversation_id: conversationId } : {})
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "The cloud AI request failed.");
      conversationId = data.conversation_id || conversationId;
      waiting.textContent = data.reply;
      window.dispatchEvent(new CustomEvent("megan:reply", { detail: { reply: data.reply } }));
      if (chatStatus) chatStatus.textContent = `Cloud AI · ${data.model || "Megan"}`;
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
