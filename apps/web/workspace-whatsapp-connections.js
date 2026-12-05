(() => {
  const root = document.querySelector("[data-workspace-whatsapp]");
  if (!root) return;
  const $ = (selector) => root.querySelector(selector);
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
  const request = async (path, options = {}) => {
    const response = await fetch(path, {
      credentials: "same-origin",
      ...options,
      headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "WhatsApp workspace request failed.");
    return data;
  };
  const notice = (message, isError = false) => {
    const host = $("#workspace-whatsapp-notice");
    host.textContent = message;
    host.classList.toggle("error", isError);
  };
  const makeVerifyToken = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  };
  let connected = false;
  let webhook = null;

  function showWebhook(data) {
    const host = $("#workspace-whatsapp-webhook");
    webhook = data?.webhook_url && data?.webhook_verify_token
      ? { url: data.webhook_url, token: data.webhook_verify_token }
      : null;
    host.replaceChildren();
    if (!webhook) {
      host.hidden = true;
      return;
    }
    host.hidden = false;
    const title = document.createElement("strong");
    title.textContent = "Meta webhook configuration";
    const pre = document.createElement("pre");
    pre.textContent = "Callback URL\n" + webhook.url + "\n\nVerify token\n" + webhook.token;
    const copyUrl = document.createElement("button");
    copyUrl.type = "button";
    copyUrl.className = "text-button";
    copyUrl.textContent = "Copy webhook URL";
    copyUrl.addEventListener("click", () => copyValue(webhook.url));
    const copyToken = document.createElement("button");
    copyToken.type = "button";
    copyToken.className = "text-button";
    copyToken.textContent = "Copy verify token";
    copyToken.addEventListener("click", () => copyValue(webhook.token));
    host.append(title, pre, copyUrl, copyToken);
  }

  async function copyValue(value) {
    try {
      await navigator.clipboard.writeText(value);
      notice("Copied to clipboard.");
    } catch {
      notice("Clipboard access is unavailable. Select and copy the value shown above.", true);
    }
  }

  async function loadStatus() {
    const data = await request("/api/workspace/whatsapp/status");
    connected = Boolean(data.connected);
    $("#workspace-whatsapp-status").textContent = connected ? "Connected" : "Not connected";
    $("#workspace-whatsapp-detail").textContent = connected
      ? [data.verified_name, data.display_phone_number].filter(Boolean).join(" · ") + " · Workspace-scoped encrypted credentials"
      : "Connect an official Meta WhatsApp Business Cloud API account to receive and prepare customer-service replies.";
    $("#workspace-whatsapp-connect-form").hidden = connected;
    $("#workspace-whatsapp-load-messages").disabled = !connected;
    $("#workspace-whatsapp-disconnect").disabled = !connected;
    $("#workspace-whatsapp-prepare-send").disabled = !connected;
    showWebhook(data);
    notice(connected
      ? "WhatsApp is connected. Configure the callback URL and verify token in Meta, then subscribe the app to the messages webhook."
      : "Not connected. Enter your Meta app credentials and WhatsApp Business account identifiers.");
    return data;
  }

  async function loadMessages() {
    const host = $("#workspace-whatsapp-messages");
    host.textContent = "Loading recent messages…";
    try {
      const data = await request("/api/workspace/whatsapp/messages?limit=30");
      const messages = Array.isArray(data.messages) ? data.messages : [];
      host.innerHTML = messages.length ? messages.map(message => `
        <article class="google-result">
          <strong>${escapeHtml(message.contact_name || message.from)}</strong>
          <p>${escapeHtml(message.text)}</p>
          <small>${escapeHtml(message.direction)} · ${escapeHtml(message.status)} · ${escapeHtml(message.created_at)}</small>
        </article>`).join("") : '<p class="workspace-empty">No WhatsApp messages have arrived yet.</p>';
    } catch (error) {
      host.textContent = error.message;
      notice(error.message, true);
    }
  }

  $("#workspace-whatsapp-connect-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const button = $("#workspace-whatsapp-connect-button");
    button.disabled = true;
    button.textContent = "Verifying account…";
    notice("Verifying the Meta app, WhatsApp Business Account and phone-number ownership…");
    try {
      const result = await request("/api/workspace/whatsapp/connect", {
        method: "POST",
        body: JSON.stringify({
          app_id: String(values.get("app_id") || "").trim(),
          app_secret: String(values.get("app_secret") || "").trim(),
          access_token: String(values.get("access_token") || "").trim(),
          waba_id: String(values.get("waba_id") || "").trim(),
          phone_number_id: String(values.get("phone_number_id") || "").trim(),
          webhook_verify_token: makeVerifyToken()
        })
      });
      form.reset();
      await loadStatus();
      showWebhook(result);
      notice("Meta verified the business and phone number. Configure the webhook shown here in your Meta app dashboard.");
    } catch (error) {
      notice(error.message, true);
    } finally {
      button.disabled = false;
      button.textContent = "Verify & connect";
    }
  });

  $("#workspace-whatsapp-load-messages").addEventListener("click", loadMessages);
  $("#workspace-whatsapp-disconnect").addEventListener("click", async () => {
    if (!window.confirm("Disconnect WhatsApp and remove this workspace's saved credentials and message history?")) return;
    const button = $("#workspace-whatsapp-disconnect");
    button.disabled = true;
    try {
      await request("/api/workspace/whatsapp", { method: "DELETE" });
      $("#workspace-whatsapp-messages").replaceChildren();
      showWebhook(null);
      await loadStatus();
      notice("WhatsApp disconnected. Credentials and stored message history were removed; opt-out records remain so STOP requests are still honoured if you reconnect.");
    } catch (error) {
      notice(error.message, true);
      button.disabled = false;
    }
  });

  $("#workspace-whatsapp-compose-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const to = $("#workspace-whatsapp-to").value.trim();
    const text = $("#workspace-whatsapp-text").value.trim();
    const button = $("#workspace-whatsapp-prepare-send");
    if (!connected || !to || !text) return;
    button.disabled = true;
    try {
      const action = await request("/api/actions", {
        method: "POST",
        body: JSON.stringify({
          kind: "send_whatsapp_message",
          summary: "WhatsApp reply to " + to,
          details: "A customer-service reply is ready for your review. Sending is separately confirmed after approval.",
          payload: { to, text }
        })
      });
      $("#workspace-whatsapp-compose-form").reset();
      notice(action.status === "pending_approval"
        ? "Reply prepared. Open Approvals to review the exact recipient and message, then approve and explicitly confirm sending."
        : "Reply action created with status " + action.status + ".");
      document.querySelector('[data-app-link="approvals"]')?.click();
    } catch (error) {
      notice(error.message, true);
    } finally {
      button.disabled = !connected;
    }
  });

  loadStatus().catch(error => {
    $("#workspace-whatsapp-status").textContent = "Unavailable";
    notice(error.message, true);
  });
})();