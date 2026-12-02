const chatForm = document.getElementById("chat-form");
const chatInput = document.getElementById("chat-input");
const chatMessages = document.getElementById("chat-messages");
const chatSend = document.getElementById("chat-send");
const chatStatus = document.getElementById("chat-status");

if (chatForm && chatInput && chatMessages && chatSend) {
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

    if (chatStatus) chatStatus.textContent = "Melyqra is thinking...";

    const waiting = addMessage("assistant", "Thinking...");

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.detail || "The AI request failed.");
      }

      waiting.textContent = data.reply;
      if (chatStatus) {
        chatStatus.textContent = `Connected · ${data.model || "Local AI"}`;
      }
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
