(() => {
  const root = document.querySelector("[data-workspace-tools]");
  if (!root) return;
  const $ = selector => root.querySelector(selector);
  const status = $("#workspace-tools-status");
  const capabilities = $("#workspace-tools-capabilities");
  const filesHost = $("#workspace-files-list");
  const preview = $("#workspace-file-preview");

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }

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
    const payload = options.raw ? response : await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = payload && typeof payload.json === "function"
        ? ((await payload.json().catch(() => ({}))).detail || "Request failed.")
        : (payload.detail || "Request failed.");
      throw new Error(detail);
    }
    return payload;
  }

  async function loadCapabilities() {
    try {
      const data = await request("/api/tools");
      status.textContent = data.storage?.available ? "Cloud tools ready" : "Storage unavailable";
      capabilities.textContent = (data.tools || []).map(tool =>
        tool.name + ": " + (tool.available ? "available" : "not enabled")
      ).join(" · ");
    } catch (error) {
      status.textContent = "Unavailable";
      capabilities.textContent = error.message;
    }
  }

  async function refreshFiles() {
    filesHost.textContent = "Loading private workspace files…";
    try {
      const data = await request("/api/workspace/files?limit=100");
      if (!data.files?.length) {
        filesHost.textContent = "No files in this workspace yet. Create a text file or generate an image below.";
        return;
      }
      filesHost.innerHTML = data.files.map(file =>
        '<div class="workspace-file-row"><span><strong>' + escapeHtml(file.path) +
        '</strong><small>' + (file.size_bytes ?? "—") + ' bytes</small></span><button type="button" class="text-button" data-workspace-read="' +
        escapeHtml(file.path) + '">Open</button></div>'
      ).join("") + (data.truncated ? '<small>Showing the first 100 files. Additional pages can be loaded using the API cursor.</small>' : "");
    } catch (error) {
      filesHost.textContent = error.message;
    }
  }

  async function createApprovedTool(tool, args, summary, details) {
    const action = await request("/api/actions", {
      method: "POST",
      body: JSON.stringify({
        kind: "agent_tool_execution",
        summary,
        details,
        payload: { tool, arguments: args }
      })
    });
    return action;
  }

  $("#workspace-files-refresh").addEventListener("click", refreshFiles);
  filesHost.addEventListener("click", async event => {
    const button = event.target.closest("[data-workspace-read]");
    if (!button) return;
    const path = button.dataset.workspaceRead;
    button.disabled = true;
    preview.hidden = false;
    preview.textContent = "Reading " + path + "…";
    try {
      const data = await request("/api/workspace/files/read?path=" + encodeURIComponent(path));
      preview.textContent = data.content;
    } catch (error) {
      preview.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  $("#workspace-file-write-form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("#workspace-file-write-submit");
    button.disabled = true;
    const path = $("#workspace-file-write-path").value.trim();
    const content = $("#workspace-file-write-content").value;
    const overwrite = $("#workspace-file-overwrite").checked;
    try {
      await createApprovedTool("file_access", {
        operation: "write", path, content, contentType: path.toLowerCase().endsWith(".md") ? "text/markdown" :
          path.toLowerCase().endsWith(".json") ? "application/json" :
          path.toLowerCase().endsWith(".csv") ? "text/csv" : "text/plain",
        overwrite
      }, (overwrite ? "Replace workspace file: " : "Create workspace file: ") + path,
      "Review the file path and content in Approvals before executing this change. " +
        (overwrite ? "This request will replace an existing file if approved." : "This request will not overwrite an existing file."));
      $("#workspace-file-write-content").value = "";
      $("#workspace-file-overwrite").checked = false;
      alert("File change request created. Review and approve it in Megan's Approvals view.");
    } catch (error) {
      alert(error.message);
    } finally {
      button.disabled = false;
    }
  });

  $("#workspace-file-patch-form").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    const path = $("#workspace-patch-path").value.trim();
    const oldText = $("#workspace-patch-old").value;
    const newText = $("#workspace-patch-new").value;
    try {
      await createApprovedTool("apply_patch", { path, oldText, newText, dryRun: false },
        "Patch workspace file: " + path,
        "Megan will replace exactly one occurrence of the old text. The exact old and new text are stored with this approval request.");
      form.reset();
      alert("Patch request created. Review the exact change in Approvals before executing it.");
    } catch (error) {
      alert(error.message);
    } finally {
      button.disabled = false;
    }
  });

  $("#workspace-image-view-form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("#workspace-image-view-submit");
    const result = $("#workspace-image-view-result");
    const file = $("#workspace-image-file").files?.[0];
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
      result.textContent = "Choose a JPEG, PNG or WebP image no larger than five megabytes.";
      return;
    }
    button.disabled = true;
    result.textContent = "Analyzing image with Cloudflare Workers AI…";
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("The image file could not be read."));
        reader.readAsDataURL(file);
      });
      const imageBase64 = dataUrl.split(",", 2)[1] || "";
      const data = await request("/api/tools/view-image", {
        method: "POST",
        body: JSON.stringify({
          image_base64: imageBase64,
          mime_type: file.type,
          prompt: $("#workspace-image-question").value.trim()
        })
      });
      result.textContent = data.description || "No image description returned.";
    } catch (error) {
      result.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  $("#workspace-image-generate-form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("#workspace-image-generate-submit");
    button.disabled = true;
    const output = $("#workspace-image-generate-result");
    const imageHost = $("#workspace-generated-image");
    const prompt = $("#workspace-image-prompt").value.trim();
    try {
      const action = await createApprovedTool("image_generation", { prompt },
        "Generate workspace image", "Image prompt: " + prompt + ". This uses Cloudflare Workers AI and counts toward account usage.");
      output.textContent = "Image generation request created (" + action.id + "). Review and approve it in Megan's Approvals view.";
    } catch (error) {
      output.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  document.addEventListener("megan:workspace-tool-completed", refreshFiles);
  loadCapabilities();
  refreshFiles();
})();
