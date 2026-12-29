import { test, expect, _electron, type Page, type ElectronApplication } from "@playwright/test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
test.use({ channel: "chrome", headless: true });

async function browserTicket(app: ElectronApplication) {
  await app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()!.items[0].submenu!.items[1].click(),
  );
  await expect.poll(() => app.evaluate(() => global.browserTicket)).toBeTruthy();
  return app.evaluate(() => global.browserTicket);
}

test("desktop", { tag: "@foreground" }, async () => {
  const executablePath =
    process.env.LUBAN_EXE || createRequire(import.meta.url)("electron");
  const args = [
    ...(process.env.LUBAN_EXE ? [] : ["."]),
    "--user-data-dir=" + mkdtempSync(join(tmpdir(), "luban-")),
  ];
  const app = await _electron.launch({ args, executablePath });
  let url = "";
  try {
    const page = await app.firstWindow();
    await expect(page.locator("h1")).toBeVisible();
    expect(await (await app.browserWindow(page)).evaluate(win => win.isVisible())).toBe(true);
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
    expect(await (await app.browserWindow(reopened)).evaluate(win => win.isVisible())).toBe(true);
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
    await desktop.getByText("测试并保存").click();
    await expect(desktop.getByRole("alert")).toContainText("鉴权");
    await key.fill("controlled-only");
    await desktop.getByText("测试并保存").click();
    await expect(
      desktop.locator('button.model[title*="已验证 · 仅本次"]'),
    ).toBeVisible();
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
    await web.getByLabel("会话标题").fill("道具清单");
    await web.getByText("重命名").click();
    await desktop.getByLabel("按标题筛选").fill("道具");
    await expect(desktop.locator("nav button")).toHaveText("道具清单");
    await desktop.getByLabel("会话选项").click();
    await desktop.getByText("删除会话", { exact: true }).click();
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
                process.platform === "win32"
                  ? process.env.SystemRoot + "\\System32"
                  : "/usr/bin:/bin",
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
            const child = utilityProcess.fork(
              script,
              [app.getAppPath(), root],
              {
                env: {
                  PI_OFFLINE: "1",
                  PI_CODING_AGENT_DIR: process.resourcesPath + "/pi",
                  HOME: root,
                  USERPROFILE: root,
                },
              },
            );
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
      await expect(page.locator("aside")).not.toContainText(
        project.split("/").at(-1)!,
      );
      await app.evaluate(() => (global.trustChoice = 0));
      await page.locator("aside").getByText("打开项目").click();
      await expect(page.locator("footer")).toContainText(
        project.split("/").at(-1)!,
      );
      const count = await app.evaluate(() => global.trustPrompts);
      await page
        .locator(".recent button")
        .filter({ hasText: project.split("/").at(-1)! })
        .click();
      await expect(page.locator("button.workspace")).toBeEnabled();
      expect(await app.evaluate(() => global.trustPrompts)).toBe(count);
      await page.locator("textarea").fill("虚构草稿");
      await page.getByRole("button", { name: "连接模型" }).click();
      await page.getByRole("button", { name: "返回", exact: true }).click();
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
    }
    expect(
      (await import("node:fs")).existsSync(join(dir, "Luban 工作区")),
    ).toBe(false);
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
    await desktop.getByText("测试并保存").click();
    await desktop.locator("textarea").fill("整理会议");
    await desktop.getByRole("button", { name: "发送" }).click();
    await expect(desktop.getByText("纪要已生成")).toBeVisible();
    await desktop.locator("textarea").fill("继续");
    await desktop.getByRole("button", { name: "发送" }).click();
    await expect(desktop.getByText("允许一次")).toBeVisible();
    await web.goto(await browserTicket(app));
    await web.locator(".recent button").first().click();
    await web.locator("textarea").fill("保留这一项");
    await web.getByRole("button", { name: "发送" }).click();
    await expect(web.getByText("查看占用会话")).toBeVisible();
    await expect(web.locator("textarea")).toHaveValue("保留这一项");
    await web.getByText("查看占用会话").click();
    await web.getByText("拒绝").click();
    await expect(desktop.getByText("已保留原件")).toBeVisible();
    await web.locator(".recent button").first().click();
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
    await desktop.getByText("测试并保存").click();
    await expect(
      desktop.locator('button.model[title*="已验证 · 仅本次"]'),
    ).toBeVisible();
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
    await expect(desktop.locator("html")).toHaveAttribute(
      "data-theme",
      nextTheme,
    );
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
    await expect(recovered.locator("html")).toHaveAttribute(
      "data-theme",
      nextTheme,
    );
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
    expect(readFileSync(join(snapshot.view.cwd, "会议纪要.md"), "utf8")).toBe(
      "绿组待确认",
    );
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
    await page.getByText("测试并保存").click();
    await page.locator("textarea").fill("虚构纪要");
    await page.getByRole("button", { name: "发送" }).click();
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
  expect(readFileSync(join(item.cwd, "会议纪要.md"), "utf8")).toBe(
    "绿组待确认",
  );
});
test("selected and pasted screenshots stay local for a text model", async () => {
  const dir = mkdtempSync(join(tmpdir(), "luban-"));
  const app = await _electron.launch({
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir],
  });
  try {
    const page = await app.firstWindow();
    await page.getByText("连接模型").click();
    await page.locator("select").selectOption("deepseek-v4-pro");
    await page.getByLabel("API Key").fill("controlled-only");
    await page.getByText("测试并保存").click();
    await page.locator("textarea").fill("描述截图");
    await page
      .locator("input[type=file]")
      .setInputFiles("tests/fixtures/inventory.png");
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
    args: ["tests/fixtures/desktop.cjs", "--user-data-dir=" + dir, ...(web ? [] : ["--luban-visible-test"])],
  });
  try {
    const desktop = await app.firstWindow();
    // Electron's native confirm needs a visible parent. Exercise the same
    // confirmation in headless Chrome during routine regression.
    if (web) await web.goto(await browserTicket(app));
    const page = web ?? desktop;
    const settings = page.getByRole("button", { name: "设置", exact: true });
    const draft = page.locator("textarea");
    async function add(token: string) {
      await settings.click();
      await page.getByLabel("API Key").fill(token);
      await page.getByText("测试并保存").click();
      await expect(draft).toBeVisible();
    }
    await add("first-fiction");
    await draft.fill("写入纪要");
    await page.getByRole("button", { name: "发送" }).click();
    await expect(page.getByText("纪要已生成")).toBeVisible();
    await draft.fill("保留的要求");
    await add("second-fiction");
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
      await route.fulfill({ response, json: s });
    });
    await web.goto(await browserTicket(app));
    const workspace = web.locator("button.workspace"),
      model = web.locator("button.model");
    await workspace.click();
    const list = web.locator(".projectList");
    expect(
      await list.evaluate(
        (el) => el.scrollHeight > el.clientHeight && el.clientHeight > 0,
      ),
    ).toBe(true);
    await list.locator("button").last().scrollIntoViewIfNeeded();
    await expect(
      web.getByRole("button", { name: "新建项目" }),
    ).toBeInViewport();
    await web
      .locator(".choices:popover-open button")
      .filter({ hasText: name })
      .click();
    await expect(web.locator(".projectName")).toHaveText(name);
    await web.locator("textarea").fill("虚构演练");
    await expect(web.locator(".destination")).toContainText("demo.invalid");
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
        await expect(web.locator("main")).toHaveClass(
          width <= 680 ? "collapsed" : "",
        );
        await expect(web.locator(".skill")).toBeVisible();
        const overflow = await web.evaluate(() =>
          ["body", "footer", ".toolbar", ".home", ".workspaceBar"].filter(
            (q) => {
              const el = document.querySelector(q)!;
              return el.scrollWidth > el.clientWidth + 1;
            },
          ),
        );
        expect(overflow).toEqual([]);
        const send = await web
          .getByRole("button", { name: "发送" })
          .boundingBox();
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
  } finally {
    await app.close();
  }
});
