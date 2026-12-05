const { app, BrowserWindow, ipcMain, shell, session } = require("electron");
const path = require("node:path");
const { createPkce, buildDesktopLoginUrl, parseDesktopCallback, APP_ORIGIN } = require("./auth-utils.cjs");

const APP_URL = APP_ORIGIN + "/app";
const COOKIE_NAME = "__Host-m3gan_session";
const gotLock = app.requestSingleInstanceLock();
let mainWindow = null;
let pendingPkce = null;
let handlingCallback = false;

function isTrustedAppOrigin(value) {
  try { return new URL(value).origin === APP_ORIGIN; } catch { return false; }
}

if (!gotLock) {
  app.quit();
} else {
  app.setAsDefaultProtocolClient("megan");
  app.on("second-instance", (_event, commandLine) => {
    const deepLink = commandLine.find(value => value.startsWith("megan://"));
    if (deepLink) void handleDeepLink(deepLink);
    if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
  });
  app.on("open-url", (event, url) => { event.preventDefault(); void handleDeepLink(url); });

  function showLogin(message) {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.loadFile(path.join(__dirname, "login.html")).then(() => {
      if (message) mainWindow.webContents.executeJavaScript(
        "document.getElementById('status').textContent=" + JSON.stringify(message)
      ).catch(() => {});
    });
  }

  async function startLogin() {
    if (pendingPkce) throw new Error("Google sign-in is already in progress. Complete it in your browser.");
    pendingPkce = createPkce();
    const loginUrl = buildDesktopLoginUrl(pendingPkce.challenge);
    try {
      await shell.openExternal(loginUrl);
    } catch (error) {
      pendingPkce = null;
      throw new Error("Could not open your default browser for Google sign-in: " + error.message);
    }
    return { opened: true };
  }

  async function handleDeepLink(rawUrl) {
    if (handlingCallback) return;
    const callback = parseDesktopCallback(rawUrl);
    if (!callback || !pendingPkce) return;
    handlingCallback = true;
    try {
      const response = await fetch(APP_ORIGIN + "/api/auth/desktop/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ code: callback.code, verifier: pendingPkce.verifier })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || typeof data.token !== "string" || !data.token) {
        throw new Error(data.detail || "Google sign-in could not be completed. Please try again.");
      }
      await session.defaultSession.cookies.set({
        url: APP_ORIGIN,
        name: COOKIE_NAME,
        value: data.token,
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "lax",
        expirationDate: Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60
      });
      pendingPkce = null;
      if (mainWindow && !mainWindow.isDestroyed()) await mainWindow.loadURL(APP_URL);
    } catch (error) {
      pendingPkce = null;
      showLogin(error.message || "Sign-in failed. Please try again.");
    } finally {
      handlingCallback = false;
    }
  }

  function createWindow() {
    mainWindow = new BrowserWindow({
      width: 1440,
      height: 960,
      minWidth: 900,
      minHeight: 640,
      show: false,
      title: "Megan AI",
      backgroundColor: "#07130f",
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false
      }
    });
    mainWindow.once("ready-to-show", () => mainWindow.show());
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith("https://")) void shell.openExternal(url);
      return { action: "deny" };
    });
    const guardNavigation = (event, target) => {
      let parsed;
      try { parsed = new URL(target); } catch { parsed = null; }
      if (parsed?.origin === APP_ORIGIN && parsed.pathname === "/auth/google") {
        event.preventDefault();
        showLogin("Google sign-in is required. Complete it in your default browser.");
        void startLogin().catch(error => showLogin(error.message));
        return;
      }
      if (isTrustedAppOrigin(target) || target.startsWith("file://")) return;
      event.preventDefault();
      if (target.startsWith("https://")) void shell.openExternal(target);
    };
    mainWindow.webContents.on("will-navigate", guardNavigation);
    mainWindow.webContents.on("will-redirect", guardNavigation);
    mainWindow.on("closed", () => { mainWindow = null; });

    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const origin = details?.requestingUrl || webContents.getURL();
      const audioRequest = permission === "media" && (!details?.mediaTypes || details.mediaTypes.includes("audio"));
      callback(audioRequest && isTrustedAppOrigin(origin));
    });
    session.defaultSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
      return permission === "media" && isTrustedAppOrigin(requestingOrigin);
    });

    session.defaultSession.cookies.get({ url: APP_ORIGIN, name: COOKIE_NAME }).then(cookies => {
      if (cookies.length) return mainWindow?.loadURL(APP_URL);
      return showLogin();
    }).catch(() => showLogin());
  }

  ipcMain.handle("megan:desktop:start-login", () => startLogin());

  app.whenReady().then(() => {
    createWindow();
    app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
    const launchLink = process.argv.find(value => value.startsWith("megan://"));
    if (launchLink) void handleDeepLink(launchLink);
  });

  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
}
