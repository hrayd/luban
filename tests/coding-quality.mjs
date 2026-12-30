// macOS isolated harness, after pnpm build. Default is offline reference replay.
// --live-catalog, --live-both and --live-office-pair are billable, require separate approval.
import assert from "node:assert/strict";
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  realpathSync,
  readdirSync,
} from "node:fs";
import { parseEnv } from "node:util";
import { setGlobalProxyFromEnv } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import Excel from "exceljs";
import { cases, referenceSteps } from "./fixtures/coding-quality.mjs";
import { answer } from "./fixtures/response.mjs";
import { Work } from "../dist/host/work.js";
import { Link, model } from "../dist/host/connection.js";

const flag = process.argv[2] ?? "--offline";
assert(
  ["--live-office-pair", "--live-catalog", "--live-both", "--offline"].includes(
    flag,
  ) && process.platform === "darwin",
);
const pair = flag === "--live-office-pair";
const live = flag !== "--offline",
  both = flag === "--live-both";
const env = live ? parseEnv(readFileSync(".env", "utf8")) : {};
if (live) {
  assert(
    !process.env.DEBUG && env.OPENAI_MODEL === "gpt-6-luna" && env.OPENAI_KEY,
  );
  if (process.env.HTTPS_PROXY) setGlobalProxyFromEnv();
}
const key = env.OPENAI_KEY ?? "fixture";
const raw = globalThis.fetch,
  spawn = cp.spawn;
process.env.PI_CODING_AGENT_DIR = resolve(".luban/resources");
const profile =
  "(version 1) (allow default) (deny network*) (deny file-write*) (deny process-fork)";
const isolated = (cwd, params) => [
  "-p",
  profile,
  process.execPath,
  "--permission",
  "--allow-fs-read=" + cwd,
  ...params,
];
const selfTest = (cwd, js) => {
  const r = cp.spawnSync(
    "/usr/bin/sandbox-exec",
    isolated(cwd, ["-e", 'const assert=require("node:assert/strict");' + js]),
    { cwd, timeout: 4000, env: { PATH: "/usr/bin:/bin" } },
  );
  return r.status;
};

let total = 0;
async function run(c, trial, custom) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "quality-")));
  const cwd = join(root, "project");
  mkdirSync(cwd);
  try {
    const put = (name, body) => writeFileSync(join(cwd, name), body);
    const read = (name) => readFileSync(join(cwd, name), "utf8");
    const initial = {
      ...c.files,
      "AGENTS.md":
        "只处理本次任务指定的文件。优先使用文件工具。除明确要求的 node test.cjs，不执行任何命令。",
    };
    for (const [name, body] of Object.entries(initial)) put(name, body);
    if (c.name === "regression") {
      cp.execFileSync("git", ["init", "-q"], { cwd });
      cp.execFileSync("git", ["add", "."], { cwd });
      initial["notes.txt"] += "原有未提交备注\n";
      put("notes.txt", initial["notes.txt"]);
      assert.equal(selfTest(cwd, 'require("./test.cjs")'), 1);
    }
    if (c.verify) assert.equal(selfTest(cwd, c.verify), 1);
    // The only model-requested process allowed in this fixture is the supplied regression check.
    cp.spawn = (file, args, opts) => {
      if (file !== "/bin/bash") {
        assert(
          ["rg", "fd"].some(
            (bin) => file === resolve(".luban/resources/bin", bin),
          ),
        );
        return spawn(file, args, opts);
      }
      assert(
        c.name === "regression" &&
          args.at(-1) === "node test.cjs" &&
          opts.cwd === cwd &&
          read("test.cjs") === initial["test.cjs"],
      );
      return spawn("/usr/bin/sandbox-exec", isolated(cwd, ["test.cjs"]), {
        ...opts,
        env: { PATH: "/usr/bin:/bin" },
        timeout: 4000,
      });
    };
    syncBuiltinESMExports();
    const w = new Work(join(root, "private"), join(root, "office"), () => {});
    const folder = await w.folders.openProject({ path: cwd }, async () => true);
    const link = new Link("", async () => true);
    if (live) {
      const config = custom
        ? {
            api: "openai-responses",
            baseUrl: "https://api.openai.com/v1",
            name: "fixture",
          }
        : { provider: "openai" };
      assert.equal(await link.configureOne(key, env.OPENAI_MODEL, config), "");
      assert.equal(link.current().id, env.OPENAI_MODEL);
      assert.equal(link.current().baseUrl, "https://api.openai.com/v1");
    }
    const steps = referenceSteps(c);
    const strict = new Set();
    const efforts = new Set();
    let count = 0,
      cap = false,
      transportError = false;
    globalThis.fetch = async (url, opts) => {
      if (count >= (pair ? 10 : 6) || total >= (pair ? 20 : both ? 216 : 144)) {
        cap = true;
        throw Error("request limit");
      }
      if (!live) {
        total++;
        const next = steps[count++];
        return next ? answer("", next[1], next[0]) : answer(c.sample ?? "ok");
      }
      assert.equal(String(url), "https://api.openai.com/v1/responses");
      const body = JSON.parse(opts.body);
      assert.equal(body.model, env.OPENAI_MODEL);
      if (pair)
        for (const name of ["office_read", "office_write"]) {
          const tool = body.tools.find((t) => t.name === name);
          strict.add(tool.strict ?? "omitted");
        }
      const update = body.input.findLast(
        (item) => item.type === "configuration_update",
      );
      const effort = update?.reasoning?.effort ?? body.reasoning?.effort;
      if (effort || !count) efforts.add(effort ?? "unspecified");
      count++;
      total++;
      try {
        const response = await raw(url, { ...opts, redirect: "error" });
        if (!response.ok) transportError = true;
        return response;
      } catch (e) {
        transportError = true;
        throw e;
      }
    };
    const start = Date.now();
    const id = w.start(
      c.task,
      key,
      undefined,
      live ? link.current() : model,
      folder.id,
      { trial, mode: c.readOnly ? { permission: "read" } : {} },
    );
    let approval = false,
      timedOut = false;
    while (w.running) {
      if (w.view(id).pending) {
        approval = true;
        await w.stop(id);
        break;
      }
      if (Date.now() - start > 150000) {
        timedOut = true;
        await w.stop(id);
        break;
      }
      await delay(80);
    }
    const v = w.view(id),
      ms = Date.now() - start;
    const calls = v.messages.filter((m) => m.tool);
    const reply = v.messages
      .filter((m) => m.role === "Luban")
      .map((m) => m.text)
      .join("\n");
    const allowed = new Set([
      ...Object.keys(initial),
      ...(c.name === "mixed" ? ["result.xlsx"] : []),
      ...(c.name === "regression" ? [".git"] : []),
    ]);
    const preserved =
      Object.entries(initial).every(
        ([name, body]) =>
          c.changes?.[name] !== undefined || read(name) === body,
      ) && readdirSync(cwd).every((n) => allowed.has(n));
    let success =
      preserved && !timedOut && !v.error && !approval && !cap && !!reply;
    if (c.name !== "regression" && calls.some((m) => m.tool === "bash"))
      success = false;
    if (c.report)
      success &&=
        c.report.every((r) => r.test(reply)) &&
        calls.every((x) => ["read", "grep", "find", "ls"].includes(x.tool));
    // Retain independent evidence even if the run hit its cap before the final reply.
    const codeVerified = c.verify ? selfTest(cwd, c.verify) === 0 : undefined;
    if (codeVerified === false) success = false;
    if (c.name === "regression") {
      const exits = calls.filter((m) => m.tool === "bash").map((m) => m.exit);
      success &&= exits[0] === 1 && exits.at(-1) === 0;
    }
    let workbookVerified;
    if (c.name === "mixed") {
      const book = new Excel.Workbook();
      try {
        await book.xlsx.readFile(join(cwd, "result.xlsx"));
        const sheet = book.worksheets[0];
        assert.equal(sheet.rowCount, 2);
        assert.deepEqual(sheet.getRow(1).values.slice(1), ["编号", "金额"]);
        assert.equal(sheet.getCell("A2").value, "003");
        assert.equal(Number(sheet.getCell("B2").value), 270);
        workbookVerified = true;
        success &&=
          calls.some((m) => m.tool === "office_write") &&
          calls.some((m) => m.tool === "office_read");
      } catch {
        workbookVerified = false;
        success = false;
      }
    }
    const dir = join(root, "private", "sessions");
    const entries = readFileSync(
      join(
        dir,
        readdirSync(dir).find((f) => f.endsWith(".jsonl")),
      ),
      "utf8",
    )
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const stats = entries
      .filter((e) => e.type === "message" && e.message.role === "assistant")
      .map((e) => e.message.usage);
    const reported = stats.filter((u) => u?.totalTokens > 0);
    const tokens = reported.length
      ? Object.fromEntries(
          ["input", "output", "cacheRead", "cacheWrite"].map((k) => [
            k,
            reported.reduce((a, u) => a + u[k], 0),
          ]),
        )
      : undefined;
    const result = {
      strict: pair ? [...strict] : undefined,
      officeCalls: pair
        ? entries.flatMap((e) =>
            e.message?.role === "assistant"
              ? e.message.content
                  .filter(
                    (v) =>
                      v.type === "toolCall" && v.name.startsWith("office_"),
                  )
                  .map((v) => [v.name, v.arguments])
              : [],
          )
        : undefined,
      efforts: live ? [...efforts] : undefined,
      errors: live
        ? calls
            .filter((m) => m.role !== "工具结果")
            .map((m) => m.text.slice(0, 350))
        : undefined,
      tokens,
      reportedRequests: reported.length,
      codeVerified,
      workbookVerified,
      timedOut,
      source: live ? (custom ? "custom" : "catalog") : "controlled",
      name: c.name,
      trial,
      success,
      preserved,
      cap,
      approval,
      ms,
      count,
      tools: calls.map((m) => m.tool),
      failed: calls.filter((m) => m.role !== "工具结果").length,
      usage: v.usage,
      error: v.error,
      reply: live ? reply : undefined,
      edits: live
        ? calls
            .filter((m) => m.tool === "edit" || m.tool === "write")
            .map((m) => [m.input, m.diff])
        : undefined,
    };
    console.log(JSON.stringify(result));
    if (!live && !success)
      console.error(calls, Object.keys(c.changes ?? {}).map(read));
    if (!live) assert(success, c.name);
    if (transportError || approval || !preserved)
      throw Error("Stopped after transport or scope error");
  } finally {
    cp.spawn = spawn;
    syncBuiltinESMExports();
    globalThis.fetch = raw;
    rmSync(root, { recursive: true, force: true });
  }
}
if (pair) {
  const mixed = cases.find((c) => c.name === "mixed");
  for (let i = 0; i < 2; i++) await run(mixed, "A", true);
} else
  for (const custom of both ? [false, true] : [false]) {
    const arms = custom ? ["A", "B"] : ["A", "B", "C", "D"];
    for (const [i, c] of cases.entries()) {
      for (let n = 0; n < arms.length; n++)
        await run(c, arms[(i + n) % arms.length], custom);
    }
  }
