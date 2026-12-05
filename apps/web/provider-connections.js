(() => {
  const $ = selector => document.querySelector(selector);
  const form = $("#ai-provider-form");
  if (!form) return;
  const providerNames = { openai: "OpenAI", anthropic: "Anthropic", gemini: "Google Gemini", groq: "Groq", openrouter: "OpenRouter", mistral: "Mistral AI", deepseek: "DeepSeek", xai: "xAI", together: "Together AI", fireworks: "Fireworks AI", cerebras: "Cerebras", perplexity: "Perplexity", nvidia: "NVIDIA NIM", sambanova: "SambaNova", huggingface: "Hugging Face", cohere: "Cohere", nebius: "Nebius AI Studio", deepinfra: "DeepInfra", workers_ai: "Cloudflare Workers AI" };
  const notice = $("#ai-provider-notice");
  const list = $("#ai-provider-list");
  const modelInput = $("#ai-provider-model");
  const modelOptions = $("#ai-provider-model-options");
  const modelNote = $("#ai-provider-model-note");
  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[char]));
  async function request(path, options = {}) {
    const response = await fetch(path, { credentials: "same-origin", ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Could not update AI provider settings.");
    return data;
  }
  async function loadModels(provider, selected = "") {
    if (!provider) return [];
    try {
      const data = await request("/api/ai/providers/models?provider=" + encodeURIComponent(provider));
      const models = Array.isArray(data.models) ? data.models : [];
      if (modelOptions && $("#ai-provider-name").value === provider) {
        modelOptions.innerHTML = models.map(model => '<option value="' + escapeHtml(model.id) + '">' + escapeHtml(model.name) + '</option>').join("");
        if (selected) modelInput.value = selected;
        if (modelNote) modelNote.textContent = models.length + " model(s) available from " + (providerNames[provider] || provider) + ". You can also enter a model ID manually.";
      }
      return models;
    } catch (error) {
      if (modelNote && $("#ai-provider-name").value === provider) modelNote.textContent = error.message + " You can still enter a model ID manually.";
      return [];
    }
  }
  async function refresh() {
    try {
      const data = await request("/api/ai/providers");
      $("#ai-provider-active").textContent = providerNames[data.active_provider] || data.active_provider;
      const connectedProviders = (data.providers || []).filter(provider => provider.connected);
      const rows = [];
      if (data.workers_ai_connected) {
        const current = data.active_provider === "workers_ai";
        rows.push('<div class="provider-row"><div><strong>Cloudflare Workers AI</strong><small>Deployment-managed model' + (current ? " · Active model" : "") + '</small></div><div class="provider-actions"><select aria-label="Workers AI model" data-model-select="workers_ai"><option value="' + escapeHtml(data.workers_ai_model || "") + '">' + escapeHtml(data.workers_ai_model || "Deployment default") + '</option></select>' + (current ? '<span class="provider-active">Active</span>' : '<button type="button" class="text-button" data-provider-activate="workers_ai">Make active</button>') + '</div></div>');
      }
      for (const provider of connectedProviders) {
        const current = data.active_provider === provider.id;
        const models = await loadModels(provider.id);
        const selected = current ? data.active_model : provider.default_model;
        const options = models.length ? models.map(model => '<option value="' + escapeHtml(model.id) + '"' + (model.id === selected ? " selected" : "") + '>' + escapeHtml(model.name) + '</option>').join("") : '<option value="' + escapeHtml(selected || provider.default_model) + '">' + escapeHtml(selected || provider.default_model) + ' (manual model ID)</option>';
        rows.push('<div class="provider-row"><div><strong>' + escapeHtml(provider.name) + '</strong><small>Connected securely' + (current ? " · Active model" : "") + '</small></div><div class="provider-actions"><select aria-label="' + escapeHtml(provider.name) + ' model" data-model-select="' + escapeHtml(provider.id) + '">' + options + '</select>' + (current ? '<span class="provider-active">Active</span>' : '<button type="button" class="text-button" data-provider-activate="' + escapeHtml(provider.id) + '">Use model</button>') + '<button type="button" class="text-button" data-provider-disconnect="' + escapeHtml(provider.id) + '">Disconnect</button></div></div>');
      }
      list.innerHTML = rows.join("") || '<p class="provider-empty">No API-key providers connected. Workers AI remains available when enabled.</p>';
      notice.textContent = "Choose a provider and its available model. Your selection is saved to this workspace.";
      if (modelNote) modelNote.textContent = "Model options are fetched securely from the provider using your saved key.";
    } catch (error) { notice.textContent = error.message; }
  }
  $("#ai-provider-name")?.addEventListener("change", () => {
    modelInput.value = "";
    loadModels($("#ai-provider-name").value);
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("#ai-provider-save");
    const apiKey = $("#ai-provider-key").value.trim();
    button.disabled = true;
    notice.textContent = "Verifying credentials with the provider…";
    try {
      const result = await request("/api/ai/providers", { method: "POST", body: JSON.stringify({
        provider: $("#ai-provider-name").value,
        model: modelInput.value.trim(),
        api_key: apiKey
      }) });
      $("#ai-provider-key").value = "";
      notice.textContent = result.message;
      await refresh();
    } catch (error) { notice.textContent = error.message; }
    finally { button.disabled = false; }
  });
  list.addEventListener("click", async event => {
    const activate = event.target.closest("[data-provider-activate]");
    if (activate) {
      const provider = activate.dataset.providerActivate;
      const model = list.querySelector('[data-model-select="' + CSS.escape(provider) + '"]')?.value || "";
      activate.disabled = true;
      try {
        await request("/api/ai/providers/active", { method: "PUT", body: JSON.stringify({ provider, model }) });
        notice.textContent = "Active AI provider and model updated.";
        await refresh();
      } catch (error) { notice.textContent = error.message; activate.disabled = false; }
      return;
    }
    const disconnect = event.target.closest("[data-provider-disconnect]");
    if (!disconnect) return;
    disconnect.disabled = true;
    try {
      await request("/api/ai/providers/" + encodeURIComponent(disconnect.dataset.providerDisconnect), { method: "DELETE" });
      notice.textContent = "Provider disconnected from this workspace.";
      await refresh();
    } catch (error) { notice.textContent = error.message; disconnect.disabled = false; }
  });
  refresh();
})();