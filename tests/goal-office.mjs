// Run after pnpm build. Use the packaged worker path and isolated synthetic data.
import { Work } from "../dist/host/work.js";
import { goalTrace } from "./fixtures/goal-trace.mjs";
import { answer } from "./fixtures/response.mjs";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import assert from "node:assert/strict";
const data = mkdtempSync(join(tmpdir(), "luban-goal-office-"));
const original = global.fetch;
const path = "汇总.xlsx";
const finish = () =>
  answer(
    "",
    {
      status: "completed",
      result: "核对完成",
    },
    "finish_goal",
  );
const steps = [
  answer(
    "",
    {
      output: path,
      rows: [
        ["名称", "金额"],
        ["甲", 10],
      ],
    },
    "office_write",
  ),
  finish(),
  answer("", { path }, "office_read"),
  finish(),
];
const requests = [];
global.fetch = async (_, init) => {
  requests.push(init.body);
  return steps.shift() ?? new Response("unexpected", { status: 400 });
};
try {
  const w = new Work(data, join(data, "p"), () => {});
  const id = w.start(
    "生成并核对汇总表",
    "fake",
    undefined,
    undefined,
    undefined,
    { mode: { goal: true } },
  );
  for (let i = 0; i < 500 && w.view(id).running; i++) await pause(20);
  const view = w.view(id);
  assert(!view.running);
  assert(existsSync(join(view.cwd, path)), JSON.stringify(view.messages));
  assert.equal(requests.length, 4);
  assert.deepEqual(goalTrace(data), [
    "office_write",
    "finish_goal:missing_readback",
    "office_read",
    "finish_goal:completed",
  ]);
  assert.equal(view.goalId, undefined);
  assert.equal(view.messages.at(-1).text, "核对完成");
  assert.match(requests[2], /请先回读/);
  assert.match(requests[3], /甲/);
  await w.shutdown();
  console.log("Office write, missing read, readback, finish verified");
} finally {
  global.fetch = original;
  rmSync(data, { force: true, recursive: true });
}
