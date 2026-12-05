(() => {
  const $ = selector => document.querySelector(selector);
  const form = $("#cloud-browser-form");
  if (!form) return;

  const status = $("#cloud-browser-status");
  const notice = $("#cloud-browser-notice");
  const result = $("#cloud-browser-result");
  const submit = $("#cloud-browser-submit");
  const input = $("#cloud-browser-url");

  async function request(path, options = {}) {
    const response = await fetch(path, {
      credentials: "same-origin",
      ...options,
      headers: {
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {})
      }
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.detail || "Cloud Browser Mode request failed.");
    return payload;
  }

  async function loadStatus() {
    try {
      const data = await request("/api/browser/status");
      status.textContent = data.available ? "Available · read-only" : "Not enabled";
      notice.textContent = data.available
        ? "Cloud Browser is ready. Enter a public HTTPS webpage to inspect."
        : "Cloud Browser is not enabled on this deployment yet. Megan's other cloud features remain available.";
      submit.disabled = !data.available;
    } catch (error) {
      status.textContent = "Unavailable";
      notice.textContent = error.message;
      submit.disabled = true;
    }
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const url = input.value.trim();
    if (!url) return;
    submit.disabled = true;
    result.hidden = true;
    result.textContent = "";
    notice.textContent = "Opening the public webpage in Megan's cloud browser…";
    try {
      const data = await request("/api/browser/inspect", {
        method: "POST",
        body: JSON.stringify({ url })
      });
      input.value = data.url || url;
      result.textContent = data.markdown || "No readable text was returned.";
      result.hidden = false;
      const usage = Number.isFinite(Number(data.browser_time_ms)) && data.browser_time_ms !== null
        ? " Browser time: " + (Number(data.browser_time_ms) / 1000).toFixed(2) + "s."
        : "";
      notice.textContent = "Page inspected · read-only." + usage + " " +
        (data.truncated ? "Output shortened to protect the workspace." : "Page text is ready to review.");
    } catch (error) {
      notice.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });

  loadStatus();
})();
