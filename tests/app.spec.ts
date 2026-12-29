import { test, expect, _electron, type Page, type ElectronApplication } from "@playwright/test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
test.use({ channel: "chrome", headless: true });

async function browserTicket(app: ElectronApplication) {
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items[0].submenu!.items[1].click());
  await expect.poll(() => app.evaluate(() => global.browserTicket)).toBeTruthy();
  return app.evaluate(() => global.browserTicket);
}

async function selectRemote(page: Page, id = "deepseek-flash") {
  await page.getByRole("button", { name: "获取可用模型" }).click();
  await page.getByRole("button", { name: "取消全选" }).click();
  await page.getByRole("checkbox", { name: id, exact: true }).check();
  await page.getByRole("dialog").getByRole("button", { name: "保存", exact: true }).click();
}

test("desktop", { tag: "@foreground" }, async () => {
  const executablePath = process.env.LUBAN_EXE || createRequire(import.meta.url)("electron");
  const args = [
    ...(process.env.LUBAN_EXE ? [] : ["."]),
    "--user-data-dir=" + mkdtempSync(join(tmpdir(), "luban-")),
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
test("desktop and browser share one Pi run", async ({ page: web, browser }) => {
  const dir = mkdtempSync(join(tmpdir(), "luban-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const desktop = await app.firstWindow();

    await expect(desktop.getByText("今天想完成什么？")).toBeVisible();
    await desktop.locator("input[type=file]").setInputFiles({
      name: "会议.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("虚构会议"),
    });
    await expect(desktop.locator("textarea")).toHaveValue(/会议.txt/);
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
    await desktop.getByRole("button", { name: "发送" }).click();
    await expect(desktop.getByText("纪要已生成")).toBeVisible();
    await expect(desktop.locator("article table")).toBeVisible();
    await expect(desktop.locator("article img, article script")).toHaveCount(0);
    expect(await desktop.evaluate(() => window.executed)).toBeUndefined();
    await desktop.getByText("打开所在文件夹").click();
    await expect.poll(() => app.evaluate(() => global.opened)).toBeTruthy();
    const cwd = await app.evaluate(() => global.opened);
    expect(readFileSync(join(cwd, "会议纪要.md"), "utf8")).toBe("绿组待确认");
    const ticket = await browserTicket(app);
    await web.goto(ticket);
    await web.getByRole("button", { name: "整理会议" }).click();
    await expect(web.locator("button.workspace")).toHaveAttribute("title", cwd);
    await web.reload();
    await expect(web.getByText("纪要已生成")).toHaveCount(1);
    expect(web.url()).not.toContain("#");
    await web.locator("textarea").fill("继续");
    await web.getByRole("button", { name: "发送" }).click();
    await expect(desktop.getByRole("button", { name: "拒绝" })).toBeVisible();
    await expect(web.getByRole("button", { name: "允许一次" })).toBeVisible();
    const decision = await desktop.evaluate(async () => {
      const id = sessionStorage.current;
      const { view } = await (
        await fetch("/api/state?id=" + id, {
          headers: { Authorization: "Bearer " + sessionStorage.token },
        })
      ).json();
      return { id, request: view.pending.id, yes: false };
    });
    const replies = await Promise.all(
      [desktop, web].map((page) =>
        page.evaluate(
          async (d) =>
            (
              await fetch("/api/decide", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: "Bearer " + sessionStorage.token,
                },
                body: JSON.stringify(d),
              })
            ).status,
          decision,
        ),
      ),
    );
    expect(replies.sort()).toEqual([200, 400]);
    await expect(web.getByText("已保留原件")).toBeVisible();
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
    args: ["--user-data-dir=" + root],
  });
  try {
    await app.firstWindow();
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
      args: ["--user-data-dir=" + dir],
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
test("busy project draft survives while another window awaits review", async ({ page: web }) => {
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
    await desktop.locator("textarea").fill("继续");
    await desktop.getByRole("button", { name: "发送" }).click();
    await expect(desktop.getByText("允许一次")).toBeVisible();
    await web.goto(await browserTicket(app));
    await web.locator(".recent").first().getByTitle("新建会话").click();
    await web.locator("textarea").fill("保留这一项");
    await web.getByRole("button", { name: "发送" }).click();
    await expect(web.getByText("查看占用会话")).toBeVisible();
    await expect(web.locator("textarea")).toHaveValue("保留这一项");
    await web.getByText("查看占用会话").click();
    await web.getByText("拒绝").click();
    await expect(desktop.getByText("已保留原件")).toBeVisible();
    await web.locator(".recent").first().getByTitle("新建会话").click();
    await expect(web.locator("textarea")).toHaveValue("保留这一项");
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
    await web.getByText(/色主题/).click();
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
    await web.locator("textarea").fill("继续");
    await web.getByRole("button", { name: "发送" }).click();
    await expect(web.getByText("允许一次")).toBeVisible();
    const snapshot = await web.evaluate(async () =>
      (
        await fetch("/api/state?id=" + sessionStorage.current, {
          headers: { Authorization: "Bearer " + sessionStorage.token },
        })
      ).json(),
    );
    await desktop.close();
    await web.reload();
    await expect(web.getByText("允许一次")).toBeVisible();
    expect(count).toBe(2);
    const next = app.waitForEvent("window");
    await app.evaluate(() => global.host.kill());
    const recovered = await next;
    await expect(recovered.locator("html")).toHaveAttribute("data-theme", nextTheme);
    await recovered.locator("nav button").first().click();
    await expect(recovered.getByText(/上次运行中断/)).toBeVisible();
    await expect(recovered.getByText("允许一次")).toHaveCount(0);
    expect(
      await recovered.evaluate(
        async (d) =>
          (
            await fetch("/api/decide", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: "Bearer " + sessionStorage.token,
              },
              body: JSON.stringify(d),
            })
          ).status,
        { id: snapshot.view.id, request: snapshot.view.pending.id, yes: true },
      ),
    ).toBe(400);
    expect(readFileSync(join(snapshot.view.cwd, "会议纪要.md"), "utf8")).toBe("绿组待确认");
    await expect(web.getByText(/连接中断/)).toBeVisible();
    expect(count).toBe(2);
  } finally {
    await app.close();
  }
});
test("quit can return or stop pending work without deleting files", async () => {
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
    await page.locator("textarea").fill("继续");
    await page.getByRole("button", { name: "发送" }).click();
    await expect(page.getByText("允许一次")).toBeVisible();
    await app.evaluate(({ app }) => {
      global.quitChoice = 0;
      app.quit();
    });
    expect(await app.evaluate(() => global.promptText)).toContain("运行");
    await expect(page.getByText("允许一次")).toBeVisible();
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
    await page.locator("input[type=file]").setInputFiles("tests/fixtures/inventory.png");
    const send = page.getByRole("button", { name: "发送" });
    await expect(send).toBeDisabled();
    await expect(page.getByText(/当前模型不支持图片/)).toBeVisible();
    await page.getByText("移除图片").click();
    await expect(send).toBeEnabled();
    await page.locator("textarea").evaluate((el) => {
      const data = new DataTransfer();
      data.items.add(
        new File([new Uint8Array([255, 216, 255])], "test.jpg", {
          type: "image/jpeg",
        }),
      );
      el.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await expect(send).toBeDisabled();
    await expect(page.locator("textarea")).toHaveValue("描述截图");
    await page.getByText("移除图片").click();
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
    await draft.fill("写入纪要");
    await page.getByRole("button", { name: "发送" }).click();
    await expect(page.getByText("纪要已生成")).toBeVisible();
    await draft.fill("保留的要求");
    await add("second-fiction", true);
    await expect(page.getByText(/发送会将历史/)).toBeVisible();
    await page.getByText("取消切换").click();
    await expect(draft).toHaveValue("保留的要求");
    await settings.click();
    await page.getByText("设为默认").click();
    await expect(draft).toBeVisible();
    await settings.click();
    page.once("dialog", (d) => d.accept());
    await page.getByText("清除连接").first().click();
    await expect(page.getByText(/重选连接/)).toBeVisible();
    await expect(page.getByText("纪要已生成")).toBeVisible();
    await settings.click();
    await page.getByText("本次使用").click();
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
    const name = "虚构云桥综合办公自动化项目".repeat(5);
    const long = "云桥演练模型".repeat(10);
    let showUsage = false, running = false;
    await web.route("**/api/folder", (route) =>
      route.fulfill({ json: { id: "sample", cwd: "/fiction/" + name } }),
    );
    await web.route("**/api/state*", async (route) => {
      const response = await route.fetch(),
        s = await response.json();
      const first = {
        id: "demo1",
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
        await web.getByText(/色主题/).click();
      await expect(web.locator("html")).toHaveAttribute("data-theme", theme);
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
        const overflow = await web.evaluate(() =>
          ["body", "footer", ".toolbar", ".home", ".workspaceBar"].filter((q) => {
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
    await expect(web.getByText("正在生成回复")).toBeHidden();
    await meter.focus();
    await expect(tip).toBeVisible();
    await expect(tip).toContainText("正在生成回复");
    await expect(tip).toContainText("暂无上下文用量数据");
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
      for (const tab of ["外观", "工作区", "技能", "命令行", "模型"]) {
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
    await button("返回应用").click();
    await expect(page.locator("textarea")).toHaveValue("虚构的草稿");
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
    await page.locator("textarea").fill("验证当前模型");
    await button("发送").click();
    await expect(page.locator("article")).toContainText("当前模型 fiction-chat-new");
    await picker.click();
    await page.locator(".choices:popover-open button").filter({ hasText: "deepseek-flash" }).click();
    await page.locator("textarea").fill("验证当前模型");
    await button("发送").click();
    await expect(page.locator("article")).toContainText("当前模型 deepseek-flash");
    await button("设置").click();
    await expect(page.locator(".accountPanel")).toHaveCount(1);
    await expect(page.locator(".accountModel")).toHaveCount(2);
    await page.screenshot({ path: testInfo.outputPath("saved.png") });
    await button("管理模型").click();
    await expect(page.getByLabel("API Key")).toHaveCount(0);
    await button("获取可用模型").click();
    await expect(dialog.locator(":checked")).toHaveCount(3);
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await button("保存").click();
    await expect(picker).toBeVisible();
    await picker.click();
    await expect(page.locator(".choices:popover-open button[aria-pressed]")).toHaveCount(3);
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
    await desk.getByLabel("会话目标").fill("虚构目标");
    await desk.getByRole("dialog").getByText("保存").click();
    await expect(desk.locator(".modeTags")).toContainText("虚构目标");
    await input.fill("起草 /plan");
    await input.press("Space");
    await expect(input).toHaveValue("起草 ");
    await expect(desk.locator(".modeTags")).toContainText("Plan");
    await desk.getByLabel("指令", { exact: true }).click();
    await expect(list).toContainText("退出 Plan");
    await input.pressSequentially("权限");
    await input.press("Enter");
    await input.press("ArrowDown");
    await input.press("Space");
    await expect(desk.locator(".modeTags")).toContainText("只读");
    await expect(input).toHaveValue("起草 ");
    await input.fill("/file");
    const chooser = desk.waitForEvent("filechooser");
    await input.press("Enter");
    await (
      await chooser
    ).setFiles({ name: "会议 记录.md", mimeType: "text/plain", buffer: Buffer.from("虚构") });
    await expect(input).toHaveValue(/材料：会议 记录.md/);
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
    await input.press("Space");
    await expect(input).toHaveValue('@"周报/" ');
    await input.fill("阅读@会议");
    await expect(list).toContainText("会议 记录.md");
    await input.press("Enter");
    await expect(input).toHaveValue('阅读@"会议 记录.md" ');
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
    await page.getByLabel("指令", { exact: true }).click();
    expect(await page.getByRole("listbox").allTextContents()).toEqual(labels);
    await web.pressSequentially("model");
    await web.press("Enter");
    await web.pressSequentially("beta");
    await web.press("Space");
    await expect(page.locator(".modelSlot")).toContainText("beta");
    await web.fill("@");
    await expect(page.getByRole("listbox")).toContainText("docs/");
    await expect(page.getByRole("listbox")).toContainText("过去的会议");
    await page.screenshot({ path: info.outputPath("root.png") });
    await web.fill("@过去");
    await web.press("Space");
    await expect(web).toHaveValue(/引用对话：过去的会议.*你好/s);
    await expect(web).not.toHaveValue(/私密/);
  } finally {
    await app.close();
  }
});
