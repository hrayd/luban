import { contextBridge, ipcRenderer } from "electron";
import type { WebTarget } from "../../packages/protocol/index.js";

// The renderer can request a local pairing, never supply a URL.
contextBridge.exposeInMainWorld("lubanWeb", {
  update: (target: WebTarget) => ipcRenderer.send("web-target", target),
  open: () => ipcRenderer.send("open-web"),
});
window.addEventListener("DOMContentLoaded", () => {
  if (process.platform === "darwin" || process.platform === "win32")
    document.documentElement.dataset.frame = process.platform;
});
