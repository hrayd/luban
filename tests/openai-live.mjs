// Explicit, billable P1.8 check. Not collected by either automated suite.
import { chromium, _electron } from "@playwright/test";
import { parseEnv } from "node:util";
import { readFileSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";
const { OPENAI_KEY: key, OPENAI_MODEL: model } = parseEnv(
  readFileSync(".env", "utf8"),
);
assert(key && model && !process.env.DEBUG);
const dir = mkdtempSync(join(tmpdir(), "luban-openai-"));
const executablePath = resolve(
  "release/mac-arm64/Luban.app/Contents/MacOS/Luban",
);
const launch = () =>
  _electron.launch({ executablePath, args: ["--user-data-dir=" + dir] });
const history = () =>
  JSON.parse(readFileSync(join(dir, "history.json"), "utf8"));
const state = (p) =>
  p.evaluate(async () =>
    (
      await fetch("/api/state?id=" + (sessionStorage.current || ""), {
        headers: { Authorization: "Bearer " + sessionStorage.token },
      })
    ).json(),
  );
let app,
  browser,
  step = "launch";
async function send(page, text) {
  await page.locator("textarea").fill(text);
  await page.getByRole("button", { name: "发送" }).click();
  await page.waitForFunction(
    () =>
      sessionStorage.current && document.querySelector("textarea").value === "",
  );
  for (let i = 0; i < 240; i++) {
    const { view } = await state(page);
    assert(!view.pending);
    if (!view.running) {
      const results = view.messages
        .filter((m) => m.role.startsWith("工具"))
        .map((m) => [m.role, m.text.split(" · ")[0]]);
      console.log("tool results", results);
      if (view.error) console.log("UI", view.error);
      assert(!view.error && !view.interrupted);
      return view;
    }
    await page.waitForTimeout(500);
  }
  throw Error();
}
try {
  app = await launch();
  const p = await app.firstWindow();
  await p.getByRole("button", { name: "连接模型" }).click();
  await p.getByRole("combobox", { name: "服务商" }).selectOption("openai");
  await p.getByText(/发送至 api\.openai\.com/).waitFor();
  step = "save connection";
  await p.getByLabel("API Key").fill(key);
  await p.getByText("获取可用模型").click();
  await p.getByRole("button", { name: "取消全选" }).click();
  await p.getByRole("checkbox", { name: model, exact: true }).check();
  await p
    .getByRole("dialog")
    .getByRole("button", { name: "保存", exact: true })
    .click();
  await p.locator(".modelForm button[type=submit]").click();
  await p
    .locator('button.model[title*="已保存"], [role=alert]:not(:empty)')
    .first()
    .waitFor({ timeout: 50000 });
  const alert = await p.getByRole("alert").allTextContents();
  if (alert.length) console.log("UI", alert);
  await p.locator('button.model[title*="已保存"]').waitFor({ timeout: 3000 });
  assert(!readFileSync(join(dir, "connection.bin")).includes(key));
  console.log("saved", model);
  step = "first task";
  const first = await send(
    p,
    "云桥演练会议。蓝组负责场地，周三前确认。绿组准备道具，期限未定。橙组周五前完成彩排。请按蓝、绿、橙的顺序，每组一行，将负责人、事项、期限整理到「会议纪要.md」，缺少的期限写待确认。请用 write 创建，用 grep 搜索待确认，用 bash 执行 wc -l 会议纪要.md 核对行数。只操作这一份文件。",
  );
  const file = join(first.cwd, "会议纪要.md");
  const content = () => readFileSync(file, "utf8");
  const before = content();
  assert(!before.includes(key));
  console.log(before);
  for (const name of ["write", "grep", "bash"])
    assert(
      first.messages.some(
        (m) => m.role === "工具结果" && m.text.startsWith(name + " · "),
      ),
    );
  assert(before.indexOf("绿组") < before.indexOf("橙组"));
  await p.getByText("打开所在文件夹").click();
  await p.waitForTimeout(600);
  await app.close();
  app = undefined;
  assert.equal(content(), before);
  step = "restart";
  app = await launch();
  const desktop = await app.firstWindow();
  await desktop.locator('button.model[title*="已保存"]').waitFor();
  assert((await state(desktop)).connection.model === model);
  step = "menu";
  const ticket = await app.evaluate(
    ({ Menu, shell }) =>
      new Promise((resolve) => {
        shell.openExternal = async (url) => resolve(url);
        Menu.getApplicationMenu().items[0].submenu.items[1].click();
      }),
  );
  browser = await chromium.launch({ channel: "chrome" });
  const web = await browser.newPage();
  step = "browser pairing";
  await web.goto(ticket);
  await web.locator("nav button").first().click();
  await web.getByText("打开所在文件夹").waitFor();
  const resumed = (await state(web)).view;
  assert(resumed.id === first.id && resumed.cwd === first.cwd);
  step = "browser edit";
  const final = await send(
    web,
    "请用 edit 修改原来的会议纪要.md，把待确认事项移到最后，保留其他内容和格式，只改这一份文件。",
  );
  assert(final.id === first.id && final.cwd === first.cwd);
  const after = content();
  assert(!after.includes(key));
  console.log(after);
  assert(after.indexOf("绿组") > after.indexOf("橙组"));
  for (const t of [
    "蓝组",
    "绿组",
    "橙组",
    "周三",
    "周五",
    "待确认",
    "场地",
    "道具",
    "彩排",
  ])
    assert(before.includes(t) && after.includes(t));
  assert(
    final.messages.some(
      (m) => m.role === "工具结果" && m.text.startsWith("edit · "),
    ),
  );
  assert(
    history().length === 1 && !readFileSync(history()[0].file).includes(key),
  );
  console.log("PASS: persisted, resumed, edited");
} catch (e) {
  console.error(
    "FAILED",
    step,
    e.name,
    e.stack?.match(/openai-live.mjs:\d+:\d+/g),
  );
  if (existsSync(join(dir, "history.json"))) {
    const file = history()[0]?.file;
    if (file && existsSync(file)) {
      const log = readFileSync(file, "utf8");
      console.log("secret found in session:", log.includes(key));
      for (const line of log.trim().split("\n")) {
        const m = JSON.parse(line).message;
        if (m?.errorMessage)
          console.log(
            "model error",
            m.errorMessage.match(
              /401|403|400|429|timeout|network|fetch failed|not found|unsupported|invalid|limit/gi,
            ),
          );
      }
    }
  }
  process.exitCode = 1;
} finally {
  await browser?.close();
  await app?.close();
  rmSync(dir, { recursive: true, force: true });
}
