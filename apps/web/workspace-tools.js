(() => {
  const root = document.querySelector("[data-workspace-tools]");
  if (!root) return;
  const $ = selector => root.querySelector(selector);
  const status = $("#workspace-tools-status");
  const capabilities = $("#workspace-tools-capabilities");
  const filesHost = $("#workspace-files-list");
  const preview = $("#workspace-file-preview");
  const imagePreview = $("#workspace-file-image-preview");
  const moreButton = $("#workspace-files-more");
  let nextCursor = null;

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

  function isImagePath(path) {
    return /^generated-images\\/[a-zA-Z0-9._ -]+\\.(?:jpe?g|png|webp)$/i.test(path);
  }

  function renderFileRows(files, append = false) {
    if (!append) filesHost.innerHTML = "";
    const fragment = document.createDocumentFragment();
    for (const file of files) {
      const row = document.createElement("div");
      row.className = "workspace-file-row";
      const details = document.createElement("span");
      const name = document.createElement("strong");
      name.textContent = file.path;
      const size = document.createElement("small");
      size.textContent = (file.size_bytes ?? "—") + " bytes";
      details.append(name, size);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "text-button";
      const isPdf = /\\.pdf$/i.test(file.path);
      if (isImagePath(file.path)) {
        button.dataset.workspaceImage = file.path;
        button.textContent = "View image";
        row.append(details, button);
      } else if (isPdf) {
        button.dataset.workspaceDownload = file.path;
        button.textContent = "Download PDF";
        row.append(details, button);
      } else {
        button.dataset.workspaceRead = file.path;
        button.textContent = "Open";
        row.append(details, button);
      }
      fragment.append(row);
    }
    filesHost.append(fragment);
  }

  async function refreshFiles({ append = false } = {}) {
    if (!append) {
      nextCursor = null;
      filesHost.textContent = "Loading private workspace files…";
    }
    try {
      const params = new URLSearchParams({ limit: "100" });
      if (append && nextCursor) params.set("cursor", nextCursor);
      const data = await request("/api/workspace/files?" + params.toString());
      if (!data.files?.length && !append) {
        filesHost.textContent = "No files in this workspace yet. Create a text file or generate an image below.";
      } else if (data.files?.length) {
        renderFileRows(data.files, append);
      }
      nextCursor = data.truncated && data.cursor ? data.cursor : null;
      moreButton.hidden = !nextCursor;
    } catch (error) {
      filesHost.textContent = error.message;
      moreButton.hidden = true;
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
  moreButton.addEventListener("click", () => refreshFiles({ append: true }));

  filesHost.addEventListener("click", async event => {
    const button = event.target.closest("button[data-workspace-read],button[data-workspace-image],button[data-workspace-download]");
    if (!button) return;
    const path = button.dataset.workspaceRead || button.dataset.workspaceImage || button.dataset.workspaceDownload;
    button.disabled = true;
    try {
      if (button.dataset.workspaceDownload) {
        const link = document.createElement("a");
        link.href = "/api/workspace/files/download?path=" + encodeURIComponent(path);
        link.download = path.split("/").pop();
        document.body.append(link);
        link.click();
        link.remove();
      } else if (button.dataset.workspaceImage) {
        const image = document.createElement("img");
        image.alt = "Private workspace image: " + path;
        image.loading = "lazy";
        image.src = "/api/workspace/files/image?path=" + encodeURIComponent(path);
        imagePreview.replaceChildren(image);
        imagePreview.hidden = false;
        preview.hidden = true;
      } else {
        imagePreview.hidden = true;
        preview.hidden = false;
        preview.textContent = "Reading " + path + "…";
        const data = await request("/api/workspace/files/read?path=" + encodeURIComponent(path));
        preview.textContent = data.content;
      }
    } catch (error) {
      preview.hidden = false;
      preview.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  $("#workspace-file-upload-form").addEventListener("submit", async event => {
    event.preventDefault();
    const input = $("#workspace-file-upload");
    const button = $("#workspace-file-upload-submit");
    const notice = $("#workspace-file-upload-notice");
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024 || (file.type.startsWith("image/") && file.size > 5 * 1024 * 1024)) {
      notice.textContent = "The selected file exceeds the upload limit.";
      return;
    }
    button.disabled = true;
    notice.textContent = "Uploading file privately…";
    try {
      const form = new FormData();
      form.append("file", file, file.name);
      const response = await fetch("/api/workspace/files/upload", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
        body: form
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.detail || "Workspace file upload failed.");
      input.value = "";
      notice.textContent = "Uploaded " + data.path + " (" + data.size_bytes + " bytes) to your private workspace.";
      await refreshFiles();
    } catch (error) {
      notice.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  $("#workspace-file-write-form").addEventListener("submit", async event => {
    event.preventDefault();
    const button = $("#workspace-file-write-submit");
    const notice = $("#workspace-file-write-notice");
    button.disabled = true;
    notice.textContent = "Preparing approval request…";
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
      notice.textContent = "Request created. Open Approvals to review the full file content, approve it, then separately execute it.";
    } catch (error) {
      notice.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  $("#workspace-file-patch-form").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button[type=submit]");
    const notice = $("#workspace-file-patch-notice");
    button.disabled = true;
    notice.textContent = "Preparing exact-match patch request…";
    const path = $("#workspace-patch-path").value.trim();
    const oldText = $("#workspace-patch-old").value;
    const newText = $("#workspace-patch-new").value;
    try {
      await createApprovedTool("apply_patch", { path, oldText, newText, dryRun: false },
        "Patch workspace file: " + path,
        "Megan will replace exactly one occurrence of the old text. The exact old and new text are stored with this approval request.");
      form.reset();
      notice.textContent = "Patch request created. Review the exact old and new text in Approvals, approve it, then separately execute it.";
    } catch (error) {
      notice.textContent = error.message;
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

  document.addEventListener("megan:workspace-tool-completed", event => {
    refreshFiles();
    const action = event.detail?.action;
    if (!action || action.kind !== "agent_tool_execution") return;
    let result = {};
    try { result = JSON.parse(action.result || "{}"); } catch {}
    if (result.image_path) {
      const image = document.createElement("img");
      image.alt = "Image generated by Megan";
      image.loading = "lazy";
      image.src = "/api/workspace/files/image?path=" + encodeURIComponent(result.image_path);
      imagePreview.replaceChildren(image);
      imagePreview.hidden = false;
      $("#workspace-image-generate-result").textContent = "Image generated and stored privately in this workspace.";
    }
    if (action.status === "failed") {
      $("#workspace-image-generate-result").textContent = result.error || "The approved workspace tool failed.";
    }
  });
  loadCapabilities();
  refreshFiles();
})();
