(() => {
  const $ = selector => document.querySelector(selector);
  const form = $("#ai-provider-form");
  if (!form) return;
  const providerNames = { openai: "OpenAI", anthropic: "Anthropic", gemini: "Google Gemini", groq: "Groq", openrouter: "OpenRouter" };
  const notice = $("#ai-provider-notice");
  const list = $("#ai-provider-list");
  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[char]));
  async function request(path, options = {}) {
    const response = await fetch(path, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not update AI provider settings.");
    return data;
  }
  async function refresh() {
    try {
      const data = await request("/api/ai/providers");
      $("#ai-provider-active").textContent = data.active_provider === "workers_ai" ? "Workers AI" : (providerNames[data.active_provider] || data.active_provider);
      list.innerHTML = data.providers.map(provider => `
        <div class="provider-row">
          <div><strong>${escapeHtml(provider.name)}</strong><small>${provider.connected ? "Connected to this workspace" : "Not connected"}${data.active_provider === provider.id ? " · Active model" : ""}</small></div>
          ${provider.connected ? `<button type="button" class="text-button" data-provider-disconnect="${escapeHtml(provider.id)}">Disconnect</button>` : '<span class="provider-disconnected">Not connected</span>'}
        </div>`).join("");
      notice.textContent = "Each workspace manages its own model credentials and active provider.";
    } catch (error) { notice.textContent = error.message; }
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("#ai-provider-save");
    const apiKey = $("#ai-provider-key").value.trim();
    button.disabled = true;
    notice.textContent = "Verifying credentials with the provider…";
    try {
      const result = await request("/api/ai/providers", {
        method: "POST",
        body: JSON.stringify({
          provider: $("#ai-provider-name").value,
          model: $("#ai-provider-model").value.trim(),
          api_key: apiKey
        })
      });
      $("#ai-provider-key").value = "";
      notice.textContent = result.message;
      await refresh();
    } catch (error) {
      notice.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  list.addEventListener("click", async event => {
    const button = event.target.closest("[data-provider-disconnect]");
    if (!button) return;
    button.disabled = true;
    try {
      await request("/api/ai/providers/" + encodeURIComponent(button.dataset.providerDisconnect), { method: "DELETE" });
      notice.textContent = "Provider disconnected from this workspace.";
      await refresh();
    } catch (error) {
      notice.textContent = error.message;
      button.disabled = false;
    }
  });
  refresh();
})();
