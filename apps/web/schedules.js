(() => {
  const $ = (selector) => document.querySelector(selector);
  const form = $("#schedule-form");
  const list = $("#schedule-list");
  const notice = $("#schedule-notice");
  const count = $("#schedule-count");
  if (!form || !list || !notice || !count) return;

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[char]));
  }

  function formatDate(value) {
    if (!value) return "Not run yet";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString([], {
      dateStyle: "medium", timeStyle: "short"
    });
  }

  function intervalLabel(minutes) {
    const value = Number(minutes);
    if (value % 1440 === 0) return `${value / 1440} day(s)`;
    if (value % 60 === 0) return `${value / 60} hour(s)`;
    return `${value} minutes`;
  }

  async function request(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      headers: { "Content-Type": "application/json", ...(options.headers || {}) }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || `Request failed (${response.status})`);
    return data;
  }

  function render(items) {
    count.textContent = `${items.length} schedule${items.length === 1 ? "" : "s"}`;
    if (!items.length) {
      list.innerHTML = '<div class="empty-state"><div class="empty-icon">⟳</div><strong>No scheduled research yet</strong><p>Create a schedule above to have Megan check a topic regularly.</p></div>';
      return;
    }
    list.innerHTML = items.map((item) => {
      const result = item.last_result && typeof item.last_result === "object" ? item.last_result : null;
      const resultText = result?.text || result?.error || (Array.isArray(result?.steps) ? result.steps.map(step => [step.status || "unknown", step.summary || step.kind || "Workflow step", step.result?.text || step.error || ""].filter(Boolean).join(": ")).join("\n") : "");
      const sources = Array.isArray(result?.sources) ? result.sources : [];
      const links = sources.map((source) => {
        const url = typeof source.url === "string" && /^https:\/\//i.test(source.url) ? source.url : "";
        return url ? `<li><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(source.title || url)}</a></li>` : "";
      }).join("");
      return `
        <article class="schedule-card">
          <div class="schedule-card-main">
            <div class="schedule-card-title"><strong>${escapeHtml(item.summary)}</strong><span class="schedule-state ${item.active ? "active" : "disabled"}">${item.active ? "Active" : "Disabled"}</span></div>
            ${item.details ? `<p class="schedule-details">${escapeHtml(item.details)}</p>` : ""}
            <div class="schedule-meta"><span>Every ${escapeHtml(intervalLabel(item.interval_minutes))}</span><span>Next run: ${escapeHtml(formatDate(item.active ? item.next_run_at : null))}</span><span>Last run: ${escapeHtml(formatDate(item.last_run_at))}</span></div>
            ${resultText ? `<details class="schedule-result"><summary>Latest result</summary><p>${escapeHtml(resultText)}</p>${links ? `<ul>${links}</ul>` : ""}</details>` : ""}
            <details class="schedule-result schedule-history" data-schedule-history="${escapeHtml(item.id)}">
              <summary>Run history</summary>
              <div class="schedule-history-content">Open to load recent runs.</div>
            </details>
          </div>
          ${item.active ? `<button type="button" class="secondary-button schedule-disable" data-schedule-id="${escapeHtml(item.id)}">Disable</button>` : ""}
        </article>`;
    }).join("");
  }

  async function loadSchedules() {
    try {
      const items = await request("/api/schedules");
      notice.textContent = "Your schedules are private to this signed-in workspace. The scheduler checks for due tasks every five minutes.";
      notice.classList.remove("error");
      render(items);
    } catch (error) {
      count.textContent = "Unavailable";
      list.innerHTML = '<div class="empty-state"><strong>Schedules could not be loaded</strong><p>Check the cloud connection and confirm the scheduled-task database migration has been applied.</p></div>';
      notice.textContent = error.message;
      notice.classList.add("error");
    }
  }

  list.addEventListener("toggle", async (event) => {
    const details = event.target.closest("details[data-schedule-history]");
    if (!details || !details.open || details.dataset.loaded === "true") return;
    const host = details.querySelector(".schedule-history-content");
    const scheduleId = details.dataset.scheduleHistory;
    host.textContent = "Loading run history…";
    try {
      const runs = await request(`/api/schedules/${encodeURIComponent(scheduleId)}/runs?limit=20`);
      host.innerHTML = runs.length ? runs.map(run => {
        const result = run.result && typeof run.result === "object" ? run.result : {};
        const resultText = result.text || result.error || (Array.isArray(result.steps) ? result.steps.map(step => [step.status || "unknown", step.summary || step.kind || "Workflow step", step.result?.text || step.error || ""].filter(Boolean).join(": ")).join("\n") : "No result details were recorded.");
        return `<article class="schedule-run"><small>${escapeHtml(run.status)} · ${escapeHtml(formatDate(run.started_at))}</small><p>${escapeHtml(resultText)}</p></article>`;
      }).join("") : "<p>No previous runs.</p>";
      details.dataset.loaded = "true";
    } catch (error) {
      host.textContent = error.message;
    }
  }, true);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = $("#schedule-create");
    button.disabled = true;
    try {
      await request("/api/schedules", {
        method: "POST",
        body: JSON.stringify({
          kind: $("#schedule-kind").value,
          summary: $("#schedule-summary").value.trim(),
          details: $("#schedule-details").value.trim(),
          interval_minutes: Number($("#schedule-interval").value)
        })
      });
      form.reset();
      notice.textContent = "Schedule created. Megan will run it when it becomes due. Scheduled workflows are limited to public research and preparation.";
      notice.classList.remove("error");
      await loadSchedules();
    } catch (error) {
      notice.textContent = error.message;
      notice.classList.add("error");
    } finally {
      button.disabled = false;
    }
  });

  list.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-schedule-id]");
    if (!button) return;
    if (!window.confirm("Disable this recurring research schedule? It will not run again unless you create a new schedule.")) return;
    button.disabled = true;
    try {
      await request(`/api/schedules/${encodeURIComponent(button.dataset.scheduleId)}/disable`, { method: "POST" });
      notice.textContent = "Schedule disabled.";
      notice.classList.remove("error");
      await loadSchedules();
    } catch (error) {
      notice.textContent = error.message;
      notice.classList.add("error");
      button.disabled = false;
    }
  });

  loadSchedules();
  window.setInterval(loadSchedules, 60000);
})();
