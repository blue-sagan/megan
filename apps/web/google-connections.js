(() => {
  const gmailStatus = document.getElementById("gmail-connection-status");
  const calendarStatus = document.getElementById("calendar-connection-status");
  if (!gmailStatus || !calendarStatus) return;
  let googleConnected = false;
  let googleConfigured = false;
  const escapeHtml = value => String(value ?? "").replace(/[&<>"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[char]));

  async function loadConnection() {
    try {
      const response = await fetch("/api/integrations/google/status", {
        headers: { Accept: "application/json" },
        credentials: "same-origin"
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "Unable to check Google connection.");
      const connected = data.connected === true;
      const configured = data.configured === true;
      googleConnected = connected;
      googleConfigured = configured;
      for (const service of ["gmail", "calendar", "drive"]) {
        const status = document.getElementById(service + "-connection-status");
        const detail = document.getElementById(service + "-connection-detail");
        const card = document.querySelector('[data-google-connector="' + service + '"]');
        const button = card?.querySelector("[data-google-connect]");
        const serviceConnected = service === "drive" ? connected && data.drive_enabled === true : connected;
        const reconnectDrive = service === "drive" && connected && data.drive_enabled !== true;
        if (status) status.textContent = serviceConnected ? "Connected" : reconnectDrive ? "Permission needed" : configured ? "Not connected" : "Setup required";
        if (detail) detail.textContent = serviceConnected
          ? (data.email ? "Connected as " + data.email + " · read-only" : "Google account connected · read-only")
          : reconnectDrive
            ? "Grant Drive read-only access by reconnecting Google. No files are changed."
            : !configured
              ? "Add the Google OAuth secrets in Cloudflare Worker settings to enable this connection."
              : service === "gmail"
                ? "Messages are read-only; Megan cannot send or modify email."
                : service === "drive"
                  ? "Drive file metadata is read-only; files are never modified."
                  : "Calendar events are read-only; Megan cannot create or modify events.";
        if (button) {
          button.textContent = reconnectDrive ? "Enable Drive access" : connected ? "Disconnect Google" : configured ? "Connect Google" : "Setup required";
          button.dataset.googleDisconnect = connected && !reconnectDrive ? "true" : "false";
          button.disabled = !configured && !connected;
        }
      }
    } catch (error) {
      gmailStatus.textContent = "Unavailable";
      calendarStatus.textContent = "Unavailable";
      console.warn("Megan Google connection status:", error.message);
    }
  }


  async function loadGooglePreview(service, button) {
    const host = document.getElementById(service + "-results");
    if (!host) return;
    if (!googleConfigured) { host.textContent = "Google integration setup is incomplete. Configure the required Worker secrets in Cloudflare first."; return; }
    if (!googleConnected) { host.textContent = "Connect your Google account first."; return; }
    button.disabled = true;
    host.textContent = "Loading securely…";
    try {
      const path = service === "gmail"
        ? "/api/integrations/google/gmail/messages?maxResults=8"
        : service === "drive"
          ? "/api/integrations/google/drive/files?pageSize=15"
          : "/api/integrations/google/calendar/events?maxResults=15";
      const response = await fetch(path, { credentials: "same-origin", headers: { Accept: "application/json" } });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "Unable to load Google data.");
      if (service === "gmail") {
        const items = Array.isArray(data.messages) ? data.messages : [];
        host.innerHTML = items.length ? items.map(item =>
          '<article class="google-result"><strong>' + escapeHtml(item.subject || "(No subject)") +
          '</strong><small>' + escapeHtml(item.from || "Unknown sender") + ' · ' + escapeHtml(item.date) +
          '</small><p>' + escapeHtml(item.snippet || "") + '</p></article>'
        ).join("") : "<p>No matching inbox messages.</p>";
      } else if (service === "drive") {
        const items = Array.isArray(data.files) ? data.files : [];
        host.innerHTML = items.length ? items.map(item =>
          '<article class="google-result"><strong>' + escapeHtml(item.name) +
          '</strong><small>' + escapeHtml(item.mime_type || "File") + ' · ' + escapeHtml(item.modified_time || "Modified time unavailable") + '</small>' +
          (item.web_view_link ? '<a href="' + escapeHtml(item.web_view_link) + '" target="_blank" rel="noopener noreferrer">Open in Google Drive</a>' : "") +
          '</article>'
        ).join("") : "<p>No files found in Google Drive.</p>";
      } else {
        const items = Array.isArray(data.events) ? data.events : [];
        host.innerHTML = items.length ? items.map(item =>
          '<article class="google-result"><strong>' + escapeHtml(item.summary) +
          '</strong><small>' + escapeHtml(item.start || "Time not set") + '</small>' +
          (item.location ? '<p>' + escapeHtml(item.location) + '</p>' : "") +
          (item.htmlLink ? '<a href="' + escapeHtml(item.htmlLink) + '" target="_blank" rel="noopener noreferrer">Open in Calendar</a>' : "") +
          '</article>'
        ).join("") : "<p>No upcoming events in the selected period.</p>";
      }
    } catch (error) {
      host.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  document.addEventListener("click", async event => {
    const loadButton = event.target.closest("[data-google-load]");
    if (loadButton) { await loadGooglePreview(loadButton.dataset.googleLoad, loadButton); return; }
    const button = event.target.closest("[data-google-connect]");
    if (!button) return;
    if (button.dataset.googleDisconnect !== "true") {
      window.location.assign("/api/integrations/google/connect");
      return;
    }
    button.disabled = true;
    try {
      const response = await fetch("/api/integrations/google", {
        method: "DELETE",
        credentials: "same-origin",
        headers: { Accept: "application/json" }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "Could not disconnect Google.");
      await loadConnection();
    } catch (error) {
      alert(error.message);
    } finally {
      button.disabled = false;
    }
  });

  const params = new URLSearchParams(window.location.search);
  if (params.get("google") === "connected") {
    window.history.replaceState({}, "", window.location.pathname + window.location.hash);
    document.dispatchEvent(new CustomEvent("megan:toast", { detail: "Google account connected. Read-only permissions are active." }));
  } else if (params.get("google") === "denied") {
    window.history.replaceState({}, "", window.location.pathname + window.location.hash);
    document.dispatchEvent(new CustomEvent("megan:toast", { detail: "Google connection was cancelled." }));
  }

  loadConnection();
})();
