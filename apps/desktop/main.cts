import {
  safeStorage,
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  shell,
  Tray,
  utilityProcess,
  type UtilityProcess,
} from "electron";
import path from "node:path";

// Only the unpackaged Playwright fixture opts in. CLI background startup
// still needs its tray and must be able to show a window later.
const hiddenTest =
  !app.isPackaged && app.commandLine.hasSwitch("luban-test-hidden");
let win: BrowserWindow | undefined,
  tray: Tray,
  child: UtilityProcess | undefined,
  running = false,
  quitting = false,
  ready = false;
function open(browser = false) {
  if (!ready) return;
  if (win && !browser) {
    if (hiddenTest) return;
    win.show();
    win.focus();
    return;
  }
  child?.postMessage({ type: "ticket", browser });
}
function show(url: string) {
  if (win) return open();
  const origin = new URL(url).origin;
  win = new BrowserWindow({
    ...(hiddenTest && { show: false, focusable: false, skipTaskbar: true }),
    width: 1120,
    height: 780,
    minWidth: 720,
    minHeight: 550,
    webPreferences: {
      ...(hiddenTest && { backgroundThrottling: false }),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_, __, cb) => cb(false));
  win.webContents.session.webRequest.onBeforeRequest((d, cb) =>
    cb({ cancel: new URL(d.url).origin !== origin }),
  );
  const window = win;
  win.on("closed", () => {
    if (win === window) win = undefined;
  });
  void win.loadURL(url);
}
async function boot() {
  const { vault } = await import("./vault.js");
  const storage = vault(
    path.join(app.getPath("userData"), "connection.bin"),
    safeStorage,
  );
  ready = false;
  const env: Record<string, string> = { PI_OFFLINE: "1" };
  for (const name of [
    "HOME",
    "USERPROFILE",
    "PATH",
    "SystemRoot",
    "ComSpec",
    "TEMP",
    "TMP",
    "TMPDIR",
    "LANG",
    "APPDATA",
    "LOCALAPPDATA",
    "PATHEXT",
  ])
    if (process.env[name]) env[name] = process.env[name]!;
  env.PI_CODING_AGENT_DIR = app.isPackaged
    ? path.join(process.resourcesPath, "pi")
    : path.join(app.getAppPath(), ".luban/resources");
  env.PATH =
    path.join(env.PI_CODING_AGENT_DIR, "bin") +
    path.delimiter +
    (env.PATH || "");
  const proc = (child = utilityProcess.fork(
    path.join(__dirname, "../host/main.js"),
    [],
    { env, stdio: "ignore" },
  ));
  proc.postMessage({
    type: "init",
    data: app.getPath("userData"),
    cli: app.isPackaged
      ? path.join(
          process.resourcesPath,
          "cli",
          process.platform === "win32" ? "luban.cmd" : "luban",
        )
      : undefined,
    parent: path.join(app.getPath("documents"), "Luban 工作区"),
    key:
      storage.read() ||
      vault(
        path.join(app.getPath("userData"), "deepseek.bin"),
        safeStorage,
      ).read(),
    proxy: {
      HTTPS_PROXY: process.env.HTTPS_PROXY || process.env.https_proxy,
      NO_PROXY: process.env.NO_PROXY || process.env.no_proxy,
    },
  });
  const timer = setTimeout(() => proc.kill(), 30000);
  proc.on("message", async (m) => {
    if (m.type === "activity") running = m.running;
    if (m.type === "pick") {
      try {
        if (m.trustPath) {
          const result = await dialog.showMessageBox({
            type: "question",
            message: m.title,
            detail:
              m.trustPath +
              "\n\nLuban 可读取和修改这里的文件，并以你的系统账号运行命令。项目脚本可能访问其他文件或网络。请只信任来源可靠的文件夹。\n\n确认后会创建并立即删除一个空文件，检查读写权限。",
            buttons: ["信任文件夹", "取消"],
            defaultId: 1,
            cancelId: 1,
          });
          proc.postMessage({
            type: "picked",
            id: m.id,
            path: result.response === 0 ? m.trustPath : undefined,
          });
          return;
        }
        const result = await dialog.showOpenDialog({
          title: m.title,
          properties: ["openDirectory", "createDirectory"],
        });
        proc.postMessage({
          type: "picked",
          id: m.id,
          path: result.filePaths[0],
        });
      } catch {
        proc.postMessage({ type: "picked", id: m.id });
      }
    }
    if (m.type === "open") void shell.openPath(m.dir);
    if (m.type === "save") {
      try {
        proc.postMessage({ type: "saved", persistent: storage.save(m.key) });
      } catch {
        proc.postMessage({ type: "saved", error: true });
      }
    }
    if (m.type === "ready") {
      clearTimeout(timer);
      ready = true;
      if (!process.argv.includes("--luban-background")) open();
    }
    if (m.type === "ticket")
      m.browser ? void shell.openExternal(m.url) : show(m.url);
  });
  proc.on("exit", () => {
    clearTimeout(timer);
    const crashed = ready;
    running = false;
    child = undefined;
    ready = false;
    if (quitting) {
      app.quit();
      return;
    }
    win?.destroy();
    if (
      dialog.showMessageBoxSync({
        type: "error",
        message: crashed ? "本机服务意外退出" : "本机服务未能启动",
        detail: crashed
          ? "重启后可查看已保存的会话。请检查工作目录及残留进程，未完成的操作不会自动重跑。"
          : "请检查安装与数据目录权限。",
        buttons: ["重试", "退出"],
      }) === 0
    )
      boot();
    else app.quit();
  });
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => open());
  app.on("activate", () => open());
  app.on("window-all-closed", () => {});
  app.on("before-quit", (e) => {
    if (!child) return;
    e.preventDefault();
    if (quitting) return;
    if (
      running &&
      dialog.showMessageBoxSync({
        type: "warning",
        message: "仍有会话正在运行",
        detail: "退出会停止运行并取消待确认操作。已写文件保留。",
        buttons: ["返回", "停止并退出"],
        cancelId: 0,
        defaultId: 0,
      }) !== 1
    )
      return;
    quitting = true;
    child.postMessage({ type: "quit" });
    setTimeout(() => child?.kill(), 5000).unref();
  });
  app.whenReady().then(() => {
    const menu = Menu.buildFromTemplate([
      { label: "打开工作台", click: () => open() },
      { label: "在浏览器中打开", click: () => open(true) },
      { label: "退出 Luban", click: () => app.quit() },
    ]);
    if (!hiddenTest) {
      const pixels = Buffer.alloc(16 * 16 * 4);
      for (let y = 2; y < 14; y++)
        for (let x = 3; x < 13; x++)
          if (x < 6 || y > 10)
            pixels.writeUInt32LE(0xff227c68, (y * 16 + x) * 4);
      const icon = nativeImage.createFromBitmap(pixels, {
        width: 16,
        height: 16,
      });
      if (process.platform === "darwin") icon.setTemplateImage(true);
      tray = new Tray(icon);
      tray.setToolTip("Luban");
      tray.setContextMenu(menu);
      tray.on("double-click", () => open());
    }
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        { label: "Luban", submenu: menu },
        { role: "editMenu" },
      ]),
    );
    boot();
  });
}
