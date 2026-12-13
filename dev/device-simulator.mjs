/**
 * Megan Windows device agent simulator.
 *
 * Speaks the exact HTTP contract that `device-agent/MeganDeviceAgent.ps1` uses:
 *
 *   POST /api/agent/heartbeat
 *   GET  /api/agent/jobs
 *   POST /api/agent/jobs/:id/progress
 *   POST /api/agent/jobs/:id/result
 *
 * The simulator executes catalogue actions against a virtual Windows profile (a real
 * temporary directory) so file creation, reading, searching and verification are genuine
 * filesystem operations. Desktop-only actions (launching Spotify, media sessions) are
 * modelled with an explicit state store so their verification rules can be exercised.
 *
 * This is a development and end-to-end test tool. It is never bundled into the Worker
 * and never runs against a production account.
 */
import { mkdir, writeFile, readFile, readdir, stat, rename, copyFile, unlink } from "node:fs/promises";
import { join, dirname, relative, isAbsolute } from "node:path";
import { tmpdir } from "node:os";

export function createDeviceSimulator({ baseUrl = "http://127.0.0.1:8787", token = "megan-dev-device-token-0123456789abcdef" } = {}) {
  const root = join(tmpdir(), "megan-sim-profile");
  const state = {
    launched: new Set(),
    media: { available: true, playing: false, status: "paused", title: null, artist: null },
    clipboard: "",
    screenshots: 0,
    executed: [],
    windows: [],
    system: { computer: "SIM-PC", user: "developer", os: "Windows 11 Pro", version: "10.0.26100" }
  };

  async function ensureRoot() {
    await mkdir(join(root, "Documents"), { recursive: true });
    await mkdir(join(root, "Desktop"), { recursive: true });
    await mkdir(join(root, "Downloads"), { recursive: true });
  }

  /** Resolve a relative path inside the simulated profile, refusing escapes. */
  function resolvePath(relativePath) {
    const cleaned = String(relativePath || ".").replace(/^[\\/]+/, "");
    const absolute = join(root, cleaned);
    const relation = relative(root, absolute);
    if (relation.startsWith("..") || isAbsolute(relation)) throw new Error("Path escapes the user profile.");
    return absolute;
  }

  function probeLaunch(executable) {
    const name = String(executable).replace(/\.exe$/i, "").toLowerCase();
    const running = state.launched.has(name);
    return {
      process_running: running,
      process_name: executable,
      process_id: running ? 4000 + state.launched.size : null,
      window_title: running ? executable.replace(/\.exe$/i, "") : null
    };
  }

  // === Action implementations ===============================================
  const actions = {
    async get_system_info() {
      return { status: "completed", output: state.system.computer + " · " + state.system.os + " · user " + state.system.user, evidence: { computer: state.system.computer } };
    },
    async get_disk_usage() {
      return { status: "completed", output: "C: 120.0 GB free of 256.0 GB (53% used)" };
    },
    async get_processes() {
      return { status: "completed", output: [...state.launched].map((name) => name + " (PID 4001)").join("\n") || "no simulated processes" };
    },
    async get_device_health() {
      return { status: "completed", output: "Agent healthy (simulated)", evidence: { capabilities: { simulated: true } } };
    },
    async list_user_files(cfg) {
      const target = resolvePath(cfg.relative_path || ".");
      const items = await readdir(target, { withFileTypes: true }).catch(() => []);
      return { status: "completed", output: items.map((item) => (item.isDirectory() ? "DIR " : "FILE ") + item.name).join("\n"), evidence: { count: items.length } };
    },
    async search_files(cfg) {
      const needle = String(cfg.query || "").toLowerCase();
      const limit = Number(cfg.limit) || 40;
      const found = [];
      async function walk(directory) {
        if (found.length >= limit) return;
        const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
        for (const entry of entries) {
          const full = join(directory, entry.name);
          if (entry.isDirectory()) await walk(full);
          else if (entry.name.toLowerCase().includes(needle)) found.push(relative(root, full).replace(/\\/g, "/"));
        }
      }
      await walk(root);
      return {
        status: "completed",
        output: found.length ? "Found " + found.length + " match(es):\n" + found.join("\n") : "No files matching '" + cfg.query + "' were found.",
        evidence: { matches: found.length, sample: found.slice(0, 10) }
      };
    },
    async read_text_file(cfg) {
      const target = resolvePath(cfg.relative_path);
      const text = await readFile(target, "utf8");
      return {
        status: "completed",
        output: text.slice(0, 20000),
        evidence: { path: relative(root, target).replace(/\\/g, "/"), bytes: Buffer.byteLength(text) }
      };
    },
    async write_text_file(cfg) {
      const target = resolvePath(cfg.relative_path);
      const content = String(cfg.content ?? "");
      await mkdir(dirname(target), { recursive: true });
      const existing = await stat(target).catch(() => null);
      if (existing && !cfg.overwrite && !cfg.append) {
        throw new Error("The destination already exists. Set overwrite=true only when you intend to replace it.");
      }
      await writeFile(target, content, "utf8");
      // Verify by reading back: this is what makes the receipt "verified" rather than assumed.
      const written = await readFile(target, "utf8");
      return {
        status: "completed",
        output: "Saved " + relative(root, target).replace(/\\/g, "/") + " (" + content.length + " characters)",
        evidence: {
          path: relative(root, target).replace(/\\/g, "/"),
          characters: written.length,
          bytes: Buffer.byteLength(written),
          exists: true
        }
      };
    },
    async create_folder(cfg) {
      await mkdir(resolvePath(cfg.relative_path), { recursive: true });
      return { status: "completed", output: "Created folder " + cfg.relative_path };
    },
    async copy_user_file(cfg) {
      const source = resolvePath(cfg.source_relative_path);
      const destination = resolvePath(cfg.destination_relative_path);
      await mkdir(dirname(destination), { recursive: true });
      await copyFile(source, destination);
      return { status: "completed", output: "Copied file to " + cfg.destination_relative_path };
    },
    async move_user_file(cfg) {
      const source = resolvePath(cfg.source_relative_path);
      const destination = resolvePath(cfg.destination_relative_path);
      await mkdir(dirname(destination), { recursive: true });
      await rename(source, destination);
      return { status: "completed", output: "Moved file to " + cfg.destination_relative_path };
    },
    async organize_folder(cfg) {
      const target = resolvePath(cfg.relative_path);
      const entries = await readdir(target, { withFileTypes: true }).catch(() => []);
      const files = entries.filter((entry) => entry.isFile());
      if (cfg.apply === false) {
        return { status: "completed", output: "Preview: " + files.length + " file(s) would be sorted.", evidence: { planned: files.length, applied: false } };
      }
      let moved = 0;
      for (const file of files) {
        const category = /\.(png|jpe?g)$/i.test(file.name) ? "Images" : "Documents";
        await mkdir(join(target, category), { recursive: true });
        await rename(join(target, file.name), join(target, category, file.name));
        moved++;
      }
      return { status: "completed", output: "Organized " + cfg.relative_path + ": moved " + moved + " file(s).", evidence: { moved, applied: true } };
    },
    async delete_file(cfg) {
      await unlink(resolvePath(cfg.relative_path));
      return { status: "completed", output: "Moved to the Recycle Bin: " + cfg.relative_path };
    },
    async discover_applications(cfg) {
      const catalogue = ["Notepad", "Spotify", "Google Chrome", "Microsoft Edge", "Visual Studio Code"];
      const query = String(cfg.query || "").toLowerCase();
      const matches = catalogue.filter((name) => !query || name.toLowerCase().includes(query));
      return { status: "completed", output: matches.join("\n"), evidence: { count: matches.length } };
    },
    async open_app(cfg) {
      const name = String(cfg.application || "");
      state.launched.add(name.replace(/\.exe$/i, "").toLowerCase());
      state.windows.push(name);
      return {
        status: "completed",
        output: "Launch requested for installed application: " + name + ". Confirmed its window opened.",
        evidence: { application: name, launch: { process_running: true, process_name: name, process_id: 4001, window_title: name } }
      };
    },
    async launch_app(cfg) {
      const application = String(cfg.application || "");
      if (/^https:\/\//i.test(application)) {
        state.launched.add("browser");
        return { status: "completed", output: "Opened the web player in the default browser.", evidence: { url: application, launch: { process_running: true, process_name: "browser" } } };
      }
      state.launched.add(application.replace(/\.exe$/i, "").toLowerCase());
      const probe = probeLaunch(application);
      return {
        status: "completed",
        output: "Launched " + application + (probe.process_running ? " and confirmed the process is running" : ""),
        evidence: { application, launch: probe }
      };
    },
    async close_app(cfg) {
      state.launched.delete(String(cfg.process_name || "").replace(/\.exe$/i, "").toLowerCase());
      return { status: "completed", output: "Closed " + cfg.process_name };
    },
    async list_windows() {
      return { status: "completed", output: state.windows.join("\n"), evidence: { window_count: state.windows.length } };
    },
    async focus_window(cfg) {
      const match = state.windows.find((title) => title.toLowerCase().includes(String(cfg.title || "").toLowerCase()));
      if (!match) throw new Error("No window matched that title.");
      return { status: "completed", output: "Focused " + match, evidence: { window_title: match } };
    },
    async open_url(cfg) {
      state.launched.add("browser");
      return { status: "completed", output: "Opened " + cfg.url, evidence: { url: cfg.url } };
    },
    async browser_search(cfg) {
      state.launched.add("browser");
      return { status: "completed", output: "Searched for " + cfg.query, evidence: { query: cfg.query, window_title: "Search results" } };
    },
    async browser_automate(cfg) {
      return { status: "completed", output: "Typed into the browser: " + String(cfg.keys || "").slice(0, 60), evidence: { window_title: cfg.title || null } };
    },
    async keyboard_input(cfg) {
      return { status: "completed", output: "Sent " + String(cfg.text || "").length + " characters", evidence: { characters: String(cfg.text || "").length } };
    },
    async type_text_in_window(cfg) {
      const match = state.windows.find((title) => title.toLowerCase().includes(String(cfg.expected_title || "").toLowerCase()));
      if (!match) throw new Error("No window matched the expected title.");
      return { status: "completed", output: "Typed \"" + String(cfg.text || "").slice(0, 40) + "\" into " + match, evidence: { window_title: match } };
    },
    async mouse_click() {
      return { status: "completed", output: "Clicked" };
    },
    async media_control(cfg) {
      const command = String(cfg.command || "");
      if (command === "play" || command === "play_pause") {
        state.media.playing = !state.media.playing || command === "play";
        state.media.status = state.media.playing ? "playing" : "paused";
        if (state.media.playing && !state.media.title) {
          state.media.title = "Simulated Track";
          state.media.artist = "Simulated Artist";
        }
      }
      if (command === "pause" || command === "stop") {
        state.media.playing = false;
        state.media.status = "paused";
      }
      const session = { available: true, playing: state.media.playing, status: state.media.status, title: state.media.title, artist: state.media.artist, source_app: "Spotify.exe" };
      const verified = command === "play" ? session.playing : true;
      return {
        status: "completed",
        output: session.playing ? "Playing now: " + session.title + " - " + session.artist : "Sent " + command + "; Windows reports " + session.status + ".",
        evidence: { command, media_session: session, verified }
      };
    },
    async screenshot() {
      state.screenshots++;
      // A minimal valid JPEG marker pair so the Worker's signature check is exercised.
      const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x43, 0x00, 0xff, 0xd9]);
      return {
        status: "completed",
        output: "Captured the primary screen at 1280x720.",
        artifacts: [{ type: "image", mime: "image/jpeg", data_url: "data:image/jpeg;base64," + bytes.toString("base64") }],
        evidence: { width: 1280, height: 720, bytes: bytes.length }
      };
    },
    async clipboard_read() {
      return { status: "completed", output: state.clipboard, evidence: { characters: state.clipboard.length } };
    },
    async clipboard_write(cfg) {
      state.clipboard = String(cfg.text || "");
      return { status: "completed", output: "Copied text to the clipboard" };
    },
    async install_application() {
      throw new Error("winget is not available on this PC, so Megan cannot install software automatically.");
    },
    async change_setting(cfg) {
      return { status: "completed", output: "Changed " + cfg.setting + " to " + cfg.value };
    }
  };

  // === Agent loop ============================================================
  async function api(path, method = "GET", body = null) {
    const response = await fetch(baseUrl + path, {
      method,
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: body === null ? undefined : JSON.stringify(body)
    });
    if (!response.ok) throw new Error("Agent API " + method + " " + path + " failed: HTTP " + response.status + " " + await response.text());
    return response.json();
  }

  async function runJob(job) {
    const steps = Array.isArray(job.plan) && job.plan.length
      ? job.plan
      : [{ action: job.action, arguments: job.arguments || {} }];
    const reports = [];
    const evidence = {};
    let failure = null;
    let artifacts = [];
    for (let index = 0; index < steps.length; index += 1) {
      const step = steps[index];
      const action = String(step.action || "");
      const args = step.arguments || {};
      state.executed.push(action);
      await api("/api/agent/jobs/" + job.id + "/progress", "POST", { step_index: index, action, status: "running" }).catch(() => {});
      const handler = actions[action];
      if (!handler) {
        failure = "Action is not allow-listed on this device.";
        reports.push({ action, status: "failed", error: failure });
        await api("/api/agent/jobs/" + job.id + "/progress", "POST", { step_index: index, action, status: "failed", error: failure }).catch(() => {});
        break;
      }
      try {
        const result = await handler(args);
        reports.push({ action, status: "completed", output: result.output });
        Object.assign(evidence, result.evidence || {});
        if (Array.isArray(result.artifacts) && result.artifacts.length) artifacts = result.artifacts;
        await api("/api/agent/jobs/" + job.id + "/progress", "POST", {
          step_index: index, action, status: "completed",
          result: String(result.output || "").slice(0, 8000), evidence: result.evidence || {}
        }).catch(() => {});
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
        reports.push({ action, status: "failed", error: failure });
        await api("/api/agent/jobs/" + job.id + "/progress", "POST", { step_index: index, action, status: "failed", error: failure }).catch(() => {});
        break;
      }
    }
    // Keep each step's real output. Only the first line is used for the one-line status,
    // so multi-line evidence (search hits, directory listings) must be appended verbatim.
    const summary = reports.map((report) => {
      if (report.status !== "completed") return "ERR " + report.action + ": " + String(report.error || "");
      const text = String(report.output || "");
      const lines = text.split("\n");
      return "OK " + report.action + ": " + lines[0] + (lines.length > 1 ? "\n" + lines.slice(1).join("\n") : "");
    }).join("\n");
    const payload = {
      status: failure ? "failed" : "completed",
      result: summary.slice(0, 28000),
      step_index: Math.max(0, reports.length - 1),
      evidence
    };
    if (failure) payload.error = failure;
    if (artifacts.length) payload.artifacts = artifacts;
    await api("/api/agent/jobs/" + job.id + "/result", "POST", payload);
    return payload;
  }

  let running = false;
  let stopRequested = false;

  return {
    state,
    root,
    actions,
    runJob,
    probeLaunch,
    resolvePath,
    async start({ pollMs = 250 } = {}) {
      await ensureRoot();
      running = true;
      stopRequested = false;
      const loop = async () => {
        while (running && !stopRequested) {
          try {
            await api("/api/agent/heartbeat", "POST", {
              agent_version: "2.1.3-sim",
              permission_scopes: [
                "system.info", "process.list", "files.read", "files.create", "files.modify",
                "desktop.launch", "desktop.input", "desktop.capture", "desktop.clipboard",
                "desktop.windows", "desktop.media", "browser.open", "software.install", "settings.system"
              ],
              capabilities: { simulated: true, winget: false },
              device_name: "Simulator PC",
              os_version: "Windows 11 Pro"
            });
            const jobs = await api("/api/agent/jobs");
            for (const job of Array.isArray(jobs.data) ? jobs.data : []) {
              await runJob(job).catch((error) => console.error("Simulator job failed:", error.message));
            }
          } catch (error) {
            console.error("Simulator loop error:", error.message);
          }
          await new Promise((resolve) => setTimeout(resolve, pollMs));
        }
      };
      this.loop = loop();
      return this;
    },
    stop() {
      running = false;
      stopRequested = true;
    }
  };
}

// Allow `node dev/device-simulator.mjs` to run a standalone agent against a local Worker.
if (import.meta.url === "file://" + process.argv[1]) {
  const baseUrl = process.env.MEGAN_BASE_URL || "http://127.0.0.1:8787";
  const token = process.env.MEGAN_DEVICE_TOKEN || "megan-dev-device-token-0123456789abcdef";
  const simulator = createDeviceSimulator({ baseUrl, token });
  await simulator.start({ pollMs: Number(process.env.POLL_MS || 500) });
  console.log("Megan device simulator polling " + baseUrl + " as Simulator PC");
}
