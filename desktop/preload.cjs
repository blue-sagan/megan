const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("meganDesktop", Object.freeze({
  startLogin: () => ipcRenderer.invoke("megan:desktop:start-login")
}));
