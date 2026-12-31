// Explicit, billable packaged three-client acceptance. Never use the working tree as the project.
import { chromium, _electron } from "@playwright/test";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { promisify, parseEnv } from "node:util";
import { readFileSync, mkdtempSync, rmSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
const { OPENAI_KEY: key, OPENAI_MODEL: model } = parseEnv(
  readFileSync(".env", "utf8"),
);
assert(key && model && !process.env.DEBUG);
const exe = resolve("release/mac-arm64/Luban.app/Contents/MacOS/Luban");
const cli = resolve(exe, "../../Resources/cli/luban");
const data = mkdtempSync("/private/tmp/luban-three-");
const root = execFileSync(process.execPath, ["tests/fixtures/create.mjs"], {
  encoding: "utf8",
}).trim();
const cwd = realpathSync(join(root, "项目"));
const run = () => spawnSync(process.execPath, ["test.cjs"], { cwd }).status;
const read = (name) => readFileSync(join(cwd, name), "utf8");
const notes = read("notes.txt"),
  test = read("test.cjs");
const command = async (...args) =>
  (
    await promisify(execFile)(cli, args, {
      env: { ...process.env, LUBAN_DATA: data },
      timeout: 15000,
    })
  ).stdout.trim();
let app,
  browser,
  step = "launch";
try {
  assert.equal(run(), 1);
  app = await _electron.launch({
    executablePath: exe,
    args: ["--user-data-dir=" + data],
  });
  const desk = await app.firstWindow();
  step = "custom connection";
  await desk.getByText("连接模型").click();
  await desk.getByText("自定义 API").click();
  await desk.getByLabel("显示名").fill("云桥演练");
  await desk.getByLabel("协议").selectOption("openai-responses");
  await desk.getByLabel("Base URL").fill("https://api.openai.com/v1");
  await desk.getByLabel("API Key").fill(key);
  await desk.getByText("手动添加模型").click();
  await desk.getByLabel("模型 ID").fill(model);
  await desk.getByRole("button", { name: "添加", exact: true }).click();
  await desk.locator(".modelForm button[type=submit]").click();
  await desk
    .locator('button.model[title*="已保存"]')
    .waitFor({ timeout: 40000 });
  assert(!readFileSync(join(data, "connection.bin")).includes(key));
  await app.close();
  app = await _electron.launch({
    executablePath: exe,
    args: ["--user-data-dir=" + data],
  });
  const desktop = await app.firstWindow();
  await desktop.locator('button.model[title*="已保存"]').waitFor();
  await desktop
    .getByRole("option", { name: /weekly-report/ })
    .waitFor({ state: "attached", timeout: 5000 });
  step = "pair";
  const ticket = await app.evaluate(
    ({ Menu, shell }) =>
      new Promise((resolve) => {
        shell.openExternal = async (u) => resolve(u);
        Menu.getApplicationMenu().items[0].submenu.items[1].click();
      }),
  );
  browser = await chromium.launch({ channel: "chrome" });
  const web = await browser.newPage();
  await web.goto(ticket);
  await web.locator("textarea").waitFor();
  step = "cli submit";
  const id = await command(
    "submit",
    "-C",
    cwd,
    "修复加法演练。先用 bash 仅执行一次 node test.cjs 复现失败，用 read 读取 add.cjs 和 test.cjs，然后只用一次 edit 修复 add.cjs。不要改动其他文件，不要提交。完成后先不要复测，等我补充要求。",
  );
  assert.match(id, /^[a-z0-9-]+$/i);
  for (const p of [web, desktop]) await p.locator("nav button").first().click();
  step = "follow up";
  await desktop
    .locator("textarea")
    .fill(
      "修复后用 bash 仅运行一次 node test.cjs 复测，报告实际退出码，不再修改文件。",
    );
  await desktop
    .getByText("完成后发送", { exact: true })
    .click({ timeout: 10000 });
  await desktop.getByText(/修复后用 bash 仅运行一次/).first().waitFor({ timeout: 5000 });
  step = "browser tools";
  await web
    .locator(".tool summary")
    .filter({ hasText: "退出码 1" })
    .first()
    .waitFor({ timeout: 90000 });
  await web
    .locator(".tool summary")
    .filter({ hasText: "退出码 0" })
    .first()
    .waitFor({ timeout: 90000 });
  await web
    .getByRole("button", { name: "停止" })
    .waitFor({ state: "detached", timeout: 90000 });
  for (const p of [desktop, web]) {
    assert.equal(await p.evaluate(() => sessionStorage.current), id);
    assert.equal(await p.locator("nav button").count(), 1);
    assert.equal(await p.locator(".review").count(), 0);
  }
  step = "verify";
  const result = await command("show", id);
  assert(result.includes("退出码 1") && result.includes("退出码 0"));
  const history = JSON.parse(readFileSync(join(data, "history.json"), "utf8"));
  assert.equal(history.length, 1);
  assert.equal(history[0].cwd, cwd);
  assert(!readFileSync(history[0].file).includes(key));
  const calls = readFileSync(history[0].file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map(JSON.parse)
    .filter((e) => e.message?.role === "toolResult")
    .map((e) => e.message.toolName);
  console.log("tools", calls);
  assert.equal(calls.filter((t) => t === "edit").length, 1);
  assert.equal(calls.filter((t) => t === "bash").length, 2);
  assert.equal(read("notes.txt"), notes);
  assert.equal(read("test.cjs"), test);
  assert.equal(run(), 0);
  console.log(
    "PASS: custom restart, CLI, Chrome, desktop, one run, exit 1 -> 0, preserved notes",
  );
} catch (e) {
  console.error(
    "FAILED",
    step,
    e.name,
    e.stack?.split("\n").find((l) => l.includes("three-live.mjs")),
  );
  process.exitCode = 1;
} finally {
  await browser?.close();
  await app?.close();
  rmSync(data, { recursive: true, force: true });
  rmSync(root, { recursive: true, force: true });
}
