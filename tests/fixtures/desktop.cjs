// Test-only entry. Redirect Electron's data paths and inject deterministic transport before boot.
const { app, utilityProcess, shell } = require("electron");
const path = require("node:path");
app.setPath("documents", app.getPath("userData"));
require("electron").safeStorage.isEncryptionAvailable = () => false;
const fork = utilityProcess.fork.bind(utilityProcess);
utilityProcess.fork = (file, args, opts) =>
  (global.host = fork(path.join(__dirname, "host.mjs"), [file], opts));
shell.openExternal = async (url) => {
  global.browserTicket = url;
};
shell.openPath = async (dir) => {
  global.opened = dir;
  return "";
};
require("../../dist/desktop/main.cjs");
require("electron").dialog.showOpenDialog = async () => ({
  filePaths: [global.pick],
});
require("electron").dialog.showMessageBoxSync = (opts) => {
  global.promptText = opts.message;
  return opts.type === "error" ? 0 : (global.quitChoice ?? 1);
};
