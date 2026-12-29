// Packaged cold start against a controlled loopback provider, with an isolated user profile.
import { _electron } from "@playwright/test";
import { createServer } from "node:http";
import { execFile, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { promisify } from "node:util";
import {
  mkdtempSync,
  readFileSync,
  existsSync,
  statSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { answer } from "./fixtures/response.mjs";
const data = mkdtempSync("/tmp/luban-cli-"),
  project = mkdtempSync("/private/tmp/luban-nongit-");
const exe = resolve("release/mac-arm64/Luban.app/Contents/MacOS/Luban");
const cli = resolve(exe, "../../Resources/cli/luban");
const options = {
  env: { ...process.env, LUBAN_DATA: data },
  cwd: project,
  timeout: 40000,
};
const call = async (...args) =>
  (await promisify(execFile)(cli, args, options)).stdout.trim();
let count = 0;
const provider = createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const skill = raw.match(
    /<location>([^<]*weekly-report[^<]*)<\/location>/,
  )?.[1];
  const reply =
    ++count === 1
      ? answer("", { command: "rm demo.txt" }, "bash")
      : count === 2
        ? answer("", { command: "luban-fake-dependency" }, "bash")
        : count === 4
          ? answer("", { path: skill }, "read")
          : answer("done");
  res.setHeader("Content-Type", "text/event-stream");
  res.end(await reply.text());
});
provider.listen(0, "127.0.0.1");
await once(provider, "listening");
const file = join(data, "cli/instance.json");
const instance = () => JSON.parse(readFileSync(file, "utf8"));
let app, main;
try {
  writeFileSync(join(project, "demo.txt"), "fiction");
  app = await _electron.launch({
    executablePath: exe,
    args: ["--user-data-dir=" + data],
  });
  const page = await app.firstWindow();
  await page.getByText("连接模型").click();
  await page.getByText("自定义 API").click();
  await page.getByLabel("显示名").fill("虚构");
  await page
    .getByLabel("Base URL")
    .fill("http://127.0.0.1:" + provider.address().port + "/v1");
  await page.getByLabel("API Key").fill("fake-secret");
  await page.getByText("手动添加模型").click();
  await page.getByLabel("模型 ID").fill("demo");
  await page.getByRole("button", { name: "添加", exact: true }).click();
  await page.locator(".modelForm button[type=submit]").click();
  await page
    .locator('button.model[title*="已保存"]')
    .waitFor({ timeout: 10000 });
  assert(existsSync(file));
  const original = instance().pid;
  await app.close();
  app = undefined;
  assert(!existsSync(file));
  const id = await call("submit", "查看演练材料");
  const host = instance().pid;
  assert.notEqual(host, original);
  main = Number(
    execFileSync("ps", ["-o", "ppid=", "-p", String(host)])
      .toString()
      .trim(),
  );
  assert(
    execFileSync("ps", ["-o", "command=", "-p", String(main)])
      .toString()
      .includes(data),
  );
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(statSync(instance().socketPath).mode & 0o777, 0o600);
  assert(!readFileSync(file).includes("fake-secret"));
  console.log("cold start, private socket");
  await promisify(execFile)(exe, ["--user-data-dir=" + data], {
    timeout: 6000,
  });
  assert.equal(instance().pid, host);
  const follower = spawn(cli, ["show", id, "--follow"], options);
  try {
    const result = await Promise.race([
      once(follower.stdout, "data"),
      sleep(5000, undefined, { ref: false }),
    ]);
    assert(result?.[0].toString().includes("等待确认"));
  } finally {
    follower.kill("SIGINT");
  }
  assert((await call("show", id)).includes("等待确认"));
  assert((await call("stop", id)).includes("已停止"));
  assert(existsSync(join(project, "demo.txt")));
  console.log("single host, detached follow, explicit stop");
  const output = await call("submit", "运行依赖检查", "-f");
  assert(
    output.includes("luban-fake-dependency") &&
      output.includes("command not found"),
  );
  assert.equal(count, 3);
  const weekly = await call("submit", "周报演练", "-f");
  assert(weekly.includes("工作周报") && weekly.includes("SKILL.md"));
  console.log("non-Git, missing command", output.match(/退出码 \d+/)?.[0]);
} finally {
  if (app) await app.close();
  if (
    main > 1 &&
    execFileSync("ps", ["-o", "command=", "-p", String(main)])
      .toString()
      .includes(data)
  ) {
    process.kill(main, "SIGTERM");
    await sleep(1500);
  }
  provider.close();
  provider.closeAllConnections();
  if (!existsSync(file)) rmSync(data, { recursive: true, force: true });
  rmSync(project, { recursive: true, force: true });
}
