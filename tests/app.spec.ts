import { test, expect, _electron, type Page, type ElectronApplication } from "@playwright/test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
test.use({ channel: "chrome", headless: true });

async function browserTicket(app: ElectronApplication) {
  await app.evaluate(({ Menu }) => {
    global.browserTicket = "";
    Menu.getApplicationMenu()!.items[0].submenu!.items[1].click();
  });
  await expect.poll(() => app.evaluate(() => global.browserTicket)).toBeTruthy();
  return app.evaluate(() => global.browserTicket);
}

async function chooseMaterial(app: ElectronApplication, page: Page, path: string | string[]) {
  await app.evaluate((_, path) => (global.pick = path), path);
  await page.getByLabel("材料与指令", { exact: true }).click();
  await page.getByRole("option", { name: /添加材料/ }).click();
}

async function selectRemote(page: Page, id = "deepseek-flash") {
  await page.getByRole("button", { name: "获取可用模型" }).click();
  await page.getByRole("button", { name: "取消全选" }).click();
  await page.getByRole("checkbox", { name: id, exact: true }).check();
  await page.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
}

function isolatedProfile(dir: string) {
  return [
    "--user-data-dir=" + dir,
    ...(process.platform === "darwin" ? ["--use-mock-keychain"] : []),
  ];
}

test("desktop", { tag: "@foreground" }, async () => {
  const executablePath = process.env.LUBAN_EXE || createRequire(import.meta.url)("electron");
  const args = [
    ...(process.env.LUBAN_EXE ? [] : ["."]),
    ...isolatedProfile(mkdtempSync(join(tmpdir(), "luban-"))),
  ];
  const app = await _electron.launch({ args, executablePath });
  let url = "";
  try {
    const page = await app.firstWindow();
    await expect(page.locator("h1")).toBeVisible();
    expect(await (await app.browserWindow(page)).evaluate((win) => win.isVisible())).toBe(true);
    url = page.url();
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    expect(await page.evaluate(() => typeof process)).toBe("undefined");
    await page.reload();
    await expect(page.locator("h1")).toBeVisible();
    await page.close();
    expect((await fetch(url)).ok).toBe(true);
    const next = app.waitForEvent("window");
    await promisify(execFile)(executablePath, args, { timeout: 6000 });
    const reopened = await next;
    await expect(reopened.locator("h1")).toBeVisible();
    expect(await (await app.browserWindow(reopened)).evaluate((win) => win.isVisible())).toBe(true);
    expect(reopened.url()).toBe(url);
  } finally {
    await app.close();
  }
  await expect(fetch(url)).rejects.toThrow();
});
async function openFromButton(app: ElectronApplication, desk: Page) {
  await app.evaluate(() => (global.browserTicket = ""));
  await desk.getByRole("button", { name: "在浏览器中打开 Luban" }).click();
  await expect.poll(() => app.evaluate(() => global.browserTicket)).toBeTruthy();
  return app.evaluate(() => global.browserTicket);
}

test("Web entry keeps project and drafts safe after closing desktop", async ({ page: web }, info) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-web-"));
  const project = realpathSync(mkdtempSync(join(tmpdir(), "luban-project-")));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const desk = await app.firstWindow();
    const entry = desk.locator(".openWeb");
    await expect(entry).toBeVisible();
    const tools = desk.locator(".windowTools button");
    const checkTools = async (name: string) => {
      await expect(tools).toHaveCount(2);
      await expect(tools.first()).toHaveAccessibleName("在浏览器中打开 Luban");
      await expect(tools.last()).toHaveAccessibleName(name);
      const webBox = (await entry.boundingBox())!;
      const sideBox = (await tools.last().boundingBox())!;
      expect(webBox).toMatchObject({ width: 32, height: 32, y: sideBox.y });
      expect(sideBox.x - webBox.x).toBe(36);
      if (process.platform === "darwin") expect(webBox.x).toBeGreaterThan(76);
    };
    await checkTools("收起侧栏");
    await expect(desk.locator(".desktopTip")).toBeVisible();
    await desk.screenshot({ clip: { x: 0, y: 0, width: 320, height: 280 }, path: info.outputPath("guide.png") });
    const dismissed = desk.waitForResponse("**/api/dismiss-web-tip");
    await desk.getByLabel("关闭浏览器提示").click();
    expect((await dismissed).ok()).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, "folders.json"), "utf8")).desktopTipDismissed).toBe(true);
    await desk.reload();
    await expect(desk.locator("aside h1")).toHaveText("Luban");
    await expect(desk.locator(".desktopTip")).toHaveCount(0);
    await expect.poll(() => desk.locator("aside h1").boundingBox()).toMatchObject({ y: 44 });
    await desk.screenshot({ clip: { x: 0, y: 0, width: 320, height: 240 }, path: info.outputPath("expanded.png") });
    await web.goto(await openFromButton(app, desk));
    await expect(web.locator(".openWeb")).toHaveCount(0);
    await expect(web.locator(".intro")).toBeVisible();
    await expect(web.locator(".webTip")).toContainText("保持 Luban 运行");
    await web.getByText("知道了", { exact: true }).click();
    await expect(web.locator(".webTip")).toHaveCount(0);
    await app.evaluate((_, p) => (global.pick = p), project);
    await desk.locator("aside").getByText("打开项目").click();
    await expect(desk.locator("button.workspace")).toHaveAttribute("title", project);
    await expect(desk.locator("footer .materialNote")).toHaveCount(0);
    await (await app.browserWindow(desk)).evaluate(win => win.setContentSize(720, 550));
    await desk.getByRole("button", { name: "深色主题" }).click();
    await expect(desk.locator("html")).toHaveAttribute("data-theme", "dark");
    await checkTools("收起侧栏");
    await expect(desk.getByRole("button", { name: "浅色主题" })).toBeInViewport();
    await desk.screenshot({ path: info.outputPath("narrow-dark.png") });
    await desk.getByLabel("收起侧栏").click();
    await checkTools("展开侧栏");
    await expect(desk.locator("aside h1")).toBeHidden();
    await desk.screenshot({ clip: { x: 0, y: 0, width: 360, height: 90 }, path: info.outputPath("collapsed.png") });
    await chooseMaterial(app, desk, realpathSync("tests/fixtures/inventory.png"));
    await expect(desk.getByRole("button", { name: "移除图片" })).toBeVisible();
    await app.evaluate(() => {
      global.quitChoice = 0;
      global.browserTicket = "";
    });
    await entry.click();
    await expect.poll(() => app.evaluate(() => global.promptText)).toContain("未发送");
    expect(await app.evaluate(() => global.browserTicket)).toBe("");
    await desk.getByRole("button", { name: "移除图片" }).click();
    await desk.locator("textarea").fill("本机保留");
    await app.evaluate(() => {
      global.promptText = "";
      global.quitChoice = 1;
    });
    const ticket = await openFromButton(app, desk);
    expect(await app.evaluate(() => global.promptText)).toContain("未发送");
    expect(ticket).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/#\w+$/);
    const next = await web.context().newPage();
    await next.goto(ticket);
    await expect(next.locator("button.workspace")).toHaveAttribute("title", project);
    await expect(next.locator(".webTip")).toHaveCount(0);
    await expect(next.locator("textarea")).toHaveValue("");
    await expect(desk.locator("textarea")).toHaveValue("本机保留");
    await desk.close();
    await next.getByRole("button", { name: "设置", exact: true }).click();
    await next.getByRole("button", { name: "返回应用" }).click();
    await expect(next.locator("button.workspace")).toHaveAttribute("title", project);
    await next.reload();
    await expect(next.locator("aside")).toContainText(project.split("/").at(-1)!);
    await expect(next.locator(".webTip")).toHaveCount(0);
  } finally {
    await app.close();
  }
});
test("desktop and browser share one Pi run", async ({ page: web, browser }) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "luban-")));
  writeFileSync(join(dir, "test-enable-cli"), "");
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const desktop = await app.firstWindow();

    await expect(desktop.getByText("今天想完成什么？")).toBeVisible();
    const original = join(mkdtempSync(join(tmpdir(), "luban-original-")), "会议.txt");
    writeFileSync(original, "虚构会议");
    await chooseMaterial(app, desktop, original);
    await expect(desktop.locator(".filename")).toHaveText("会议.txt");
    await desktop.locator("textarea").fill("整理会议");
    await desktop.getByRole("button", { name: "连接模型" }).click();
    const key = desktop.getByLabel("API Key");
    await key.fill("invalid-token");
    await desktop.getByText("获取可用模型").click();
    await expect(desktop.getByRole("alert")).toContainText("鉴权");
    await key.fill("controlled-only");
    await selectRemote(desktop);
    await desktop.locator(".modelForm button[type=submit]").click();
    await expect(desktop.locator('button.model[title*="仅本次"]')).toBeVisible();
    await expect(desktop.locator("textarea")).toHaveValue("整理会议");
    const sent = desktop.waitForResponse("**/api/send");
    await desktop.getByRole("button", { name: "发送" }).click();
    const { id } = await (await sent).json();
    await expect(desktop.getByText("纪要已生成")).toBeVisible();
    await expect(desktop.locator("textarea")).toBeFocused();
    await desktop.keyboard.type("next");
    await expect(desktop.locator("textarea")).toHaveValue("next");
    await desktop.locator("textarea").clear();
    await expect(desktop.locator("article table")).toBeVisible();
    await expect(desktop.locator("article img, article script")).toHaveCount(0);
    expect(await desktop.evaluate(() => window.executed)).toBeUndefined();
    await desktop.getByText("打开所在文件夹").click();
    await expect.poll(() => app.evaluate(() => global.opened)).toBeTruthy();
    const cwd = await app.evaluate(() => global.opened);
    expect(readFileSync(join(cwd, "会议纪要.md"), "utf8")).toBe("绿组待确认");
    const ticket = await openFromButton(app, desktop);
    await web.goto(ticket);
    await expect(web.getByText("纪要已生成")).toBeVisible();
    await expect(web.locator("button.workspace")).toHaveCount(0);
    await web.getByLabel("会话选项").click();
    const openFolder = web.getByRole("button", { name: "打开工作目录" });
    await expect(openFolder).toHaveAttribute("title", cwd);
    await app.evaluate(() => (global.opened = ""));
    await openFolder.click();
    await expect.poll(() => app.evaluate(() => global.opened)).toBe(cwd);
    await web.reload();
    await expect(web.getByText("纪要已生成")).toHaveCount(1);
    for (const client of [desktop, web])
      await expect(client.locator(".messageAttachments .filename")).toHaveText("会议.txt");
    const shown = await promisify(execFile)(process.execPath, ["dist/cli/main.cjs", "show", id], {
      env: { ...process.env, LUBAN_DATA: dir },
      timeout: 10000,
    });
    expect(shown.stdout.match(/材料：会议\.txt/g)).toHaveLength(1);
    expect(web.url()).not.toContain("#");
    await web.locator("textarea").fill("继续");
    await web.getByRole("button", { name: "发送" }).click();
    await expect(web.getByText("命令已完成")).toBeVisible();
    await expect(desktop.getByText("命令已完成")).toBeVisible();
    expect(readFileSync(join(cwd, "result.txt"), "utf8").trim()).toBe("ok");
    expect(readFileSync(join(cwd, "会议纪要.md"), "utf8")).toBe("绿组待确认");
    await web.getByLabel("会话选项").click();
    await web.getByText("重命名", { exact: true }).click();
    await web.getByLabel("会话标题").fill("道具清单");
    await web.getByRole("dialog").getByText("保存").click();
    await expect(desktop.locator("nav button")).toHaveText("道具清单");
    await desktop.getByLabel("会话选项").click();
    await desktop.getByText("删除会话", { exact: true }).click();
    await desktop.getByRole("dialog").getByText("取消").click();
    await expect(desktop.locator("nav button")).toHaveCount(1);
    await desktop.getByLabel("会话选项").click();
    await desktop.getByText("删除会话", { exact: true }).click();
    await desktop.getByRole("dialog").getByText("删除", { exact: true }).click();
    await expect(web.locator("nav button")).toHaveCount(0);
    expect(readFileSync(join(cwd, "会议纪要.md"), "utf8")).toBe("绿组待确认");
    const replay = await browser.newPage();
    try {
      await replay.goto(ticket);
      await expect(replay.getByText(/连接失效/)).toBeVisible();
    } finally {
      await replay.close();
    }
  } finally {
    await app.close();
  }
});
test("packaged SDK resolves bundled binaries", { tag: "@foreground" }, async () => {
  test.skip(!process.env.LUBAN_EXE);
  const root = mkdtempSync(join(tmpdir(), "Luban 验收-"));
  const app = await _electron.launch({
    executablePath: process.env.LUBAN_EXE,
    args: isolatedProfile(root),
  });
  try {
    await app.firstWindow();
    const resources = await app.evaluate(() => process.resourcesPath);
    const notices = readFileSync(join(resources, "pi", "THIRD-PARTY.txt"), "utf8");
    for (const file of [
      "react-markdown/license", "remark-gfm/license", "tailwindcss/LICENSE",
      "ignore/LICENSE-MIT", "jszip/LICENSE.markdown",
    ]) {
      const license = readFileSync(join("node_modules", file), "utf8");
      expect(notices.includes(license), file).toBe(true);
    }
    const readme = readFileSync("node_modules/data-uri-to-buffer/README.md", "utf8");
    const section = readme.slice(readme.indexOf("(The MIT License)"));
    expect(section).toContain("Copyright");
    expect(notices.includes(section), "data-uri-to-buffer").toBe(true);
    for (const file of ["LICENSE", "LICENSES.chromium.html"])
      expect(readFileSync(join(resources, "licenses", "electron", file))
        .equals(readFileSync(join("node_modules/electron/dist", file))), file).toBe(true);
    const probe = await app.evaluate(
      ({ app, utilityProcess }, [script, dir]) =>
        new Promise((resolve) => {
          const pi = process.resourcesPath + "/pi";
          const child = utilityProcess.fork(script, [app.getAppPath(), dir], {
            env: {
              PI_CODING_AGENT_DIR: pi,
              PI_OFFLINE: "1",
              PATH:
                process.platform === "win32" ? process.env.SystemRoot + "\\System32" : "/usr/bin:/bin",
              SystemRoot: process.env.SystemRoot || "",
              HOME: dir,
              USERPROFILE: dir,
            },
          });
          child.once("message", (v) => {
            resolve(v);
            child.kill();
          });
          child.once("exit", (code) => resolve({ code }));
        }),
      [join(process.cwd(), "tests/fixtures/probe.mjs"), root],
    );
    console.log(probe);
    expect(probe.result[0]).toContain("cloud-demo");
    expect(probe.result[1]).toContain("会议纪要.md");
    expect(probe.result[2]).toContain("done");
    for (const bin of ["rg", "fd"])
      expect(
        probe.commands.some((s) =>
          s
            .replaceAll("\\", "/")
            .toLowerCase()
            .includes("/resources/pi/bin/" + bin),
        ),
      ).toBe(true);
  } finally {
    await app.close();
  }
});
test("packaged controlled restart and edit", { tag: "@foreground" }, async () => {
  test.skip(!process.env.LUBAN_EXE);
  const dir = mkdtempSync(join(tmpdir(), "Luban restart-"));
  const run = async () => {
    const app = await _electron.launch({
      executablePath: process.env.LUBAN_EXE,
      args: isolatedProfile(dir),
    });
    try {
      await app.firstWindow();
      return await app.evaluate(
        ({ app, utilityProcess }, [script, root]) =>
          new Promise((resolve) => {
            const child = utilityProcess.fork(script, [app.getAppPath(), root], {
              env: {
                PI_OFFLINE: "1",
                PI_CODING_AGENT_DIR: process.resourcesPath + "/pi",
                HOME: root,
                USERPROFILE: root,
              },
            });
            child.once("message", (v) => {
              resolve(v);
              child.kill();
            });
            child.once("exit", (code) => resolve({ code }));
          }),
        [join(process.cwd(), "tests/fixtures/restart.mjs"), join(dir, "probe")],
      );
    } finally {
      await app.close();
    }
  };
  const first = await run();
  expect(first).toMatchObject({ last: "已写入" });
  const path = join(first.cwd, "会议纪要.md");
  expect(readFileSync(path, "utf8")).toMatch(/彩排 周五$/);
  expect(await run()).toMatchObject({
    id: first.id,
    cwd: first.cwd,
    last: "已调整",
  });
  expect(readFileSync(path, "utf8")).toMatch(/道具 待确认$/);
});
test("both entrances use desktop picker without creating a default folder", async ({ page: web }) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const desktop = await app.firstWindow();
    await web.goto(await browserTicket(app));
    for (const page of [desktop, web]) {
      const project = mkdtempSync(join(tmpdir(), "harbor-"));
      await app.evaluate((_, p) => (global.pick = p), project);
      await app.evaluate(() => (global.trustChoice = 1));
      await page.locator("button.workspace").click();
      await page.getByRole("button", { name: "新建项目" }).click();
      await expect
        .poll(() => app.evaluate(() => global.trustDetail))
        .toContain(project.split("/").at(-1)!);
      await expect(page.locator("button.workspace")).toBeEnabled();
      await expect(page.locator("aside")).not.toContainText(project.split("/").at(-1)!);
      await app.evaluate(() => (global.trustChoice = 0));
      await page.locator("aside").getByText("打开项目").click();
      await expect(page.locator("footer")).toContainText(project.split("/").at(-1)!);
      mkdirSync(join(project,"docs"));
      writeFileSync(join(project,"docs","README.md"),"");
      const editor = page.locator("textarea");
      await editor.fill("@");
      await expect(page.getByRole("option",{name:"docs/"})).toBeVisible();
      await editor.pressSequentially("docs/");
      await expect(page.getByRole("listbox")).toContainText("README.md");
      await editor.press("Enter");
      await expect(editor).toHaveValue('@"docs/README.md" ');
      await editor.clear();
      const count = await app.evaluate(() => global.trustPrompts);
      await page.locator(".recent").filter({ hasText: project.split("/").at(-1)! }).getByTitle("新建会话").click();
      await expect(page.locator("button.workspace")).toBeEnabled();
      expect(await app.evaluate(() => global.trustPrompts)).toBe(count);
      const row = page.locator(".recent").filter({ hasText: project.split("/").at(-1)! });
      await row.hover();
      await row.getByTitle("项目选项").click();
      const menu = row.locator(".recentMenu");
      await expect(menu).toBeInViewport();
      const checkPosition = () =>
        expect.poll(async () => {
          const trigger = (await row.getByTitle("项目选项").boundingBox())!;
          const popup = (await menu.boundingBox())!;
          return Math.max(
            Math.abs(popup.x - trigger.x),
            Math.abs(popup.y - trigger.y - trigger.height - 3),
          );
        }).toBeLessThan(1);
      await checkPosition();
      const scroll = await row.evaluate((el) => {
        const list = el.closest(".sessionList")!;
        list.style.maxHeight = "90px";
        list.scrollTop = 12;
        return list.scrollTop;
      });
      expect(scroll).toBeGreaterThan(0);
      await checkPosition();
      await row.evaluate((el) => el.closest(".sessionList")!.style.removeProperty("max-height"));
      await menu.getByText("打开工作目录").click();
      await expect.poll(() => app.evaluate(() => global.opened)).toBe(realpathSync(project));
      await expect(menu).toBeHidden();
      await page.getByText("新建会话", { exact: true }).click();
      await row.getByTitle("新建会话").click();
      await expect(page.locator("button.workspace")).toHaveText(project.split("/").at(-1)!);
      await page.locator("textarea").fill("虚构草稿");
      await page.getByRole("button", { name: "连接模型" }).click();
      await page.getByRole("button", { name: "返回应用", exact: true }).click();
      await expect(page.locator("textarea")).toHaveValue("虚构草稿");
      await page.locator("button.workspace").click();
      const search = page.getByRole("searchbox", { name: "搜索项目" });
      await expect(search).toBeFocused();
      await search.fill("no-such-project");
      await expect(page.locator(".projectList")).toHaveText("没有匹配的项目");
      await search.fill(project.split("/").at(-1)!.toUpperCase());
      await expect(page.locator(".projectList button")).toHaveCount(1);
      await page.getByRole("button", { name: "不在项目中工作" }).click();
      await expect(page.locator("textarea")).toHaveValue("");
      await row.getByTitle("项目选项").click();
      await menu.getByText("移除项目").click();
      await expect(row).toHaveCount(0);
      expect(realpathSync(project)).toBeTruthy();
    }
    expect((await import("node:fs")).existsSync(join(dir, "Luban 工作区"))).toBe(false);
  } finally {
    await app.close();
  }
});
test("composer grows from two to eight lines and focuses after project selection", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-composer-"));
  const project = realpathSync(mkdtempSync(join(tmpdir(), "luban-project-")));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    await app.firstWindow();
    await page.goto(await browserTicket(app));
    const editor = page.locator("textarea");
    const workspace = page.locator("button.workspace");
    await page.getByText("新建会话", { exact: true }).click();
    await expect(editor).toBeFocused();
    const measure = () => editor.evaluate(el => {
      const style = getComputedStyle(el);
      const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      return {
        lines: Math.round((el.clientHeight - padding) / parseFloat(style.lineHeight)),
        scroll: el.scrollHeight > el.clientHeight + 1,
      };
    });
    expect(await measure()).toEqual({ lines: 2, scroll: false });
    await page.keyboard.type("draft");
    await app.evaluate((_, folder) => (global.pick = folder), project);
    await workspace.click();
    await page.getByRole("button", { name: "新建项目" }).click();
    await expect(workspace).toHaveAttribute("title", project);
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue("");
    const lines = (n: number) => Array(n).fill("会议纪要").join("\n");
    await editor.fill(lines(6));
    expect(await measure()).toEqual({ lines: 6, scroll: false });
    await editor.fill(lines(12));
    expect(await measure()).toEqual({ lines: 8, scroll: true });
    await editor.fill("整理会议纪要".repeat(10));
    await page.setViewportSize({ width: 320, height: 480 });
    expect((await measure()).lines).toBeGreaterThan(2);
    await editor.clear();
    expect(await measure()).toEqual({ lines: 2, scroll: false });
    await workspace.click();
    await page.getByRole("button", { name: "不在项目中工作" }).click();
    await expect(editor).toHaveValue("draft");
    await expect(editor).toBeFocused();
    await workspace.click();
    await expect(page.getByRole("searchbox")).toBeFocused();
    await page.locator(".projectList button").first().click();
    await expect(workspace).toHaveAttribute("title", project);
    await expect(editor).toBeFocused();
  } finally {
    await app.close();
  }
});

test("composer follows the bottom, preserves reading position and sends only visible attachments", async ({ page }, info) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-scroll-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    await app.firstWindow();
    const messages = Array.from({ length: 24 }, (_, i) => ({
      role: i % 2 ? "Luban" : "你", text: "虚构工作记录" + i,
    }));
    const model = { id: "sample", provider: "demo", model: "demo", vision: true };
    const entry = { id: "example", title: "工作记录", cwd: dir };
    await page.route("**/api/state*", async route => {
      const response = await route.fetch();
      const state = await response.json();
      state.connection = { ...model, choices: [model], configured: true };
      state.history = [entry];
      if (route.request().url().includes("?id="))
        state.view = { ...entry, connectionId: model.id, running: false, messages };
      await route.fulfill({ response, json: state });
    });
    // Use the isolated default folder for this simulated session.
    await page.route("**/api/import", route => {
      const body = route.request().postDataJSON();
      delete body.id;
      return route.continue({ postData: JSON.stringify(body) });
    });
    let sent;
    await page.route("**/api/send", async route => {
      sent = route.request().postDataJSON();
      messages.push({ role: "你", text: sent.text }, { role: "Luban", text: "最新回复" });
      await route.fulfill({ json: { id: entry.id } });
    });
    await page.goto(await browserTicket(app));
    await page.locator(".sessionRow").first().click();
    const editor = page.locator("textarea");
    const article = page.locator("article");
    const gap = () => article.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight);
    await expect(article).toContainText("虚构工作记录23");
    await expect.poll(gap).toBeLessThan(2);
    await editor.fill(Array(8).fill("修改要求").join("\n"));
    await expect.poll(gap).toBeLessThan(2);
    await editor.fill("继续整理");
    const original = realpathSync("tests/fixtures/inventory.png");
    const second = join(dir, "第二张.png");
    writeFileSync(second, Buffer.concat([readFileSync(original), Buffer.from("second")]));
    await chooseMaterial(app, page, [original, second]);
    await expect(page.locator("img.picture")).toHaveCount(2);
    await editor.evaluate((el, data) => {
      const clipboardData = new DataTransfer();
      for (const name of ["第三张.png", "第四张.png"]) {
        clipboardData.items.add(new File([Uint8Array.from(atob(data), c => c.charCodeAt(0)), name], name, { type: "image/png" }));
      }
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    }, readFileSync(original).toString("base64"));
    await expect(page.locator(".filename")).toHaveText(["inventory.png", "第二张.png", "第三张.png", "第四张.png"]);
    await page.getByRole("button", { name: "移除图片 第三张.png" }).click();
    await expect(page.locator("img.picture")).toHaveCount(3);
    await expect.poll(gap).toBeLessThan(2);
    await article.evaluate(el => el.scrollTop = 200);
    const long = "项目会议记录与工作进展说明.md";
    for (const name of [long, "草案.txt"]) {
      writeFileSync(join(dir, name), "# 会议记录\n\n- 评审项目进展\n- 确认分工");
      await chooseMaterial(app, page, join(dir, name));
      await expect(page.locator(".filename").getByText(name)).toBeVisible();
    }
    await expect(editor).toHaveValue("继续整理");
    await page.getByRole("button", { name: "移除 草案.txt" }).click();
    await page.locator(".attachment").first().hover();
    await page.locator(".composer").screenshot({ path: info.outputPath("attachments.png") });
    expect(await article.evaluate(el => el.scrollTop)).toBe(200);
    await editor.press("Enter");
    await expect(article).toContainText("最新回复");
    await expect.poll(gap).toBeLessThan(2);
    await expect(page.locator(".attachment")).toHaveCount(0);
    expect(sent.text).toBe("继续整理");
    expect(sent.materials).toEqual([long]);
    expect(sent.images).toEqual([
      readFileSync(original), readFileSync(second),
      Buffer.concat([readFileSync(original), Buffer.from("第四张.png")]),
    ].map(bytes => ({ mimeType: "image/png", data: bytes.toString("base64") })));
  } finally {
    await app.close();
  }
});

test("message attachments render as read-only cards and open or restore without placeholders", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-msg-att-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    await app.firstWindow();
    const png = readFileSync("tests/fixtures/inventory.png").toString("base64");
    const model = { id: "sample", provider: "demo", model: "demo", vision: true };
    const entry = { id: "example", title: "附件", cwd: dir };
    await page.route("**/api/state*", async (r) => {
      const response = await r.fetch();
      const state = await response.json();
      state.connection = { ...model, choices: [model], configured: true };
      state.history = [entry];
      if (r.request().url().includes("?id="))
        state.view = {
          ...entry,
          connectionId: model.id,
          running: false,
          messages: [
            {
              role: "你",
              text: "对比材料与图片\n\n[Image converted from image/png to image/jpeg.]",
              restoreLength: "对比材料与图片".length,
              completed: true,
              outcome: "已停止。请核对已写文件。",
              attachments: [
                { kind: "file", name: "项目会议记录与工作进展说明.md" },
                { kind: "image", mimeType: "image/png", data: png },
                { kind: "image", mimeType: "image/png", data: png },
              ],
            },
          ],
        };
      await r.fulfill({ response, json: state });
    });
    const opened: object[] = [];
    for (const path of [
      "**/api/material/history-image",
      "**/api/material/history-open",
      "**/api/material/open",
    ])
      await page.route(path, async (r) => {
        opened.push({ path: r.request().url(), body: r.request().postDataJSON() });
        return r.fulfill({ json: {} });
      });
    await page.goto(await browserTicket(app));
    await page.locator(".sessionRow").first().click();
    const cards = page.locator(".messageAttachments .attachment");
    // 正文之后文档在前、图片在后；只读，无移除按钮；无占位或多余提示。
    await expect(page.locator("article")).toContainText("[Image converted from image/png to image/jpeg.]");
    await expect(page.locator(".outcome")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(cards).toHaveCount(3);
    await expect(cards.locator(".filename span").first()).toHaveText(
      "项目会议记录与工作进展说明.md",
    );
    await expect(cards.nth(1).locator("img.picture")).toBeVisible();
    await expect(cards.nth(2).locator("img.picture")).toBeVisible();
    await expect(page.locator(".messageAttachments .detach")).toHaveCount(0);
    await expect(page.locator("article")).not.toContainText("[图片]");
    await expect(page.locator("article small")).toHaveCount(0);
    // 点击打开：文档按会话与文件名交给系统；图片在应用内弹窗预览，不再走系统工具。
    await cards.nth(0).locator("button.preview").click();
    await expect.poll(() => opened.length).toBe(1);
    expect(opened[0]).toEqual({
      path: expect.stringContaining("/api/material/history-open"),
      body: { id: "example", name: "项目会议记录与工作进展说明.md" },
    });
    const lightbox = page.locator("dialog.lightbox");
    await cards.nth(1).locator("button.preview").click();
    await expect(lightbox).toBeVisible();
    await expect(lightbox.locator("img")).toHaveAttribute(
      "src",
      `data:image/png;base64,${png}`,
    );
    await lightbox.getByRole("button", { name: "关闭" }).click();
    await expect(lightbox).toBeHidden();
    // 蒙层外点击同样关闭。
    await cards.nth(2).locator("button.preview").click();
    await expect(lightbox).toBeVisible();
    await page.mouse.click(8, 8);
    await expect(lightbox).toBeHidden();
    expect(opened).toHaveLength(1);
    // 恢复到输入框：正文与材料卡回到输入框，可再次移除发送。
    const editor = page.locator("textarea");
    await page.getByText("恢复到输入框").click();
    await expect(editor).toHaveValue("对比材料与图片");
    await expect(page.locator(".composer .filename span")).toHaveText([
      "项目会议记录与工作进展说明.md",
      "图片1.png",
      "图片2.png",
    ]);
    await page.getByRole("button", { name: "移除 项目会议记录与工作进展说明.md" }).click();
    await expect(page.locator(".composer .attachment")).toHaveCount(2);
  } finally {
    await app.close();
  }
});

test("Web reload restores separate drafts, project and large picture in this tab", async ({
  page,
  context,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-reload-"));
  const project = realpathSync(mkdtempSync(join(tmpdir(), "luban-project-")));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const desk = await app.firstWindow();
    await page.goto(await browserTicket(app));
    const editor = page.locator("textarea");
    const workspace = page.locator("button.workspace");
    await editor.fill("默认草稿");
    await app.evaluate((_, path) => (global.pick = path), project);
    await page.getByText("打开项目", { exact: true }).click();
    await expect(workspace).toHaveAttribute("title", project);
    await expect(editor).toHaveValue("");
    await editor.fill("/goal");
    await editor.press("Enter");
    await expect(page.locator(".goalMarker")).toBeVisible();
    await expect(page.getByRole("button", {name:"发送", exact:true})).toBeDisabled();
    await editor.fill("项目草稿\n第二行");
    // Reload again while the first document is still connecting.
    await page.route("**/api/state", (route) => route.abort(), { times: 1 });
    await page.reload();
    await expect(page.locator("h1")).toContainText("连接失效");
    await page.reload();
    await expect(workspace).toHaveAttribute("title", project);
    await expect(editor).toHaveValue("项目草稿\n第二行");
    await expect(page.locator(".goalMarker")).toBeVisible();
    const image = join(dir, "large.png");
    writeFileSync(image, Buffer.concat([readFileSync("tests/fixtures/inventory.png"), Buffer.alloc(5 * 1024 * 1024)]));
    await chooseMaterial(app, page, [image, realpathSync("tests/fixtures/inventory.png")]);
    await expect(page.locator("img.picture")).toHaveCount(2);
    await page.reload();
    await expect(workspace).toHaveAttribute("title", project);
    await expect(editor).toHaveValue("项目草稿\n第二行");
    await expect(page.locator(".filename")).toHaveText(["large.png", "inventory.png"]);
    await page.getByRole("button", { name: "移除图片 large.png" }).click();
    await expect(page.locator(".filename")).toHaveText("inventory.png");
    await page.getByRole("button", { name: "移除图片" }).click();
    await editor.clear();
    await page.reload();
    await expect(workspace).toHaveAttribute("title", project);
    await expect(editor).toHaveValue("");
    await expect(page.getByRole("button", { name: "移除图片" })).toHaveCount(0);
    await page.getByText("新建会话", { exact: true }).click();
    await expect(page.locator(".goalMarker")).toHaveCount(0);
    await expect(editor).toHaveValue("默认草稿");
    const other = await context.newPage();
    await other.goto(await browserTicket(app));
    await expect(other.locator("textarea")).toHaveValue("");
    await page.locator(".recent").getByTitle("新建会话").click();
    await expect(workspace).toHaveAttribute("title", project);
    await editor.fill("旧项目内容");
    await desk.locator(".recent").getByTitle("项目选项").click();
    await desk.getByText("移除项目").click();
    await expect(page.locator(".recent")).toHaveCount(0);
    await page.reload();
    await expect(
      page.getByText("原项目不可用，请重新选择项目。"),
    ).toBeVisible();
    await expect(workspace).toHaveText("选择项目");
    await expect(editor).toHaveValue("默认草稿");
  } finally {
    await app.close();
  }
});

test("Web reload reconciles an accepted send without replaying its draft", async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-receipt-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const desk = await app.firstWindow();
    await desk.getByText("连接模型").click();
    await desk.getByLabel("API Key").fill("controlled-only");
    await selectRemote(desk);
    await desk.locator(".modelForm button[type=submit]").click();
    await page.goto(await browserTicket(app));
    const editor = page.locator("textarea");
    let sent = 0;
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/send", async (route) => {
      const response = await route.fetch();
      expect(response.ok()).toBeTruthy();
      sent++;
      await held;
      await route.abort();
    });
    await page.route("**/api/send", route=>route.fulfill({status:400,json:{error:"未受理"}}),{times:1});
    await editor.fill("/goal");
    await editor.press("Enter");
    await editor.fill("虚构会议");
    await page.getByRole("button", { name: "发送" }).click();
    await expect(editor).toBeEnabled();
    await expect(editor).toHaveValue("虚构会议");
    await expect(page.locator(".goalMarker")).toBeVisible();
    await page.locator(".goalMarker").click();
    await editor.fill("虚构会议");
    await page.getByRole("button", { name: "发送" }).click();
    await expect.poll(() => sent).toBe(1);
    // The receipt succeeds, but the session cannot load until the next reload.
    await page.route("**/api/state?id=*", (route) => route.abort());
    await page.reload();
    release();
    await expect(page.locator("h1")).toContainText("读取失败");
    await page.unroute("**/api/state?id=*");
    await page.reload();
    await expect(page.getByText("纪要已生成")).toBeVisible();
    await expect(editor).toHaveValue("");
    await editor.fill("会话草稿");
    await page.reload();
    await expect(editor).toHaveValue("会话草稿");
    await page.getByText("新建会话", { exact: true }).click();
    await expect(editor).toHaveValue("");
    expect(sent).toBe(1);
  } finally {
    await app.close();
  }
});

test("parallel project sessions complete independently and retain drafts across reconnect", async ({ page: web }) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-")),
    project = mkdtempSync(join(tmpdir(), "harbor-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const desktop = await app.firstWindow();
    await app.evaluate((_, p) => (global.pick = p), project);
    await desktop.locator("aside").getByText("打开项目").click();
    await desktop.getByText("连接模型").click();
    await desktop.getByLabel("API Key").fill("controlled-only");
    await selectRemote(desktop);
    await desktop.locator(".modelForm button[type=submit]").click();
    await desktop.locator("textarea").fill("整理会议");
    await desktop.getByRole("button", { name: "发送" }).click();
    await expect(desktop.getByText("纪要已生成")).toBeVisible();
    await desktop.locator("textarea").fill("保持运行");
    await desktop.getByRole("button", { name: "发送" }).click();
    await expect(desktop.getByRole("button", {name:"停止", exact:true})).toBeVisible();
    await web.goto(await browserTicket(app));
    await web.locator(".recent").first().getByTitle("新建会话").click();
    await web.locator("textarea").fill("保留这一项");
    await web.getByRole("button", { name: "发送" }).click();
    await expect(web.getByText("命令已完成")).toBeVisible();
    expect(readFileSync(join(project, "result.txt"), "utf8").trim()).toBe("ok");
    await expect(desktop.getByRole("button", {name:"停止", exact:true})).toBeVisible();
    await web.locator(".recent").first().getByTitle("新建会话").click();
    await web.locator("textarea").fill("另一份草稿");
    await web.locator("aside").getByText("整理会议").first().click();
    await expect(web.getByRole("button", {name:"停止", exact:true})).toBeVisible();
    await web.locator("textarea").fill("运行时保留");
    await web.context().setOffline(true);
    try {
      await desktop.getByRole("button", {name:"停止", exact:true}).click();
      await expect(desktop.getByRole("button", {name:"发送",exact:true})).toBeVisible();
    } finally {
      await web.context().setOffline(false);
    }
    await expect(web.locator("textarea")).toHaveValue(/运行时保留/);
    await web.locator(".recent").first().getByTitle("新建会话").click();
    await expect(web.locator("textarea")).toHaveValue("另一份草稿");
  } finally {
    await app.close();
  }
});
test("lost receipt, SSE recovery, window close and Host crash never replay", async ({ page: web }) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const desktop = await app.firstWindow();
    await desktop.getByText("连接模型").click();
    await desktop.getByLabel("API Key").fill("controlled-only");
    await selectRemote(desktop);
    await desktop.locator(".modelForm button[type=submit]").click();
    await expect(desktop.locator('button.model[title*="仅本次"]')).toBeVisible();
    let count = 0,
      events = 0;
    web.on("request", (r) => {
      if (r.url().endsWith("/api/send")) count++;
      if (r.url().endsWith("/api/events")) events++;
    });
    await web.route("**/api/events", (r) => r.abort(), { times: 1 });
    await web.goto(await browserTicket(app));
    await expect.poll(() => events).toBeGreaterThan(1);
    await web.route(
      "**/api/send",
      async (route) => {
        await route.fetch();
        await route.abort();
      },
      { times: 1 },
    );
    const nextTheme = await web.evaluate(() =>
      document.documentElement.dataset.theme === "light" ? "dark" : "light",
    );
    await web.getByRole("button", { name: /色主题/ }).click();
    await expect(desktop.locator("html")).toHaveAttribute("data-theme", nextTheme);
    await web.locator("textarea").fill("虚构会议");
    await web.getByRole("button", { name: "发送" }).click();
    await expect(web.getByText("纪要已生成")).toBeVisible();
    await web.getByText("新建会话").click();
    await expect(web.locator("textarea")).toHaveValue("");
    await web.locator("nav button").first().click();
    await expect(web.getByText("纪要已生成")).toBeVisible();
    await web.reload();
    await expect(web.getByText("纪要已生成")).toBeVisible();
    expect(count).toBe(1);
    await web.locator("textarea").fill("保持运行");
    await web.getByRole("button", { name: "发送" }).click();
    await expect(web.getByRole("button", {name:"停止", exact:true})).toBeVisible();
    const snapshot = await web.evaluate(async () =>
      (
        await fetch("/api/state?id=" + sessionStorage.current, {
          headers: { Authorization: "Bearer " + sessionStorage.token },
        })
      ).json(),
    );
    await desktop.close();
    await web.reload();
    await expect(web.getByRole("button", {name:"停止", exact:true})).toBeVisible();
    expect(count).toBe(2);
    const next = app.waitForEvent("window");
    const recoveryFile = join(dir, "offline.json");
    await app.evaluate(({ dialog }, file) => {
      const previous = dialog.showMessageBoxSync;
      let exported = false;
      dialog.showMessageBoxSync = (opts) => {
        if (opts.type === "error" && !exported) {
          exported = true;
          global.recoveryPreview = opts.detail;
          return 2;
        }
        return previous(opts);
      };
      dialog.showSaveDialogSync = () => file;
      global.host.kill();
    }, recoveryFile);
    const recovered = await next;
    const offline = readFileSync(recoveryFile, "utf8");
    expect(await app.evaluate(() => global.recoveryPreview)).toContain(offline);
    expect(JSON.parse(offline)).toMatchObject({ 本机服务: "已停止", 错误分类: "意外退出" });
    for (const secret of [dir, "controlled-only", "虚构会议", "会议纪要.md"]) {
      expect(offline).not.toContain(secret);
    }
    await expect(recovered.locator("html")).toHaveAttribute("data-theme", nextTheme);
    await recovered.locator("nav button").first().click();
    await expect(recovered.getByText(/上次运行中断/)).toBeVisible();
    expect(readFileSync(join(snapshot.view.cwd, "会议纪要.md"), "utf8")).toBe("绿组待确认");
    if (new URL(web.url()).port === "16888") {
      await expect(web.getByText(/上次运行中断/)).toBeVisible();
      await expect(web.getByText(/连接中断|读取失败/)).toHaveCount(0);
    } else {
      await expect(web.getByText(/连接中断/)).toBeVisible();
    }
    expect(count).toBe(2);
  } finally {
    await app.close();
  }
});
test("quit can return or stop active work without deleting files", async () => {
  const dir = mkdtempSync(join(tmpdir(), "luban-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const page = await app.firstWindow();
    await page.getByText("连接模型").click();
    await page.getByLabel("API Key").fill("controlled-only");
    await selectRemote(page);
    await page.locator(".modelForm button[type=submit]").click();
    const input = page.locator("textarea");
    await input.fill("虚构纪要");
    await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await input.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
    await input.dispatchEvent("keydown", { key: "Enter", repeat: true });
    await input.press("Shift+Enter");
    await expect(input).toHaveValue("虚构纪要\n");
    await input.press("Backspace");
    await input.press("Enter");
    await expect(page.getByText("纪要已生成")).toBeVisible();
    await page.locator("textarea").fill("保持运行");
    await page.getByRole("button", { name: "发送" }).click();
    await expect(page.getByRole("button", {name:"停止", exact:true})).toBeVisible();
    await app.evaluate(({ app }) => {
      global.quitChoice = 0;
      app.quit();
    });
    expect(await app.evaluate(() => global.promptText)).toContain("运行");
    await expect(page.getByRole("button", {name:"停止", exact:true})).toBeVisible();
    const closed = app.waitForEvent("close");
    await app.evaluate(({ Menu }) => {
      global.quitChoice = 1;
      Menu.getApplicationMenu()!.items[0].submenu!.items[2].click();
    });
    await closed;
  } finally {
    await app.close().catch(() => {});
  }
  const [item] = JSON.parse(readFileSync(join(dir, "history.json"), "utf8"));
  expect(item.interrupted).toBe(false);
  expect(readFileSync(join(item.cwd, "会议纪要.md"), "utf8")).toBe("绿组待确认");
});
test("Escape closes open menus first and stops a running session on the next press", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const desktop = await app.firstWindow();
    await desktop.getByText("连接模型").click();
    await desktop.getByLabel("API Key").fill("controlled-only");
    await selectRemote(desktop);
    await desktop.locator(".modelForm button[type=submit]").click();
    await desktop.locator("textarea").fill("保持运行");
    await desktop.getByRole("button", { name: "发送" }).click();
    await expect(desktop.getByRole("button", {name:"停止", exact:true})).toBeVisible();
    await page.goto(await browserTicket(app));
    const stop = page.getByRole("button", {name:"停止", exact:true});
    await expect(stop).toBeVisible();
    // 切到新会话页（无运行中会话）按 Esc 不影响正在运行的会话
    await page.getByText("新建会话", { exact: true }).click();
    await page.keyboard.press("Escape");
    await page.locator("nav button").first().click();
    await expect(stop).toBeVisible();
    await page.locator("textarea").fill("/");
    await expect(page.getByRole("listbox")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect(stop).toBeVisible();
    await page.locator("textarea").fill("保留这条补充");
    await page.getByRole("button", { name: "完成后发送" }).click();
    await expect(page.locator(".queued")).toContainText("保留这条补充");
    await expect(desktop.locator(".queued")).toContainText("保留这条补充");
    await expect(page.locator("section > strong")).toHaveCount(0);
    await page.locator("textarea").fill("原草稿");
    await page.keyboard.press("Escape");
    await expect(stop).toBeHidden();
    await expect(page.getByRole("button", { name: "发送", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "恢复未处理的补充" }).click();
    await expect(page.locator("textarea")).toHaveValue("原草稿\n保留这条补充");
    await expect(page.locator(".queued")).toHaveCount(0);
    await expect(page.locator("textarea")).toBeFocused();
    await page.reload();
    await expect(page.locator("textarea")).toHaveValue("原草稿\n保留这条补充");
    await expect(page.locator(".queued")).toHaveCount(0);
  } finally {
    await app.close();
  }
});
test("selected and pasted screenshots stay local for a text model", async () => {
  const dir = mkdtempSync(join(tmpdir(), "luban-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const page = await app.firstWindow();
    await page.getByText("连接模型").click();
    await page.getByLabel("API Key").fill("controlled-only");
    await selectRemote(page, "deepseek-v4-pro");
    await page.locator(".modelForm button[type=submit]").click();
    await page.locator("textarea").fill("描述截图");
    await chooseMaterial(app, page, realpathSync("tests/fixtures/inventory.png"));
    const send = page.getByRole("button", { name: "发送" });
    await expect(send).toBeDisabled();
    await expect(page.getByText(/当前模型不支持图片/)).toBeVisible();
    // 图片预览不再切出应用，改为应用内弹窗。
    const lightbox = page.locator("dialog.lightbox");
    await page.getByRole("button", { name: "打开 inventory.png" }).click();
    await expect(lightbox).toBeVisible();
    await expect(lightbox.locator("img")).toHaveAttribute(
      "src",
      /^data:image\/png;base64,/,
    );
    await lightbox.getByRole("button", { name: "关闭" }).click();
    await expect(lightbox).toBeHidden();
    await expect.poll(() => app.evaluate(() => global.opened)).toBe(undefined);
    await page.getByRole("button", { name: "移除图片" }).click();
    await expect(send).toBeEnabled();
    await page.locator("textarea").evaluate((el, data) => {
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], "截图.png", { type: "image/png" }));
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    }, readFileSync("tests/fixtures/inventory.png").toString("base64"));
    await page.getByRole("button", { name: "打开 截图.png" }).click();
    await expect(lightbox.locator("img")).toBeVisible();
    // 蒙层外点击关闭；全程未调用系统工具，图片保持本地。
    await page.mouse.click(8, 8);
    await expect(lightbox).toBeHidden();
    expect(await app.evaluate(() => global.opened)).toBe(undefined);
    await expect(send).toBeDisabled();
    await expect(page.locator("textarea")).toHaveValue("描述截图");
    await page.getByRole("button", { name: "移除图片" }).click();
    await expect(send).toBeEnabled();
  } finally {
    await app.close();
  }
});
test("switching connections preserves drafts and history, including after removal", async ({ page }) => {
  await checkConnections(page);
});
test("desktop native connection removal confirmation", { tag: "@foreground" }, async () => {
  await checkConnections();
});

async function checkConnections(web?: Page) {
  const dir = mkdtempSync(join(tmpdir(), "luban-"));
  const app = await _electron.launch({
    args: [
      "tests/fixtures/desktop.cjs",
      "--user-data-dir=" + dir,
      ...(web ? [] : ["--luban-visible-test"]),
    ],
  });
  try {
    const desktop = await app.firstWindow();
    // Electron's native confirm needs a visible parent. Exercise the same
    // confirmation in headless Chrome during routine regression.
    if (web) await web.goto(await browserTicket(app));
    const page = web ?? desktop;
    const settings = page.getByRole("button", { name: "设置", exact: true });
    const draft = page.locator("textarea");
    async function add(token: string, additional = false) {
      await settings.click();
      if (additional) await page.getByText("添加模型服务").click();
      await page.getByLabel("API Key").fill(token);
      await selectRemote(page);
      await page.locator(".modelForm button[type=submit]").click();
      await expect(draft).toBeVisible();
    }
    await add("first-fiction");
    const model = page.locator("button.model");
    const thinking = page.getByRole("slider", { name: "推理等级" });
    await draft.fill("保留草稿");
    await model.click();
    await expect(thinking).toHaveAttribute("aria-valuetext", "高");
    await expect(page.getByRole("button", { name: "恢复默认推理等级" })).toBeDisabled();
    await thinking.press("ArrowLeft");
    await expect(model).toContainText("低");
    await page.keyboard.press("Escape");
    await model.click();
    await expect(thinking).toHaveAttribute("aria-valuetext", "低");
    await page.getByRole("button",{name: "恢复默认推理等级"}).click();
    await expect(model).toContainText("高");
    await expect(page.getByRole("button", { name: "恢复默认推理等级" })).toBeDisabled();
    await expect(draft).toHaveValue("保留草稿");
    await page.keyboard.press("Escape");
    await draft.fill("写入纪要");
    await page.getByRole("button", { name: "发送" }).click();
    await expect(page.getByText("纪要已生成")).toBeVisible();
    await draft.fill("保留的要求");
    await add("second-fiction", true);
    await expect(page.getByText(/发送会将历史/)).toBeVisible();
    await page.getByText("取消切换").click();
    await expect(draft).toHaveValue("保留的要求");
    await settings.click();
    await page.getByRole("button", { name: "展开此连接的模型" }).click();
    await page.getByRole("button", { name: "更多操作" }).click();
    await page.getByRole("menuitem", { name: "设为默认" }).click();
    await expect(draft).toBeVisible();
    await settings.click();
    page.once("dialog", (d) => d.accept());
    await page.getByText("清除连接").first().click();
    await expect(page.getByText(/重选连接/)).toBeVisible();
    await expect(page.getByText("纪要已生成")).toBeVisible();
    await settings.click();
    await page.getByRole("button", { name: "本次使用", exact: true }).click();
    if (web) {
      await expect(page.getByText(/发送会将历史/)).toBeVisible();
      await page.reload();
    }
    await expect(page.getByText(/发送会将历史/)).toBeVisible();
    await expect(draft).toHaveValue("保留的要求");
    await page.getByText("新建空白会话").click();
    await expect(page.locator(".intro h2")).toBeVisible();
    await expect(draft).toHaveValue("");
    await expect(page.locator("nav button")).toHaveCount(1);
  } finally {
    await app.close();
  }
}
test("new session selectors and responsive layout in both themes", async ({ page: web }, testInfo) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-layout-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const desk = await app.firstWindow();
    await expect(desk.locator(".intro")).toBeVisible();
    await expect(desk.getByRole("button", { name: "连接模型" })).toHaveCount(1);
    await expect(desk.getByRole("button", { name: "发送" })).toBeDisabled();
    await desk.screenshot({ path: testInfo.outputPath("first.png") });
    if (process.platform === "darwin" || process.platform === "win32") {
      await expect(desk.locator("html")).toHaveAttribute("data-frame", process.platform);
      const height = await desk.evaluate(() => window.innerHeight);
      const pane = desk.locator("main > section");
      await expect.poll(() => pane.boundingBox()).toMatchObject({ y: 0, height });
      const hide = desk.getByRole("button", { name: "收起侧栏" });
      const toggle = await hide.boundingBox();
      if (process.platform === "darwin") expect(toggle!.x).toBeGreaterThan(76);
      await hide.click();
      await expect.poll(() => pane.boundingBox()).toMatchObject({ x: 0, y: 0, height });
      await desk.getByRole("button", { name: "展开侧栏" }).click();
      await desk.getByRole("button", { name: "设置", exact: true }).click();
      await desk.getByRole("button", { name: "返回应用" }).click();
    }
    const name = "虚构云桥综合办公自动化项目".repeat(5);
    const long = "云桥演练模型".repeat(10);
    let showUsage = false,
      running = false;
    await web.route("**/api/folder", (route) =>
      route.fulfill({ json: { id: "sample", cwd: "/fiction/" + name } }),
    );
    await web.route("**/api/state*", async (route) => {
      const response = await route.fetch(),
        s = await response.json();
      const first = {
        id: "demo1",
        ...(running ? {levels: ["off", "medium", "high"], thinking: "medium"} : {}),
        api: "openai-responses",
        provider: long,
        model: "model-" + "x".repeat(120),
        host: "demo.invalid",
      };
      s.connection = {
        ...first,
        configured: true,
        persistent: true,
        choices: [first, { ...first, id: "demo2", provider: "短模型" }],
      };
      s.projects = [
        { id: "sample", cwd: "/fiction/" + name },
        ...Array.from({ length: 30 }, (_, i) => ({
          id: String(i),
          cwd: "/fiction/demo-" + i,
        })),
      ];
      if (showUsage) s.view = {
        id: "demo", title: "用量演练", cwd: s.projects[0].cwd,
        connectionId: first.id, messages: [], running,
        activity: running ? "正在生成回复" : undefined,
        usage: running ? undefined : { context: 62000, window: 258000, total: 90000, cost: 0.12 },
      };
      await route.fulfill({ response, json: s });
    });
    await web.goto(await browserTicket(app));
    const workspace = web.locator("button.workspace"),
      model = web.locator("button.model");
    await workspace.click();
    const list = web.locator(".projectList");
    expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight && el.clientHeight > 0)).toBe(
      true,
    );
    await list.locator("button").last().scrollIntoViewIfNeeded();
    await expect(web.getByRole("button", { name: "新建项目" })).toBeInViewport();
    await web.locator(".choices:popover-open button").filter({ hasText: name }).click();
    await expect(web.locator(".projectName")).toHaveText(name);
    await web.locator("textarea").fill("虚构演练");
    await expect(web.getByText(/将发送至/)).toHaveCount(0);
    await expect(model).toHaveAttribute("title", /demo\.invalid/);
    await web.locator("textarea").clear();
    for (const theme of ["dark", "light"]) {
      await web.setViewportSize({ width: 1120, height: 780 });
      if ((await web.locator("html").getAttribute("data-theme")) !== theme)
        await web.getByRole("button", { name: /色主题/ }).click();
      await expect(web.locator("html")).toHaveAttribute("data-theme", theme);
      const toggle = web.getByRole("button", { name: theme === "light" ? "深色主题" : "浅色主题" });
      await expect(toggle).toHaveText("");
      await expect(toggle.locator("svg")).toBeVisible();
      const icon = (await toggle.boundingBox())!;
      const settings = (await web.getByRole("button", { name: "设置", exact: true }).boundingBox())!;
      expect(icon.x).toBeGreaterThanOrEqual(settings.x + settings.width);
      expect(icon.y + icon.height / 2).toBeCloseTo(settings.y + settings.height / 2);
      for (const [width, height] of [
        [1512, 900],
        [1120, 780],
        [720, 550],
        [390, 640],
        [320, 480],
      ]) {
        await web.setViewportSize({ width, height });
        await expect(web.locator("main")).toHaveClass(width <= 680 ? "collapsed" : "");
        await expect(web.getByLabel("选用技能")).toHaveCount(0);
        await expect(web.locator('.toolbar > button[aria-label="材料与指令"]:first-child + .workspaceSlot')).toBeVisible();
        await expect(workspace).toHaveAttribute("title", "/fiction/" + name);
        expect(await workspace.locator("span").evaluate((el) =>
          el.clientWidth > 0 && el.scrollWidth > el.clientWidth &&
          getComputedStyle(el).textOverflow === "ellipsis",
        )).toBe(true);
        const overflow = await web.evaluate(() =>
          ["body", "footer", ".toolbar", ".home", ".workspaceSlot"].filter((q) => {
            const el = document.querySelector(q)!;
            return el.scrollWidth > el.clientWidth + 1;
          }),
        );
        expect(overflow).toEqual([]);
        const send = await web.getByRole("button", { name: "发送" }).boundingBox();
        expect(send!.x + send!.width).toBeLessThanOrEqual(width);
        expect(send!.y + send!.height).toBeLessThan(height);
        await web.screenshot({
          path: testInfo.outputPath(theme + width + ".png"),
        });
        await model.click();
        const menu = web.locator(".choices:popover-open");
        await expect(menu).toBeVisible();
        const bounds = await menu.boundingBox();
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
        expect(bounds!.y).toBeGreaterThanOrEqual(0);
        await web.keyboard.press("Escape");
      }
    }
    await model.click();
    await web.getByRole("button", { name: /短模型/ }).click();
    await expect(model).toHaveText("短模型");
    await expect(web.locator(".choices:popover-open")).toHaveCount(0);
    showUsage = true;
    await web.reload();
    const meter = web.getByRole("button", { name: "上下文用量" });
    const tip = web.locator("#contextDetails");
    await expect(meter).toBeVisible();
    await expect(tip).toBeHidden();
    for (const width of [1120, 320]) {
      await web.setViewportSize({ width, height: 680 });
      await meter.hover();
      await expect(tip).toContainText("24% 已用");
      await expect(tip).toContainText("剩余 76%");
      await tip.screenshot({ path: testInfo.outputPath("meter-" + width + ".png") });
      await expect(tip).toContainText("90,000 Token");
      await expect(tip).toBeInViewport({ ratio: 1 });
      const t = (await tip.boundingBox())!, m = (await meter.boundingBox())!;
      expect(Math.abs(t.y + t.height + 5 - m.y)).toBeLessThan(1);
      expect(m.x + m.width).toBeLessThanOrEqual((await model.boundingBox())!.x);
      await web.mouse.move(0, 0);
      await expect(tip).toBeHidden();
    }
    await web.getByLabel("会话选项").click();
    await expect(web.getByText("压缩上下文")).toBeEnabled();
    await expect(web.locator(".sessionMenu")).toBeInViewport({ ratio: 1 });
    await web.locator(".sessionMenu").screenshot({ path: testInfo.outputPath("menu.png") });
    await web.getByText("重命名", { exact: true }).click();
    await web.getByRole("dialog").screenshot({ path: testInfo.outputPath("rename.png") });
    await web.keyboard.press("Escape");
    await expect(web.getByRole("dialog")).toHaveCount(0);
    running = true;
    await web.reload();
    await expect(meter).toBeVisible();
    await expect(web.locator(".runStatus")).toContainText("正在生成回复");
    await expect(web.getByRole("button", { name: "停止", exact: true })).toBeInViewport({ ratio: 1 });
    expect(await web.locator(".toolbar").evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect(tip).toBeHidden();
    await meter.focus();
    await expect(tip).toBeVisible();
    await expect(tip).toContainText("正在生成回复");
    await expect(tip).toContainText("暂无上下文用量数据");
    await model.click();
    await expect(web.getByRole("slider")).toHaveAttribute("aria-valuetext", "中");
    await expect(web.getByRole("button",{name: "切换模型", exact: true})).toBeDisabled();
    await web.keyboard.press("Escape");
    await expect(tip).not.toContainText("%");
    await meter.press("Escape");
    await expect(tip).toBeHidden();
  } finally {
    await web.unrouteAll({ behavior: "wait" });
    await web.close();
    await app.close();
  }
});

test("settings navigation, custom models and responsive panels", async ({ page }, testInfo) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-settings-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    await app.firstWindow();
    await page.setViewportSize({ width: 1120, height: 780 });
    await page.route("**/api/state*", async r => {
      const response = await r.fetch();
      await r.fulfill({ response, json: { ...await response.json(), cli: "/sample/bin/luban-cli" } });
    });
    await page.goto(await browserTicket(app));
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await page.locator("textarea").fill("虚构的草稿");
    await button("设置").click();
    await expect(page.getByText("发送至 api.deepseek.com")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("catalog.png") });
    await page.getByLabel("API Key").fill("demo");
    await page.getByRole("combobox", { name: "服务商" }).selectOption("openai");
    await expect(page.getByLabel("API Key")).toHaveValue("");
    await button("自定义 API").click();
    await page.getByLabel("协议").selectOption("openai-responses");
    await page.getByLabel("显示名").fill("示例连接");
    await button("手动添加模型").click();
    await page.getByLabel("模型 ID").fill("discard");
    await button("取消手动添加").click();
    await expect(page.getByLabel("模型 ID")).toHaveCount(0);
    await expect(page.getByLabel("显示名")).toHaveValue("示例连接");
    await button("手动添加模型").click();
    await expect(page.getByLabel("模型 ID")).toHaveValue("");
    await page.getByLabel("模型 ID").press("Escape");
    await button("手动添加模型").click();
    await page.getByLabel("模型 ID").fill("fiction");
    await button("添加").click();
    await page.getByText("高级设置").click();
    await page.getByLabel("工具调用").selectOption("no");
    await button("保存").scrollIntoViewIfNeeded();
    await expect(button("保存")).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: testInfo.outputPath("custom.png") });
    await button("外观").click();
    await button("深色").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.screenshot({ path: testInfo.outputPath("theme.png") });
    for (const width of [720, 390, 320]) {
      await page.setViewportSize({ width, height: 550 });
      for (const tab of ["外观", "工作区", "技能", "命令行", "关于与诊断", "模型"]) {
        await button(tab).click();
        await expect(page.getByRole("heading", { name: tab, exact: true })).toBeVisible();
        if (tab === "模型") {
          await button("自定义 API").click();
          await page.screenshot({
            path: testInfo.outputPath("custom-" + width + ".png"),
          });
        }
        expect(await page.locator(".prefScroll").evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(
          0,
        );
      }
    }
    await button("取消").click();
    await expect(page.locator("textarea")).toHaveValue("虚构的草稿");
    await page.setViewportSize({ width: 1120, height: 780 });
    await button("连接模型").click();
    await page.getByLabel("API Key").fill("controlled-only");
    await selectRemote(page);
    await button("保存").click();
    await button("设置").click();
    await expect(page.locator(".connectionMeta span")).toHaveText("仅本次");
    await page.screenshot({ path: testInfo.outputPath("connected.png") });
    await button("添加模型服务").click();
    await button("取消").click();
    await expect(button("添加模型服务")).toBeVisible();
    await page.route("**/api/enable-cli", r => r.fulfill({ json: { path: "/sample/bin/luban" } }));
    await button("命令行").click();
    await page.getByRole("button", { name: /启用命令行入口/ }).click();
    await expect(page.locator(".prefRow")).toContainText("/sample/bin/luban");
    await button("返回应用").click();
    await expect(page.locator("textarea")).toHaveValue("虚构的草稿");
    await expect(page.getByText(/sample\/bin\/luban/)).toHaveCount(0);
    await page.route("**/api/folder", r => r.fulfill({ status: 400, json: { message: "无法打开示例目录" } }));
    const top = (await page.locator("textarea").boundingBox())!.y;
    await button("打开项目").click();
    await expect(page.locator(".feedback")).toHaveText("无法打开示例目录");
    expect((await page.locator("textarea").boundingBox())!.y).toBe(top);
    await expect(page.locator(".feedback")).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test("one key enables multiple remote models and routes workbench requests", async ({
  page,
}, testInfo) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-models-"));
  const app = await _electron.launch({ args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir] });
  try {
    await app.firstWindow();
    await page.setViewportSize({ width: 1120, height: 780 });
    await page.goto(await browserTicket(app));
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("连接模型").click();
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    await page.getByLabel("API Key").fill("controlled-only");
    await button("获取可用模型").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.locator(":checked")).toHaveCount(3);
    await page.screenshot({ path: testInfo.outputPath("model-picker.png") });
    await button("取消全选").click();
    await expect(dialog.locator(":checked")).toHaveCount(0);
    await button("全选").click();
    await dialog.getByRole("searchbox").fill("V4");
    await expect(dialog.getByRole("checkbox")).toHaveCount(1);
    await dialog.getByRole("checkbox").uncheck();
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.getByText("已选 2 / 3")).toBeVisible();
    await page.locator(".modelSummary").click();
    await expect(dialog.locator(":checked")).toHaveCount(2);
    await button("全选").click();
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    await expect(page.getByText("已选 2 / 3")).toBeVisible();
    await page.getByLabel("默认模型").selectOption("fiction-chat-new");
    await page.screenshot({ path: testInfo.outputPath("choose.png") });
    await button("保存").click();
    const picker = page.locator("button.model");
    await expect(picker).toContainText("fiction-chat-new");
    const titleFrames = page.evaluate(() => new Promise<string[]>((resolve) => {
      const seen = new Set<string>();
      const observer = new MutationObserver(() => {
        const heading = document.querySelector("section > header > span")?.textContent;
        const row = document.querySelector(".sessionRow[aria-current=page] .sessionName")?.textContent;
        if (!heading || heading !== row || !"模型连接核对".startsWith(heading)) return;
        seen.add(heading);
        if (heading === "模型连接核对") {
          observer.disconnect();
          resolve([...seen]);
        }
      });
      observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    }));
    await page.locator("textarea").fill("验证当前模型");
    await button("发送").click();
    await expect(page.locator("article")).toContainText("当前模型 fiction-chat-new");
    await expect(page.locator("section > header > span").first()).toHaveText("模型连接核对");
    await expect(page.locator(".sessionRow[aria-current=page] .sessionName").first()).toHaveText("模型连接核对");
    expect((await titleFrames).length).toBeGreaterThan(2);
    await picker.click();
    await page.locator(".choices:popover-open button").filter({ hasText: "DeepSeek Flash" }).click();
    await page.locator("textarea").fill("验证当前模型");
    await button("发送").click();
    await expect(page.locator("article")).toContainText("当前模型 deepseek-flash");
    await expect(page.locator("section > header > span").first()).toHaveText("模型连接核对");
    await expect(page.locator(".sessionRow[aria-current=page] .sessionName").first()).toHaveText("模型连接核对");
    await button("设置").click();
    await expect(page.locator(".accountPanel")).toHaveCount(1);
    await expect(page.locator(".accountModel")).toHaveCount(2);
    await expect(page.getByLabel(/推理等级/)).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("saved.png") });
    await button("管理模型").click();
    await expect(page.getByLabel("API Key")).toHaveCount(0);
    await button("获取可用模型").click();
    await expect(dialog.locator(":checked")).toHaveCount(3);
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await button("保存").click();
    await expect(picker).toBeVisible();
    await picker.click();
    await expect(page.getByRole("slider")).toHaveCount(0);
    await page.locator(".choices:popover-open button").filter({ hasText: "DeepSeek Flash" }).click();
    await picker.click();
    const slider = page.getByRole("slider", { name: "推理等级" });
    await expect(slider).toBeVisible();
    const box = (await slider.boundingBox())!;
    const saves: string[] = [];
    page.on("request", req => {
      if (req.url().endsWith("/api/model")) saves.push(req.postDataJSON().thinking);
    });
    await page.mouse.move(box.x + box.width * 0.66, box.y + 14);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 3, box.y + 14, { steps: 10 });
    await page.mouse.up();
    await expect(picker).toContainText("低");
    expect(saves).toEqual(["low"]);
    await expect(page.locator(".effortMarks .selected")).toHaveText("低");
    await expect(slider).toHaveAttribute("aria-valuetext", "低");
    await page.locator(".choices:popover-open").screenshot({ path: testInfo.outputPath("effort.png") });
    await button("切换模型").click();
    await expect(page.locator(".choices:popover-open button[aria-pressed]")).toHaveCount(3);
    await page.locator(".choices:popover-open button").filter({ hasText: "DeepSeek v4-pro" }).click();
    await expect(picker).toContainText("高");
    await picker.click();
    await button("切换模型").click();
    await page.locator(".choices:popover-open button").filter({ hasText: "DeepSeek Flash" }).click();
    await expect(picker).toContainText("低");
    await page.getByRole("button", { name: /色主题/ }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.setViewportSize({width: 320, height: 540});
    await picker.click();
    await expect(slider).toBeInViewport({ ratio: 1 });
    await page.screenshot({path:testInfo.outputPath("effort-narrow.png")});
    const last = page.locator(".effortMarks span").last();
    const mark = (await last.boundingBox())!;
    await page.mouse.click(mark.x, mark.y + mark.height / 2);
    await expect(slider).toHaveAttribute("aria-valuetext", await last.innerText());
    await expect(picker).toContainText(await last.innerText());
  } finally {
    await app.close();
  }
});

test("long model list scrolls independently and keeps pending selection local", async ({
  page,
}, testInfo) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-many-models-"));
  const app = await _electron.launch({ args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir] });
  try {
    await app.firstWindow();
    await page.route("**/api/models", (route) =>
      route.fulfill({
        json: Array.from({ length: 52 }, (_, i) => ({ id: "fiction-chat-" + i })),
      }),
    );
    await page.goto(await browserTicket(app));
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("连接模型").click();
    await page.getByLabel("API Key").fill("demo");
    await button("获取可用模型").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.locator(":checked")).toHaveCount(52);
    await page.screenshot({ path: testInfo.outputPath("all.png") });
    await page.setViewportSize({ width: 320, height: 480 });
    await dialog.getByRole("checkbox").last().scrollIntoViewIfNeeded();
    await expect(button("取消全选")).toBeInViewport();
    await expect(dialog.getByRole("button", { name: "保存", exact: true })).toBeInViewport();
    await button("取消全选").click();
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await expect(button("保存")).toBeDisabled();
    await page.locator(".modelSummary").click();
    await button("全选").click();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("已选 0 / 52")).toBeVisible();
    await page.locator(".modelSummary").click();
    await button("全选").click();
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.getByText("已选 52 / 52")).toBeVisible();
    await button("保存").click();
    await expect(page.locator("button.model")).toContainText("fiction-chat-0");
    await page.locator("button.model").click();
    await expect(page.locator(".choices:popover-open button[aria-pressed]")).toHaveCount(52);
  } finally {
    await app.close();
  }
});

test("sidebar groups projects and pages recent sessions independently", async ({ page }, testInfo) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-sidebar-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    await app.firstWindow();
    await page.route("**/api/state*", async route => {
      const response = await route.fetch();
      const state = await response.json();
      state.projects = [
        { id: "a", cwd: "/fiction/山海工作室" },
        { id: "b", cwd: "/fiction/春日画册" },
        { id: "c", cwd: "/fiction/资料库" },
      ];
      state.history = Array.from({ length: 27 }, (_, i) => ({
        id: String(i),
        title: i === 0 ? "无项目会话" : (i % 3 ? "策划方案 " : "封面设计 ") + i,
        cwd: i === 0 ? "/fiction/default" : state.projects[i % 3 ? 0 : 1].cwd,
      }));
      await route.fulfill({ response, json: state });
    });
    await page.goto(await browserTicket(app));
    const sidebar = page.locator("aside");
    const projects = sidebar.locator(".projectGroup");
    const first = projects.nth(0), second = projects.nth(1);
    const recent = sidebar.getByRole("navigation", { name: "最近会话" });
    const more = (scope: typeof first) => scope.getByText("展开更多", { exact: true });
    await expect(projects).toHaveCount(3);
    await expect(first.locator(".sessionRow")).toHaveCount(5);
    await expect(second.locator(".sessionRow")).toHaveCount(5);
    await expect(projects.last().locator(".sessionRow")).toHaveCount(0);
    await expect(recent.locator(".sessionRow")).toHaveCount(10);
    await expect(recent.locator(".sessionRow").first()).toHaveText("无项目会话");
    await expect(first.locator(".sessionRow").first()).toHaveText("策划方案 1");
    await expect(second.locator(".sessionRow").first()).toHaveText("封面设计 3");
    await sidebar.screenshot({ path: testInfo.outputPath("sidebar.png") });
    await more(first).click();
    await expect(first.locator(".sessionRow")).toHaveCount(15);
    await first.locator(".recentName").click();
    await expect(first.locator(".projectSessions")).toBeHidden();
    await expect(second.locator(".sessionRow")).toHaveCount(5);
    await first.locator(".recentName").click();
    await expect(first.locator(".sessionRow:visible")).toHaveCount(15);
    await more(first).click();
    await expect(first.locator(".sessionRow")).toHaveCount(18);
    await expect(more(first)).toHaveCount(0);
    await sidebar.getByText("项目", { exact: true }).click();
    await expect(second).toBeHidden();
    await more(recent).click();
    await expect(recent.locator(".sessionRow")).toHaveCount(20);
    await more(recent).click();
    await expect(recent.locator(".sessionRow")).toHaveCount(27);
    await expect(more(recent)).toHaveCount(0);
    await expect(sidebar.getByRole("searchbox")).toHaveCount(0);
    const toggleRecent = sidebar.getByText("最近", { exact: true });
    await toggleRecent.click();
    await expect(recent).toBeHidden();
    await sidebar.getByText("项目", { exact: true }).click();
    await expect(first.locator(".sessionRow:visible")).toHaveCount(18);
    await expect(recent).toBeHidden();
    await toggleRecent.click();
    await expect(recent.locator(".sessionRow:visible")).toHaveCount(27);
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await page.close();
    await app.close();
  }
});

test("diagnostics preview matches local export in desktop and browser without sensitive fields", async ({
  page: web,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-private-"));
  const secrets = [
    "sk-fiction-key",
    "fiction-ticket",
    "private-user",
    "secret-file.md",
    "机密会话正文",
    "https://custom.invalid",
    dir,
  ];
  writeFileSync(join(dir, "history.json"), JSON.stringify({ version: 99, secrets }));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const desktop = await app.firstWindow();
    const url = await browserTicket(app);
    await web.goto(url);
    expect((await web.request.get(new URL("/api/diagnostics", url).href)).status()).toBe(401);
    for (const page of [web, desktop]) {
      await page.getByRole("button", { name: "设置", exact: true }).click();
      await page.getByRole("button", { name: "关于与诊断" }).click();
      const pre = page.locator(".diagnosticReport pre");
      await expect(pre).toContainText("会话索引异常");
      const preview = await pre.innerText();
      expect(JSON.parse(preview)).toMatchObject({
        Luban: createRequire(import.meta.url)("../package.json").version,
        Pi: "1.12.0",
        本机服务: "运行中",
      });
      for (const s of [
        ...secrets,
        url.split("#")[1],
        await page.evaluate(() => sessionStorage.token),
      ])
        expect(preview).not.toContain(s);
      const help = page.locator(".retention");
      await expect(help.locator("p").first()).toBeHidden();
      await help.locator("summary").click();
      await expect(help.getByText(/folders.json/)).toBeVisible();
      await help.locator("summary").click();
      const button = page.getByRole("button", { name: "导出诊断" });
      if (page === desktop) {
        const failed=app.evaluate(({session},badPath)=>new Promise<string>(resolve=>{
          session.defaultSession.once("will-download",(_,item)=>{
            item.once("done",(_,state)=>resolve(state));
            item.setSavePath(badPath);
          });
        }),join(dir,"history.json","blocked.json"));
        await button.click();
        expect(await failed).toBe("interrupted");
        await expect(pre).toHaveText(preview);
        const file = join(dir, "report.json");
        await app.evaluate(({ session }, file) => {
          session.defaultSession.once("will-download", (_, item) => item.setSavePath(file));
        }, file);
        await button.click();
        await expect
          .poll(() => {
            try {
              return readFileSync(file, "utf8");
            } catch {
              return "";
            }
          })
          .toBe(preview);
      } else {
        const downloaded = page.waitForEvent("download");
        await button.click();
        expect(readFileSync(await (await downloaded).path(), "utf8")).toBe(preview);
      }
    }
  } finally {
    await app.close();
  }
});

test("composer commands and references", async ({ page }, info) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-commands-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const desk = await app.firstWindow();
    await expect(desk.locator(".intro")).toBeVisible();
    const input = desk.locator("textarea");
    await input.fill("@");
    await expect(desk.getByRole("listbox")).toContainText("默认项目暂无文件");
    await input.fill("/");
    const list = desk.getByRole("listbox");
    await expect(list).toBeInViewport();
    const labels = await list.allTextContents();
    await desk.screenshot({ path: info.outputPath("commands.png") });
    await input.press("ArrowDown");
    await input.press("Enter");
    await expect(input).toBeFocused();
    await expect(desk.getByRole("dialog")).toHaveCount(0);
    const goalButton = desk
      .locator(".toolbar")
      .getByRole("button", { name: "目标", exact: true });
    await expect(goalButton).toHaveText("目标");
    await expect(input).toHaveValue("");
    await input.fill("/");
    await input.press("Space");
    await expect(input).toHaveValue("/ ");
    await expect(desk.getByRole("listbox")).toBeHidden();
    await expect(goalButton).toHaveText("目标");
    await input.clear();
    await input.fill("起草 /plan");
    await input.press("Enter");
    await expect(input).toHaveValue("起草 ");
    const planButton = desk.getByRole("button", { name: "退出 Plan 模式" });
    await expect(planButton).toHaveText("Plan");
    await desk.getByLabel("材料与指令", { exact: true }).click();
    await expect(list).toContainText("退出 Plan");
    await input.pressSequentially("权限");
    await input.press("Enter");
    await expect(list).toContainText("读取和搜索");
    await expect(list.locator("p")).toHaveCount(0);
    await input.press("ArrowDown");
    await input.press("Enter");
    await expect(desk.locator(".permissionTag")).toHaveText("只读");
    await desk
      .locator(".composer")
      .screenshot({ path: info.outputPath("modes.png") });
    await planButton.click();
    await expect(planButton).toHaveCount(0);
    await goalButton.click();
    await expect(input).toBeFocused();
    await expect(goalButton).toHaveCount(0);
    await expect(input).toHaveValue("起草 ");
    await input.fill("/file");
    const original = join(dir, "会议 记录.md");
    writeFileSync(original, "虚构");
    await app.evaluate((_, path) => (global.pick = path), original);
    await input.press("Enter");
    await input.fill("整理材料 /goal");
    await input.press("Enter");
    await expect(input).toHaveValue("整理材料 ");
    await expect(goalButton).toBeVisible();
    await goalButton.click();
    await expect(input).toHaveValue("整理材料 ");
    await input.clear();
    await expect(desk.locator(".excerpt")).toHaveText("虚构");
    await expect(input).toHaveValue("");
    await desk.getByRole("button", { name: "打开 会议 记录.md" }).click();
    await expect.poll(() => app.evaluate(() => global.opened)).toBe(original);
    const parent = await desk.evaluate(
      async () =>
        (
          await (
            await fetch("/api/state", {
              headers: { Authorization: "Bearer " + sessionStorage.token },
            })
          ).json()
        ).parent,
    );
    mkdirSync(join(parent, "默认项目", "周报"));
    const root = join(parent, "默认项目");
    mkdirSync(join(root, "docs", "a b"), { recursive: true });
    writeFileSync(join(root, "docs", "Report.md"), "");
    writeFileSync(join(root, "docs", "a b", "report notes.md"), "");
    writeFileSync(join(root, "docs", "old-report.md"), "");
    await input.fill("@");
    await expect(list.getByRole("option")).toHaveCount(3);
    await expect(list).not.toContainText("Report.md");
    await list.getByText("docs/", { exact: true }).click();
    await expect(input).toHaveValue("@docs/");
    await expect(list.getByRole("option")).toHaveCount(3);
    await expect(list).not.toContainText("report notes.md");
    await input.press("ArrowRight");
    await expect(input).toHaveValue("@docs/a b/");
    await expect(list).toContainText("report notes.md");
    await input.press("ArrowLeft");
    await expect(input).toHaveValue("@docs/");
    await list.getByText("引用此文件夹").click();
    await expect(input).toHaveValue('@"docs/" ');
    await input.fill("看一下 @docs/");
    await expect(list).toContainText("Report.md");
    await input.pressSequentially("reP");
    await expect(input).toHaveValue("看一下 @docs/reP");
    await expect(list).toContainText("report notes.md");
    await expect(list).not.toContainText("old-report.md");
    await desk.screenshot({ path: info.outputPath("nested.png") });
    await input.press("ArrowDown");
    await input.press("Enter");
    await expect(input).toHaveValue('看一下 @"docs/a b/report notes.md" ');
    await input.fill("@REPORT");
    await expect(list.getByRole("option")).toHaveCount(2);
    mkdirSync(join(root, "large"));
    for (let n = 0; n < 220; n++) writeFileSync(join(root, "large", "item" + n + ".txt"), "");
    await input.fill("＠large/");
    await expect(list).toContainText("item0.txt");
    await input.press("ArrowUp");
    await expect(list.locator('[aria-selected="true"]')).toHaveText("item219.txt");
    await input.press("Enter");
    await expect(input).toHaveValue('@"large/item219.txt" ');
    await input.fill("@周报");
    await expect(list).toContainText("文件夹");
    await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
    await expect(input).toHaveValue("@周报");
    await input.press("Enter");
    await expect(input).toHaveValue('@"周报/" ');
    await input.fill("阅读@会议");
    await expect(list).toContainText("会议 记录.md");
    await input.press("Enter");
    await expect(input).toHaveValue('阅读@"会议 记录.md" ');
    writeFileSync(join(root, "制度.pdf"), Buffer.from([0, 255]));
    await input.fill("核对@制度");
    await expect(list).toContainText("制度.pdf");
    await input.press("Enter");
    await expect(input).toHaveValue('核对@"制度.pdf" ');
    await expect(desk.locator(".filename")).toHaveText("会议 记录.md");
    await expect(desk.locator("footer")).not.toContainText("项目路径引用");
    await page.route("**/api/state*", async (route) => {
      const s = await (await route.fetch()).json();
      const entry = { id: "sample", title: "过去的会议", cwd: join(s.parent, "默认项目") };
      s.history = [entry];
      if (route.request().url().includes("?id="))
        s.view = {
          ...entry,
          messages: [
            { role: "你", text: "你好" },
            { role: "工具结果", text: "私密" },
          ],
        };
      s.connection.choices = ["alpha", "beta"].map((id) => ({
        id,
        model: id,
        provider: "sample",
        host: "example.invalid",
      }));
      await route.fulfill({ json: s });
    });
    await page.setViewportSize({ width: 320, height: 480 });
    await page.goto(await browserTicket(app));
    const web = page.locator("textarea");
    await web.fill("/");
    await expect(page.getByRole("listbox")).toBeInViewport({ ratio: 0.98 });
    await page.screenshot({ path: info.outputPath("compact.png") });
    expect(await page.getByRole("listbox").allTextContents()).toEqual(labels);
    await web.press("Escape");
    await web.clear();
    const add = page.getByRole("button", { name: "材料与指令" });
    const hint = add.locator(".materialHint");
    await expect(hint).toBeHidden();
    await web.press("Tab");
    await expect(add).toBeFocused();
    await expect(hint).toBeVisible();
    await add.press("Tab");
    await expect(page.locator("button.workspace")).toBeFocused();
    await web.focus();
    await expect(hint).toBeHidden();
    await add.hover();
    await expect(hint).toBeVisible();
    await page.locator(".composer").screenshot({ path: info.outputPath("material-hint.png") });
    await expect(hint).toBeInViewport({ ratio: 1 });
    await add.click();
    await expect(hint).toBeHidden();
    expect(await page.getByRole("listbox").allTextContents()).toEqual(labels);
    await web.pressSequentially("model");
    await web.press("Enter");
    await web.pressSequentially("beta");
    await web.press("Enter");
    await expect(page.locator(".modelSlot")).toContainText("beta");
    await web.fill("/goal");
    await web.press("Enter");
    await web.fill("/plan");
    await web.press("Enter");
    await expect(page.locator(".goalMarker")).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".planMarker")).toBeVisible();
    await page.locator(".composer").screenshot({ path: info.outputPath("compact-modes.png") });
    expect(await page.locator(".toolbar").evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.locator(".planMarker").click();
    await page.locator(".goalMarker").click();
    await web.focus();
    await web.fill("@");
    await expect(page.getByRole("listbox")).toContainText("docs/");
    await expect(page.getByRole("listbox")).toContainText("过去的会议");
    await page.screenshot({ path: info.outputPath("root.png") });
    await web.fill("@过去");
    await web.press("Enter");
    await expect(web).toHaveValue(/引用对话：过去的会议.*你好/s);
    await expect(web).not.toHaveValue(/私密/);
  } finally {
    await app.close();
  }
});

test("round two stable target, request recovery and visible differences", async ({
  page,
}, info) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-r2-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    await app.firstWindow();
    let running = false,
      posts = 0;
    await page.route("**/api/supplement", (r) => {
      posts++;
      return r.fulfill({ json: {} });
    });
    await page.route("**/api/state*", async (r) => {
      const response = await r.fetch(),
        state = await response.json();
      const first = {
        id: "demo",
        provider: "测试",
        model: "demo",
        host: "test.invalid",
      };
      state.connection = { ...first, choices: [first], configured: true };
      state.projects = [
        { id: "one", cwd: "/a/演练" },
        { id: "two", cwd: "/b/演练" },
      ];
      const diff = [
        " 1 甲",
        " 2 乙",
        " 3 丙",
        " 4 丁",
        "-5 周五",
        "+5 周四",
        " 6 甲",
        " 7 乙",
        " 8 丙",
        " 9 丁",
        "+10 追加",
      ].join("\n");
      state.view = {
        id: "demo",
        title: "演练",
        cwd: state.projects[0].cwd,
        connectionId: first.id,
        running,
        startedAt: Date.now() - 5000,
        messages: [
          { role: "你", text: "整理", outcome: "认证失败" },
          { role: "工具结果", tool: "read", text: "前一轮", input: "先前记录" },
          { role: "你", text: "修改", completed: !running, elapsedMs: 96000 },
          { role: "Luban", text: "正在核对原文", commentary: true },
          { role: "工具结果", tool: "grep", text: "匹配", input: "关键字" },
          { role: "工具未执行", tool: "grep", text: "文件不存在或链接不可用", input: "src" },
          { role: "工具结果", tool: "read", text: "原文", input: "纪要.md" },
          { role: "Luban", text: "未标记的正文" },
          {
            role: "工具结果",
            tool: "edit",
            text: "已修改",
            file: "纪要.md",
            diff,
          },
          { role: "工具结果", tool: "edit", file: "纪要.md", text: "再次修改", diff: "+1 再次修改" },
          { role: "工具结果", tool: "write", file: "src/内容.ts", written: "<img src=x>\n内容", text: "写入成功" },
          { role: "工具失败", tool: "edit", input: "失败.md", text: "没有匹配" },
          { role: "Luban", text: "核对完成" },
        ],
      };
      await r.fulfill({ response, json: state });
    });
    await page.goto(await browserTicket(app));
    const editor = page.locator("textarea"),
      restore = page.getByText("恢复到输入框"),
      model = page.locator("button.model");
    await expect(page.locator(".sessionMenu button[title='/a/演练']")).toHaveCount(1);
    await expect(page.locator("button.workspace")).toHaveCount(0);
    await editor.fill("未发送");
    await expect(restore).toBeDisabled();
    await editor.clear();
    await restore.click();
    await expect(editor).toHaveValue("整理");
    for (const width of [1120, 320]) {
      await page.setViewportSize({ width, height: width === 320 ? 480 : 780 });
      running = false;
      await page.reload();
      await expect(model).toBeEnabled();
      const process = page.locator(".process");
      const timing = page.getByText("用时 1 分钟 36 秒");
      const files = page.getByText("编辑了 2 个文件");
      await expect(process).toHaveCount(0);
      await expect(page.getByText(/已读取.*先前记录/)).toBeVisible();
      await expect(page.getByText("未标记的正文")).toBeVisible();
      await expect(page.getByText("核对完成")).toBeVisible();
      await expect(page.getByText("正在核对原文")).toBeHidden();
      await timing.click();
      await expect(page.getByText("正在核对原文")).toBeVisible();
      await expect(process.locator(".tool summary")).toHaveText([
        /已搜索.*关键字/, /工具未执行.*grep.*src/, /已读取.*纪要.md/, /工具失败.*失败.md/,
      ]);
      await process.getByText(/工具未执行.*grep/).click();
      await expect(process.getByText("文件不存在或链接不可用")).toBeVisible();
      const dialog = page.locator("dialog.editDialog");
      await process.locator(".editLink").nth(1).click();
      await expect(dialog.locator(".changes")).toHaveCount(1);
      await expect(dialog).toContainText("再次修改");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      const box = (await model.boundingBox())!;
      await expect(page.locator(".result,.fileRow")).toHaveCount(0);
      await files.click();
      await expect(process).toBeVisible();
      await timing.click();
      await expect(process).toBeHidden();
      await expect(page.locator(".fileRow")).toHaveCount(2);
      await page.getByText("内容.ts").click();
      await expect(dialog).toContainText("<img src=x>");
      await expect(dialog.locator("img")).toHaveCount(0);
      await page.mouse.click(2,2);
      await expect(dialog).toHaveCount(0);
      await page.locator(".fileLabel").first().click();
      await expect(dialog.getByText("第 2 次编辑")).toBeVisible();
      await expect(dialog.locator(".changes")).toHaveCount(2);
      await expect(dialog.locator(".removed code")).toHaveText("周五");
      await expect(dialog.locator(".added code").last()).toHaveText("再次修改");
      await expect(dialog.locator(".removed i").first()).toHaveText("5");
      await page.screenshot({
        path: info.outputPath("diff-" + width + ".png"),
      });
      running = true;
      await page.reload();
      await expect(model).toBeDisabled();
      await expect(process).toHaveCount(0);
      await expect(page.getByText("正在核对原文")).toBeVisible();
      await editor.fill("不能误发");
      await expect(page.locator(".supplements")).toBeVisible();
      await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
      await expect(editor).toHaveValue("不能误发");
      await expect(page.locator(".runStatus")).toContainText("等待模型响应");
      expect(posts).toBe(0);
      await page.screenshot({
        path: info.outputPath("waiting-" + width + ".png"),
      });
    }
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await app.close();
  }
});

test("round two imported material stays with the original project during navigation", async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "r2-copy-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  let finish!: () => void;
  const barrier = new Promise<void>((resolve) => {
    finish = resolve;
  });
  try {
    await app.firstWindow();
    await page.goto(await browserTicket(app));
    const folder = join(
      mkdtempSync(join(tmpdir(), "r2-material-")),
      "甲",
      "归档",
      "会议",
    );
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "原件.txt"), "原文");
    await app.evaluate((_, p) => {
      global.pick = p;
      global.trustChoice = 0;
    }, folder);
    await page.locator("aside").getByText("打开项目").click();
    const editor = page.locator("textarea");
    await expect(page.locator("button.workspace")).toHaveText("会议");
    await chooseMaterial(app, page, "");
    await expect(editor).toBeEnabled();
    await expect(editor).toHaveValue("");
    const source = join(dir, "原件.txt");
    writeFileSync(source, Buffer.from([255]));
    await chooseMaterial(app, page, source);
    await expect(page.getByText(/请添加 UTF-8/)).toBeVisible();
    const bytes = Buffer.from([0, 255, 128, 10]);
    for (const name of ["名单.xlsx", "模板.docx", "制度.pdf", "名单.xlsx"]) {
      const file = join(dir, name);
      const copy = name === "名单.xlsx" && (await page.locator(".filename").count()) ? "名单 (1).xlsx" : name;
      writeFileSync(file, bytes);
      await chooseMaterial(app, page, file);
      await expect(page.locator(".filename").last()).toHaveText(copy);
      expect(readFileSync(join(folder, copy))).toEqual(bytes);
    }
    await editor.fill("请核对");
    await page.route("**/api/import", async (r) => {
      await barrier;
      await r.continue();
    });
    writeFileSync(source, "副本");
    await chooseMaterial(app, page, source);
    await expect(editor).toBeDisabled();
    await page.locator("aside").getByText("新建会话", { exact: true }).click();
    finish();
    await expect(editor).toBeEnabled();
    await expect(editor).toHaveValue("");
    await expect(page.locator(".attachment")).toHaveCount(0);
    await page.getByTitle("新建会话", { exact: true }).click();
    await expect(editor).toHaveValue("请核对");
    await expect(page.locator(".filename").last()).toHaveText("原件 (1).txt");
    await page.reload();
    await page.getByRole("button", { name: "打开 原件 (1).txt" }).click();
    await expect.poll(() => app.evaluate(() => global.opened)).toBe(source);
    await page.getByRole("button", { name: "移除 原件 (1).txt" }).click();
    await expect(page.locator(".attachment")).toHaveCount(4);
    await expect(editor).toHaveValue("请核对");
    expect(readFileSync(join(folder, "原件.txt"), "utf8")).toBe("原文");
    expect(readFileSync(join(folder, "原件 (1).txt"), "utf8")).toBe("副本");
  } finally {
    finish();
    await app.close();
  }
});

test("round two cross-state pointer, composition and long changes on both clients", async ({
  page: web,
}, info) => {
  const dir = mkdtempSync(join(tmpdir(), "r2-view-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const desktop = await app.firstWindow();
    await web.goto(await browserTicket(app));
    for (const page of [web, desktop]) {
      const other = page === web ? desktop : web;
      await other.setViewportSize({ width: 1120, height: 780 });
      await other.reload();
      let running = false,
        theme = "light",
        sent = 0;
      const diff = Array.from({ length: 200 }, (_, i) =>
        i === 120
          ? "-121 周五\n+121 周四"
          : i === 180
            ? "+181 追加"
            : " " + (i + 1) + " | 计划 | 负责人 |",
      ).join("\n");
      await page.route("**/api/state*", async (r) => {
        const response = await r.fetch(),
          state = await response.json();
        const first = {
          id: "demo",
          provider: "测试",
          model: "长模型".repeat(15),
          host: "test.invalid",
        };
        state.theme = theme;
        state.connection = { ...first, choices: [first], configured: true };
        state.projects = ["甲", "乙"].map((id) => ({
          id,
          cwd: "/" + id + "/归档/会议",
        }));
        state.history = [
          { id: "demo", title: "选择演练", cwd: state.projects[0].cwd },
        ];
        state.view = {
          id: "demo",
          title: "演练".repeat(50),
          cwd: state.projects[0].cwd,
          connectionId: first.id,
          running,
          startedAt: Date.now() - 5000,
          messages: [
            { role: "你", text: "整理\n修改" },
            { role: "工具结果", tool: "edit", text: "已修改", file: "纪要.md" },
            {
              role: "工具结果",
              tool: "edit",
              text: "已修改",
              file: "纪要.md",
              diff,
            },
          ],
        };
        await r.fulfill({ response, json: state });
      });
      await page.route(/\/api\/(send|supplement)$/, (r) => {
        sent++;
        return r.fulfill({ status: 409, json: { message: "已结束" } });
      });
      const editor = page.locator("textarea"),
        model = page.locator("button.model");
      await page.reload();
      await page.locator(".sessionRow").first().click();
      await expect
        .poll(() => page.evaluate(() => sessionStorage.current))
        .toBe("demo");
      for (theme of ["light", "dark"])
        for (const width of [1120, 320]) {
          running = false;
          await page.setViewportSize({
            width,
            height: width === 320 ? 480 : 780,
          });
          await page.reload();
          await expect(model).toBeEnabled();
          await expect(page.locator("button.workspace")).toHaveCount(0);
          await expect(page.locator(".sessionMenu button[title='/甲/归档/会议']")).toHaveCount(1);
          await expect(page.getByRole("button",{name:"定位文件 纪要.md"})).toHaveCount(1);
          const summary = page.locator(".editLink");
          await summary.scrollIntoViewIfNeeded();
          const before = await page.locator("article").evaluate(el=>el.scrollTop);
          await summary.click();
          await expect(page.locator(".removed")).toBeInViewport({ratio:0.95});
          await page.locator(".added").last().scrollIntoViewIfNeeded();
          await expect(page.locator(".added").last()).toBeInViewport({ratio:0.95});
          await page.locator(".editDialog").getByRole("button",{name:"关闭"}).click();
          await expect
            .poll(() => page.locator("article").evaluate((el) => el.scrollTop))
            .toBeCloseTo(before, 0);
          await editor.fill("中文选词");
          await expect(
            page.getByRole("button", { name: "发送" }),
          ).toBeEnabled();
          await editor.dispatchEvent("keydown", {
            key: "Enter",
            isComposing: true,
          });
          await editor.press("Shift+Enter");
          await expect(editor).toHaveValue("中文选词\n");
          const box = (await model.boundingBox())!;
          const x = box.x + box.width / 2,
            y = box.y + box.height / 2;
          await page.mouse.move(x, y);
          await page.mouse.down();
          running = true;
          await other.getByRole("button", { name: /色主题/ }).click();
          await expect(model).toBeDisabled();
          await page.mouse.up();
          await editor.fill("中文选词\n第二行");
          await page.mouse.dblclick(x, y);
          await expect(editor).toHaveValue("中文选词\n第二行");
          await expect(page.locator(".stop")).toBeInViewport();
          await expect(page.locator(".runStatus")).toBeInViewport();
          await editor.press("Tab");
          await page.screenshot({
            path: info.outputPath(
              (page === web ? "web" : "desktop") + theme + width + ".png",
            ),
          });
          expect(sent).toBe(0);
        }
      await page.unrouteAll({ behavior: "wait" });
    }
  } finally {
    await app.close();
  }
});

test("coding review from CLI to desktop and web", async ({
  page: web,
}, info) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "lkr-")));
  const project = realpathSync(mkdtempSync(join(tmpdir(), "代码 验证-")));
  const exec = promisify(execFile);
  await exec("git", ["init", "-q"], { cwd: project });
  writeFileSync(join(project, "AGENTS.md"), "fixture-guidance");
  writeFileSync(
    join(project, "check.cjs"),
    'require("fs").writeFileSync("generated.txt","ok");process.exit(1);',
  );
  await exec("git", ["add", "check.cjs"], { cwd: project });
  writeFileSync(
    join(project, "check.cjs"),
    '// preserve me\nrequire("fs").writeFileSync("generated.txt","ok");process.exit(1);',
  );
  writeFileSync(join(dir, "test-enable-cli"), "");
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const desk = await app.firstWindow();
    await desk.getByRole("button", { name: "连接模型" }).click();
    await desk.getByLabel("API Key").fill("controlled-only");
    await selectRemote(desk);
    await desk.locator(".modelForm button[type=submit]").click();
    await expect(desk.locator('button.model[title*="仅本次"]')).toBeVisible();
    const model = desk.locator("button.model");
    await model.click();
    const thinking = desk.getByRole("slider", { name: "推理等级" });
    const track = (await thinking.boundingBox())!;
    await thinking.click({position: { x: track.width / 3, y: 14 }});
    await expect(model).toContainText("低");
    await desk.keyboard.press("Escape");
    await app.evaluate((_, p) => (global.pick = p), project);
    await desk.locator("aside").getByText("打开项目").click();
    await expect(desk.locator("button.workspace")).toHaveAttribute("title", project);
    await expect(desk.locator("footer .materialNote")).toHaveCount(0);
    const cli = async (...args: string[]) =>
      (
        await exec(process.execPath, ["dist/cli/main.cjs", ...args], {
          env: { ...process.env, LUBAN_DATA: dir },
          timeout: 10000,
        })
      ).stdout.trim();
    const id = await cli("submit", "coding-check", "-C", project);
    await desk
      .locator(".sessionRow")
      .filter({ hasText: "coding-check" })
      .first()
      .click({ timeout: 4000 });
    await expect(desk.getByText("编辑了 1 个文件")).toBeVisible();
    await web.goto(await openFromButton(app, desk));
    for (const page of [desk, web]) {
      await expect(page.locator("footer .materialNote")).toHaveCount(0);
      await expect(page.locator(".projectNote")).toContainText("有命令需核对");
      await page.getByText("编辑了 1 个文件").click();
      const card = page.locator(".fileList");
      await expect(card).not.toContainText(/已有修改|来源未确认|generated.txt/);
      await expect(page.locator(".result")).toHaveCount(0);
      await card.locator(".fileLabel").filter({hasText:"check.cjs"}).click();
      await expect(page.locator(".added")).toContainText("exit(0)");
      await page.keyboard.press("Escape");
      await expect(page.locator(".process")).toHaveCount(0);
      await page.locator(".turnActions button").first().click();
      await expect(page.locator(".process .tool")).toHaveCount(2);
      const commands = page.locator(".process .tool summary");
      await commands.filter({hasText:"退出码 0"}).click();
      await expect(page.locator(".process .tool[open] pre")).toBeVisible();
      await commands.filter({hasText:"退出码 1"}).click();
      await expect(page.locator(".process .tool[open] pre").first()).toContainText("code 1");
    }
    await web.getByText("知道了", { exact: true }).click();
    await web.setViewportSize({ width: 340, height: 1000 });
    await expect
      .poll(() =>
        web
          .locator(".fileList")
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      )
      .toBe(true);
    await web
      .locator(".fileList")
      .screenshot({ path: info.outputPath("review.png") });
    const timing = web.locator(".turnActions button").first();
    const label = await timing.innerText();
    expect(label).toMatch(/^用时/);
    await web.reload();
    await expect(timing).toHaveText(label);
    await expect(web.locator(".process")).toHaveCount(0);
    await expect(web.getByText("测试复验完成")).toBeVisible();
    const shown = await cli("show", id);
    expect(shown).not.toContain("项目约定");
    expect(shown).toContain("本轮核对");
    expect(shown).toContain("generated.txt");
    expect(shown).toMatch(/退出码 1[\s\S]*退出码 0/);
    expect(readFileSync(join(project, "check.cjs"), "utf8")).toContain(
      "// preserve me",
    );
  } finally {
    await app.close();
  }
});

test("coding review stays out of ordinary office work", async () => {
  const dir = mkdtempSync(join(tmpdir(), "office-check-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const desk = await app.firstWindow();
    await desk.getByRole("button", { name: "连接模型" }).click();
    await desk.getByLabel("API Key").fill("controlled-only");
    await selectRemote(desk);
    await desk.locator(".modelForm button[type=submit]").click();
    await expect(desk.locator('button.model[title*="仅本次"]')).toBeVisible();
    await desk.locator("textarea").fill("office-regression");
    await desk.getByRole("button", { name: "发送", exact: true }).click();
    await expect(desk.getByText("办公复验结束")).toBeVisible();
    await expect(desk.locator(".result")).toHaveCount(2);
    await expect(desk.locator(".result").last()).toContainText("核对.docx");
    await expect(desk.locator(".fileList,.projectNote")).toHaveCount(0);
    await desk.locator(".result button").last().click();
    const cwd = await app.evaluate(() => global.opened);
    expect(readFileSync(join(cwd, "核对.docx")).subarray(0, 2).toString()).toBe(
      "PK",
    );
  } finally {
    await app.close();
  }
});

test("bookmark survives browser and Host restart until desktop revocation", async () => {
  const { chromium } = await import("@playwright/test");
  const { rmSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "luban-bookmark-"));
  const profile = mkdtempSync(join(tmpdir(), "luban-chrome-"));
  const launch = () => _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  const chrome = () => chromium.launchPersistentContext(profile, { channel: "chrome", headless: true });
  let app = await launch();
  let context = await chrome();
  const bookmark = "http://127.0.0.1:16888/";
  try {
    let desk = await app.firstWindow();
    await expect(desk.locator("aside h1")).toHaveText("Luban");
    test.skip(desk.url() !== bookmark && await desk.getByText(/书签暂不可用/).isVisible(), "Fixed port is occupied by another process");
    expect(desk.url()).toBe(bookmark);
    let web = await context.newPage();
    await web.goto(bookmark);
    await expect(web.getByText(/当前浏览器尚未授权/)).toBeVisible();
    await web.goto(await browserTicket(app));
    await web.reload();
    await expect(web.locator("aside h1")).toHaveText("Luban");
    expect(web.url()).toBe(bookmark);
    const first = await web.evaluate(() => sessionStorage.token);
    await context.close();
    await app.close();
    app = await launch();
    desk = await app.firstWindow();
    await expect(desk.locator("aside h1")).toHaveText("Luban");
    context = await chrome();
    web = await context.newPage();
    await web.goto(bookmark);
    await expect(web.locator("aside h1")).toHaveText("Luban");
    expect(await web.evaluate(() => sessionStorage.token)).not.toBe(first);
    const previous = await web.evaluate(() => sessionStorage.token);
    await app.close();
    app = await launch();
    desk = await app.firstWindow();
    await expect(desk.locator("aside h1")).toHaveText("Luban");
    await expect.poll(() => web.evaluate(() => sessionStorage.token)).not.toBe(previous);
    await expect(web.locator("aside h1")).toHaveText("Luban");
    const other = await context.newPage();
    await other.goto(bookmark);
    await expect(other.locator("aside h1")).toHaveText("Luban");
    await desk.getByRole("button", {name:"设置",exact:true}).click();
    await desk.getByRole("button", {name:"工作区",exact:true}).click();
    await desk.getByText("撤销所有浏览器授权").click();
    await desk.getByText("取消",{exact:true}).click();
    await desk.getByText("撤销所有浏览器授权").click();
    await desk.getByText("确认撤销").click();
    for(const tab of [web,other]){
      await expect(tab.getByText(/当前浏览器尚未授权/)).toBeVisible();
      await tab.reload();
      await expect(tab.getByText(/当前浏览器尚未授权/)).toBeVisible();
    }
    await desk.reload();
    await expect(desk.locator("aside h1")).toHaveText("Luban");
    await web.close();
    web = await context.newPage();
    await web.goto(await browserTicket(app));
    await expect(web.locator("aside h1")).toHaveText("Luban");
    const blocked = await context.newPage();
    await blocked.addInitScript(() => {
      for(const name of ["indexedDB", "sessionStorage"])
        Object.defineProperty(window,name,{get(){throw new DOMException("blocked","SecurityError");}});
    });
    await blocked.goto(await browserTicket(app));
    await expect(blocked.getByText(/无法记住此浏览器/)).toBeVisible();
    await expect(blocked.locator("aside h1")).toHaveText("Luban");
    await blocked.reload();
    await expect(blocked.getByText(/当前浏览器尚未授权/)).toBeVisible();
  } finally {
    await context.close();
    await app.close();
    for (const path of [profile, dir]) rmSync(path, {recursive:true,force:true});
  }
});

test("Web development opens only the browser and reconnects after Host restart", async ({ page }) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "luban-dev-")));
  const args = ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir, "--luban-dev-web"];
  const app = await _electron.launch({ args });
  try {
    await expect.poll(() => app.evaluate(() => global.browserTicket)).toBeTruthy();
    const url = await app.evaluate(() => global.browserTicket);
    const origin = new URL(url).origin;
    expect(await app.evaluate(({ app }) => app.getPath("userData"))).toBe(dir);
    expect(app.windows()).toHaveLength(0);
    expect((await fetch(origin + "/api/state")).status).toBe(401);
    await page.goto(url);
    await expect(page.locator("aside h1")).toHaveText("Luban");
    expect(page.url()).toBe(origin + "/");
    const parent = await page.evaluate(async () => {
      const state = await fetch("/api/state", {
        headers: { Authorization: "Bearer " + sessionStorage.token },
      });
      return (await state.json()).parent;
    });
    expect(parent).toBe(join(dir, "Luban 工作区"));
    await expect(page).toHaveTitle("Luban 工作台");
    const labels = await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()!.items[0].submenu!.items.map(item => item.label),
    );
    expect(labels).toContain("退出 Luban");
    expect(labels.join(" ")).not.toMatch(/开发|测试|调试|内测/);
    await page.reload();
    await expect(page.locator("aside h1")).toHaveText("Luban");
    if (origin !== "http://127.0.0.1:16888") {
      await expect(page.getByText(/16888 已被占用/)).toBeVisible();
      return;
    }
    const first = await page.evaluate(() => sessionStorage.token);
    await page.locator("textarea").fill("保留草稿");
    await app.evaluate(() => { global.browserTicket = ""; });
    await promisify(execFile)(createRequire(import.meta.url)("electron"), [...args, "--luban-restart-host"], { timeout: 6000 });
    await expect.poll(() => page.evaluate(() => sessionStorage.token), { timeout: 10000 }).not.toBe(first);
    await expect(page.locator("textarea")).toHaveValue("保留草稿");
    await expect(page.locator("textarea")).toBeEnabled();
    expect(await app.evaluate(() => global.browserTicket)).toBe("");
    expect(app.windows()).toHaveLength(0);
  } finally {
    await app.close();
  }
});

test("Web development and desktop share projects and one Host per profile", async ({ page }) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "luban-shared-")));
  const project = join(realpathSync(mkdtempSync(join(tmpdir(), "luban-project-"))), "shared-project");
  mkdirSync(project);
  const args = ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir];
  const dev = [...args, "--luban-dev-web"];
  const launchAgain = (command: string[]) =>
    promisify(execFile)(createRequire(import.meta.url)("electron"), command, { timeout: 6000 });
  const desktop = await _electron.launch({ args });
  try {
    const desk = await desktop.firstWindow();
    await desktop.evaluate((_, path) => (global.pick = path), project);
    await desk.locator("aside").getByText("打开项目").click();
    await expect(desk.locator("button.workspace")).toHaveAttribute("title", project);
    await launchAgain(dev);
    await expect.poll(() => desktop.evaluate(() => global.browserTicket)).toBeTruthy();
    const url = await desktop.evaluate(() => global.browserTicket);
    expect(new URL(url).origin).toBe(new URL(desk.url()).origin);
    await page.goto(url);
    await expect(page).toHaveTitle("Luban 工作台");
    await expect(page.locator("aside")).toContainText("shared-project");
  } finally {
    await desktop.close();
  }
  const app = await _electron.launch({ args: dev });
  try {
    await expect.poll(() => app.evaluate(() => global.browserTicket)).toBeTruthy();
    const url = await app.evaluate(() => global.browserTicket);
    await page.goto(url);
    await expect(page).toHaveTitle("Luban 工作台");
    await expect(page.locator("aside")).toContainText("shared-project");
    const window = app.waitForEvent("window");
    await launchAgain(args);
    const desk = await window;
    await expect(desk.locator("aside")).toContainText("shared-project");
    expect(new URL(desk.url()).origin).toBe(new URL(url).origin);
  } finally {
    await app.close();
  }
});

test("PG20 PG37 Plan Goal across desktop and web", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-plan-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const desk = await app.firstWindow();
    await desk.getByText("连接模型").click();
    await desk.getByLabel("API Key").fill("controlled-only");
    await selectRemote(desk);
    await desk.locator(".modelForm button[type=submit]").click();
    const editor = desk.locator("textarea");
    for (const cmd of ["/goal", "/plan"]) {
      await editor.fill(cmd);
      await editor.press("Enter");
    }
    await editor.fill("pg-integration 汇总");
    await editor.press("Enter");
    const run = desk.getByRole("button", { name: "执行计划" });
    await expect(run).toBeEnabled();
    await expect(desk.locator("article")).not.toContainText("LUBAN_PLAN_READY");
    const attachment = join(dir, "说明.txt");
    writeFileSync(attachment, "核对编号");
    await chooseMaterial(app, desk, attachment);
    await expect(run).toBeDisabled();
    await desk.getByRole("button", { name: "移除 说明.txt" }).click();
    await expect(run).toBeEnabled();
    await editor.fill("修改意见");
    await expect(run).toBeDisabled();
    await editor.press("Enter");
    await expect(desk.locator("article")).toContainText("修改意见");
    await expect(run).toBeEnabled();
    await page.setViewportSize({ width: 320, height: 540 });
    await page.goto(await openFromButton(app, desk));
    await expect(page.locator(".executePlan")).toBeEnabled();
    await page.reload();
    await expect(page.locator(".goalMarker")).toBeVisible();
    await expect(page.locator(".planMarker")).toBeVisible();
    for (const window of [desk, page]) {
      await expect(
        window.getByText("核对编号并汇总，另存后复查。", { exact: true }),
      ).toHaveCount(1);
      await expect(window.locator("article")).not.toContainText("submit_plan");
    }
    await page.getByRole("button", { name: "执行计划" }).click();
    for (const window of [desk, page]) {
      await expect(
        window.getByText("核对完成，合计 42 件。", { exact: true }),
      ).toHaveCount(1);
      await expect(
        window.locator(".goalMarker, .planMarker, .executePlan"),
      ).toHaveCount(0);
      await expect(window.locator("article")).not.toContainText("finish_goal");
    }
  } finally {
    await app.close();
  }
});

test("custom transport consent and pinned Pi conversation", async ({page}, testInfo) => {
  const { createServer } = await import("node:https");
  const { certificate } = await import("./fixtures/certificate.mjs");
  const { answer } = await import("./fixtures/response.mjs");
  const dir = mkdtempSync(join(tmpdir(), "luban-tls-"));
  const seen: string[] = [];
  const server = createServer(certificate(dir), async (req, res) => {
    seen.push(req.url!);
    if (req.url === "/v1/models") return res.end(JSON.stringify({data:[{id:"fiction"}]}));
    res.setHeader("Content-Type", "text/event-stream");
    res.end(await answer("连接回复成功").text());
  });
  await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
  const origin="https://127.0.0.1:"+(server.address() as any).port;
  let handshakes=0;
  server.on("connection",()=>handshakes++);
  const app = await _electron.launch({args:["tests/fixtures/desktop.cjs","--user-data-dir="+dir,"--fixture-tls="+origin]});
  try {
    await app.firstWindow();
    await page.goto(await browserTicket(app));
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("连接模型").click();
    await button("自定义 API").click();
    await page.getByLabel("显示名").fill("团队模型");
    const url = page.getByLabel("Base URL");
    await url.fill("http://office.invalid/v1");
    await page.getByLabel("API Key").fill("demo");
    await expect(button("获取可用模型")).toBeDisabled();
    await page.locator(".connectionTrust").screenshot({path:testInfo.outputPath("http.png")});
    await page.getByLabel("允许使用 HTTP 连接").check();
    await expect(button("获取可用模型")).toBeEnabled();
    await url.fill("http://other.invalid/v1");
    await expect(page.getByLabel("允许使用 HTTP 连接")).not.toBeChecked();
    const other=createServer(certificate(dir));
    let otherConnections=0;
    other.on("connection",()=>otherConnections++);
    await new Promise<void>(r=>other.listen(0,"127.0.0.1",r));
    try {
      await url.fill("https://127.0.0.1:"+(other.address() as any).port+"/v1");
      await page.getByLabel("API Key").fill("demo");
      await button("获取可用模型").click();
      await expect(page.getByText("无法连接服务器，请检查地址和网络。")).toBeVisible();
      expect(otherConnections).toBe(0);
    }finally{other.close()}
    await url.fill(origin+"/v1");
    await page.getByLabel("API Key").fill("demo");
    await button("手动添加模型").click();
    await page.getByLabel("模型 ID").fill("fiction");
    await button("添加").click();
    await button("保存").click();
    await expect(page.locator("button.model")).toHaveAttribute("title", /fiction/);
    expect(handshakes).toBe(0);
    await page.locator("textarea").fill("你好");
    await button("发送").click();
    await button("核对证书").click({timeout:7000});
    await expect(page.getByText("无法验证服务器证书")).toBeVisible();
    expect(seen).toEqual([]);
    await page.setViewportSize({width: 390,height: 620});
    await page.locator(".connectionTrust").scrollIntoViewIfNeeded();
    await page.screenshot({path:testInfo.outputPath("certificate.png")});
    expect(await page.locator(".prefScroll").evaluate(el=>el.scrollWidth-el.clientWidth)).toBe(0);
    await page.getByLabel("已核对指纹", {exact:false}).check();
    await button("保存").click();
    await page.setViewportSize({width:1120,height:780});
    await button("设置").click();
    await button("管理模型").click();
    await button("验证服务器证书").click();
    await expect(button("证书验证通过")).toBeVisible();
    expect(seen).toEqual([]);
    await button("获取可用模型").click();
    await page.getByRole("dialog").getByRole("button",{name:"保存",exact:true}).click();
    await button("保存").click();
    await page.setViewportSize({width:1120,height:780});
    await expect(button("核对证书")).toHaveCount(0);
    await button("恢复上次输入").click();
    await expect(page.locator("textarea")).toHaveValue("你好");
    await button("发送").click();
    await expect(page.locator("article")).toContainText("连接回复成功");
    expect(seen).toEqual(["/v1/models","/v1/chat/completions"]);
    server.setSecureContext(certificate(dir));
    await page.locator("textarea").fill("换证后阻止发送");
    await button("发送").click();
    await expect(page.getByText(/服务器证书已变更/).first()).toBeVisible();
    expect(seen).toEqual(["/v1/models","/v1/chat/completions"]);
    await button("核对证书").click();
    await expect(page.getByText("服务器证书已变更", {exact:true})).toBeVisible();
    await page.getByLabel("已核对指纹", {exact:false}).check();
    await button("保存").click();
    await button("设置").click();
    await expect(page.locator(".connectionMeta")).toContainText("已信任证书");
    await button("管理模型").click();
    await button("撤销信任").click();
    await button("保存").click();
    await button("设置").click();
    await expect(page.locator(".connectionMeta")).not.toContainText("已信任证书");
  } finally {await app.close();server.close()}
});

test("turn navigation previews only answers and jumps through long history", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-turns-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", ...isolatedProfile(dir)],
  });
  try {
    await app.firstWindow();
    let count = 3;
    const model = { id: "sample", provider: "demo", model: "demo" };
    const entry = { id: "fiction", title: "虚构记录", cwd: dir };
    await page.route("**/api/state*", async route => {
      const response = await route.fetch();
      const state = await response.json();
      state.connection = { ...model, choices: [model], configured: true };
      state.history = [entry];
      const messages = Array.from({ length: count }, (_, i) => [
        { role: "你", text: "提问" + i + "示例".repeat(35), completed: true },
        { role: "Luban", text: "过程", commentary: true },
        { role: "Luban", text: "**答复" + i + "** " + "正文".repeat(70) },
        { role: "Luban", text: "工具", tool: "read" },
      ]).flat();
      if (route.request().url().includes("?id="))
        state.view = { ...entry, connectionId: model.id, running: true, messages };
      await route.fulfill({ response, json: state });
    });
    await page.goto(await browserTicket(app));
    const marks = page.locator(".turnRail button");
    for (count of [3, 4, 100]) {
      if (count !== 3) await page.reload();
      await page.locator(".sessionRow").first().click();
      await expect(page.locator("[data-turn]")).toHaveCount(count);
      await expect(marks).toHaveCount(count > 3 ? count : 0);
    }
    await expect(marks.last()).toBeInViewport();
    await marks.nth(4).hover();
    const tip = page.locator("#turnPreview");
    await expect(tip).toContainText("提问4");
    await expect(tip).toContainText("答复4");
    await expect(tip).not.toContainText(/过程|工具|\*\*/);
    await expect(marks.nth(4).locator("span")).toHaveCSS("width", "26px");
    await expect(marks.nth(5).locator("span")).toHaveCSS("width", "20px");
    await expect(marks.nth(8).locator("span")).toHaveCSS("width", "6px");
    await expect(tip.locator("div")).toHaveCSS("white-space", "nowrap");
    await expect(tip.locator("p")).toHaveCSS("-webkit-line-clamp", "3");
    await page.mouse.move(650, 310);
    await expect(tip).toBeHidden();
    await marks.nth(4).click();
    await expect.poll(() => page.locator("[data-turn]").nth(4).evaluate(el =>
      Math.round(el.getBoundingClientRect().top - el.closest("article")!.getBoundingClientRect().top)
    )).toBe(16);
    await expect(page.locator(".process")).toHaveCount(0);
    await expect(marks.nth(4)).toHaveAttribute("aria-current", "step");
    count = 101;
    await page.locator(".sessionRow").first().click();
    await expect(marks).toHaveCount(101);
    await page.locator("textarea").fill("保留草稿\n第二行\n第三行");
    await expect(page.locator("[data-turn]").nth(4)).toBeInViewport();
    await page.setViewportSize({ width: 570, height: 650 });
    await expect(page.locator(".turnNav")).toBeVisible();
    await page.setViewportSize({ width: 390, height: 650 });
    await expect(page.locator(".turnNav")).toBeHidden();
  } finally {
    await app.close();
  }
});
