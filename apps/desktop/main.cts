import { material } from "./materials.cjs";
import {
  ipcMain,
  session,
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
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { WebTarget } from "../../packages/protocol/index.js";

const icons = path.join(__dirname, "../web/icons");
const devWeb = !app.isPackaged && app.commandLine.hasSwitch("luban-dev-web");
// Both entry points use Electron's default profile and single-instance lock.
if (devWeb && process.platform === "darwin") app.setActivationPolicy("accessory");
let restarting = false;
let devOrigin = "";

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
let target: WebTarget = {};
ipcMain.on("web-target", (event, value: WebTarget) => {
  if (
    event.sender !== win?.webContents ||
    event.senderFrame !== win.webContents.mainFrame
  )
    return;
  target = {
    session: typeof value?.session === "string" ? value.session : undefined,
    project: typeof value?.project === "string" ? value.project : undefined,
    drafts: !!value?.drafts,
  };
});
ipcMain.on("open-web", (event) => {
  if (
    event.sender === win?.webContents &&
    event.senderFrame === win.webContents.mainFrame
  )
    open(true);
});
function open(browser = false) {
  if (!ready) return;
  if (win && !browser) {
    if (hiddenTest) return;
    win.show();
    win.focus();
    return;
  }
  if (
    browser &&
    target.drafts &&
    dialog.showMessageBoxSync({
      type: "info",
      message: "桌面端还有未发送的内容",
      detail:
        "草稿和图片不会同步到浏览器。关闭桌面窗口会丢失这些内容，请先保留需要的草稿。",
      buttons: ["返回", "仍在浏览器中打开"],
      defaultId: 0,
      cancelId: 0,
    }) !== 1
  )
    return;
  child?.postMessage({
    type: "ticket",
    browser,
    target: browser ? target : undefined,
  });
}
function show(url: string) {
  if (win) return open();
  const origin = new URL(url).origin;
  win = new BrowserWindow({
    ...(hiddenTest && { show: false, focusable: false, skipTaskbar: true }),
    ...(process.platform === "darwin" && {
      titleBarStyle: "hidden",
      trafficLightPosition: { x: 16, y: 15 },
    }),
    ...(process.platform === "win32" && {
      icon: path.join(icons, "app.png"),
      titleBarStyle: "hidden",
      titleBarOverlay: { height: 44 },
    }),
    width: 1120,
    height: 780,
    minWidth: 720,
    minHeight: 550,
    webPreferences: {
      ...(hiddenTest && { backgroundThrottling: false }),
      preload: path.join(__dirname, "frame.cjs"),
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
    if (win === window) {
      win = undefined;
      target = {};
    }
  });
  void win.loadURL(url);
}
async function boot() {
  const { vault, readConnection } = await import("./vault.js");
  const { report } = await import("../diagnostics.js");
  const { protectedMessage } = await import("../backup.js");
  const data = app.getPath("userData");
  const system = process.getSystemVersion();
  const source = readConnection(data, safeStorage);
  let failure: Parameters<typeof report>[1]["failure"];
  const version: string = app.isPackaged
    ? app.getVersion()
    : require("../../package.json").version;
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
    "ProgramFiles",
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
    key: source.key,
    locked: source.locked,
    version,
    system,
    runtime: process.versions.electron,
    proxy: {
      HTTPS_PROXY: process.env.HTTPS_PROXY || process.env.https_proxy,
      NO_PROXY: process.env.NO_PROXY || process.env.no_proxy,
    },
  });
  const timer = setTimeout(() => proc.kill(), 30000);
  proc.on("message", async (m) => {
    if (m.type === "route") {
      const route = await session.defaultSession
        .resolveProxy(m.origin)
        .catch(() => "");
      if (child === proc) proc.postMessage({ type: "route", id: m.id, route });
      return;
    }
    if (m.type === "startupFailure") failure = m.reason;
    if (m.type === "protect")
      proc.postMessage({
        type: "protected",
        warning: protectedMessage(source.file, "模型配置"),
      });
    if (m.type === "activity") running = m.running;
    if (m.type === "material") {
      const result = await material(m.input).catch(() => ({ error: "无法访问文件，请检查原件。" }));
      proc.postMessage({ type: "material", id: m.id, result });
    }
    if (m.type === "pick") {
      try {
        if (m.trustPath) {
          const result = await dialog.showMessageBox({
            type: "question",
            message: m.title,
            detail:
              m.trustPath +
              "\n\n模型可读写此文件夹。读取的内容可能发送给模型，启用读取时会自动发送根目录的 AGENTS.md。\n\n命令以你的账号运行，可访问其他文件和网络。",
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
        proc.postMessage({
          type: "saved",
          persistent: !source.locked && storage.save(m.key),
        });
      } catch {
        proc.postMessage({ type: "saved", error: true });
      }
    }
    if (m.type === "ready") {
      clearTimeout(timer);
      ready = true;
      if (devWeb) {
        console.log("Luban Web", m.origin);
        // A retained tab reconnects using the existing browser authorization.
        if (m.origin !== devOrigin) open(true);
        devOrigin = m.origin;
      } else if (!process.argv.includes("--luban-background")) open();
    }
    if (m.type === "ticket") {
      if (m.browser) {
        void shell
          .openExternal(m.url)
          .catch(() =>
            dialog.showErrorBox(
              "未能打开浏览器",
              "请检查默认浏览器设置后重试。",
            ),
          );
      } else show(m.url);
    }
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
    if (restarting) {
      restarting = false;
      void boot();
      return;
    }
    win?.destroy();
    failure ??= crashed ? "意外退出" : "启动失败";
    const preview = JSON.stringify(
      report(version, { failure, system }),
      null,
      2,
    );
    const hint = crashed
      ? "重启后可查看已保存的会话。请检查工作目录及残留进程，未完成的操作不会自动重跑。"
      : failure === "组件版本不匹配"
        ? "请退出并重新安装完整的同版本应用。"
        : "请检查安装、可用空间与数据目录权限。";
    for (;;) {
      const action = dialog.showMessageBoxSync({
        type: "error",
        message: "本机服务" + failure,
        detail: hint + "\n\n诊断预览\n" + preview,
        buttons: ["重试", "退出", "导出诊断"],
        cancelId: 1,
      });
      if (action === 0) {
        void boot();
        return;
      }
      if (action === 1) {
        app.quit();
        return;
      }
      const file = dialog.showSaveDialogSync({
        defaultPath: "Luban-diagnostics.json",
      });
      if (file)
        try {
          writeFileSync(file, preview, { mode: 0o600, flag: "wx" });
        } catch {
          dialog.showErrorBox("未能导出诊断", "请选择可写位置并使用新文件名。");
        }
    }
  });
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", (_, argv) => {
    const browser = argv.includes("--luban-dev-web");
    if (!devWeb || !browser || !argv.includes("--luban-restart-host"))
      return open(browser);
    if (!ready || quitting || restarting) return;
    if (running) {
      dialog.showErrorBox("无法重启 Luban", "请先停止正在运行的任务。");
      return;
    }
    restarting = true;
    ready = false;
    child?.postMessage({ type: "quit" });
  });
  app.on("activate", () => {
    if (!devWeb) open();
  });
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
      const mac = process.platform === "darwin";
      if (mac && !app.isPackaged && !devWeb)
        app.dock?.setIcon(path.join(icons, "app.png"));
      const icon = nativeImage.createFromPath(
        path.join(icons, mac ? "trayTemplate.png" : "favicon.png"),
      );
      if (mac) icon.setTemplateImage(true);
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
