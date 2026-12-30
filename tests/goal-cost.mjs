// Run after pnpm build. Transport is synthetic unless --live is explicitly requested.
import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { parseEnv } from "node:util";
import { getModel } from "@earendil-works/pi-ai/compat";
import { Work } from "../dist/host/work.js";
import { goalTrace } from "./fixtures/goal-trace.mjs";
import { answer } from "./fixtures/response.mjs";

const live = process.argv[2] === "--live";
const env = live ? parseEnv(readFileSync(".env", "utf8")) : {};
if (live)
  assert(
    env.OPENAI_MODEL === "gpt-6-luna" && env.OPENAI_KEY && !process.env.DEBUG,
  );
const model = live ? getModel("openai", env.OPENAI_MODEL) : undefined;
if (live) assert(model);
const raw = globalThis.fetch;
let total = 0;
const path = "合计.md";
async function compare(file, goal) {
  const root = mkdtempSync(join(tmpdir(), "luban-cost-"));
  const w = new Work(root, join(root, "project"), () => {});
  const result = "合计 42 件";
  const task =
    "甲组 17 件，乙组 25 件。" +
    (file
      ? "将合计数量写入合计.md，回读核实，答复合计数量。只用 write 和 read。"
      : "仅答复合计数量，无需操作文件。");
  const steps = live
    ? []
    : [
        ...(file
          ? [
              answer("", { path, content: result }),
              answer("", { path }, "read"),
            ]
          : []),
        goal
          ? answer("", { status: "completed", result }, "finish_goal")
          : answer(result),
      ];
  const http = [];
  let requests = 0,
    bytes = 0;
  globalThis.fetch = async (url, init) => {
    if (++total > 16) throw Error("请求上限");
    requests++;
    bytes += Buffer.byteLength(init.body);
    if (!live)
      return steps.shift() ?? new Response("unexpected", { status: 400 });
    assert.equal(new URL(url).origin, "https://api.openai.com");
    assert.equal(JSON.parse(init.body).model, model.id);
    const response = await raw(url, { ...init, redirect: "error" });
    http.push(response.status);
    return response;
  };
  try {
    const start = performance.now();
    const id = w.start(
      task,
      env.OPENAI_KEY ?? "fixture",
      undefined,
      model,
      undefined,
      { mode: { goal } },
    );
    while (w.view(id).running) {
      if (performance.now() - start > 120000 || w.view(id).pending) {
        await w.stop(id);
        break;
      }
      await pause(10);
    }
    const v = w.view(id);
    const trace = goalTrace(root);
    const correct =
      (!goal || trace.at(-1) === "finish_goal:completed") &&
      !v.error &&
      !v.interrupted &&
      !v.goalId &&
      v.messages.at(-1)?.role === "Luban" &&
      v.messages.at(-1).text.includes("42") &&
      (!file ||
        (readFileSync(join(v.cwd, path), "utf8").includes("42") &&
          v.messages.some((m) => m.tool === "read" && m.text.includes("42"))));
    console.log(
      JSON.stringify({
        live,
        file,
        goal,
        requests,
        http,
        trace,
        bytes,
        ms: Math.round(performance.now() - start),
        tokens: v.usage?.total ?? null,
        cost: v.usage?.cost ?? null,
        correct,
      }),
    );
    assert(correct);
    if (!live) {
      assert.equal(requests, file ? 3 : 1);
      assert.deepEqual(trace, [
        ...(file ? ["write", "read"] : []),
        ...(goal ? ["finish_goal:completed"] : []),
      ]);
    }
  } finally {
    await w.shutdown();
    globalThis.fetch = raw;
    rmSync(root, { recursive: true, force: true });
  }
}
for (const file of [false, true])
  for (const goal of [false, true]) await compare(file, goal);
