// Test-only entry. Redirect Electron's data paths and inject deterministic transport before boot.
const { app, utilityProcess, shell } = require("electron");
const path = require("node:path");
if (!process.argv.includes("--luban-visible-test")) {
  app.commandLine.appendSwitch("luban-test-hidden");
  if (process.platform === "darwin") app.setActivationPolicy("prohibited");
  // Fail the test on a visible or focused window, including after Host recovery.
  app.on("browser-window-created", (_, win) => {
    const fail = () => {
      console.error("Unexpected foreground window in background test");
      app.exit(1);
    };
    win.on("show", fail);
    win.on("focus", fail);
    if (win.isVisible() || win.isFocused()) fail();
  });
}
app.setPath("documents", app.getPath("userData"));
require("electron").safeStorage.isEncryptionAvailable = () => false;
const fork = utilityProcess.fork.bind(utilityProcess);
utilityProcess.fork = (file, args, opts) =>
  (global.host = fork(path.join(__dirname, "host.mjs"), [file, process.argv.find(arg=>arg.startsWith("--fixture-tls=")) ?? ""], opts));
shell.openExternal = async (url) => {
  global.browserTicket = url;
};
shell.openPath = async (dir) => {
  global.opened = dir;
  return "";
};
require("../../dist/desktop/main.cjs");
require("electron").dialog.showOpenDialog = async (opts) => ({
  filePaths: Array.isArray(global.pick) && opts.properties.includes("multiSelections") ? global.pick : [global.pick],
});
require("electron").dialog.showMessageBoxSync = (opts) => {
  global.promptText = opts.message;
  return opts.type === "error" ? 0 : (global.quitChoice ?? 1);
};

const { dialog } = require("electron");
const originalDialog = dialog.showMessageBox.bind(dialog);
dialog.showMessageBox = async (...args) => {
  const opts = args.at(-1);
  if (opts.message !== "信任此文件夹吗？") return originalDialog(...args);
  global.trustPrompts = (global.trustPrompts ?? 0) + 1;
  global.trustDetail = opts.detail;
  return { response: global.trustChoice ?? 0 };
};
