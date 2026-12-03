(() => {
  const gmailStatus = document.getElementById("gmail-connection-status");
  const calendarStatus = document.getElementById("calendar-connection-status");
  if (!gmailStatus || !calendarStatus) return;

  async function loadConnection() {
    try {
      const response = await fetch("/api/integrations/google/status", {
        headers: { Accept: "application/json" },
        credentials: "same-origin"
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "Unable to check Google connection.");
      const connected = data.connected === true;
      for (const service of ["gmail", "calendar"]) {
        const status = document.getElementById(service + "-connection-status");
        const detail = document.getElementById(service + "-connection-detail");
        const card = document.querySelector('[data-google-connector="' + service + '"]');
        const button = card?.querySelector("[data-google-connect]");
        if (status) status.textContent = connected ? "Connected" : "Not connected";
        if (detail) detail.textContent = connected
          ? (data.email ? "Connected as " + data.email : "Google account connected · read-only")
          : service === "gmail"
            ? "Messages are not sent or modified."
            : "Events are not created or modified.";
        if (button) {
          button.textContent = connected ? "Disconnect Google" : "Connect Google";
          button.dataset.googleDisconnect = connected ? "true" : "false";
        }
      }
    } catch (error) {
      gmailStatus.textContent = "Unavailable";
      calendarStatus.textContent = "Unavailable";
      console.warn("Megan Google connection status:", error.message);
    }
  }

  document.addEventListener("click", async event => {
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
