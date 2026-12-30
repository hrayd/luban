import { Goal, goalExtensions } from "../apps/host/goal.js";
import { planMarker } from "../apps/host/intent.js";
import { model } from "../apps/host/connection.js";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { afterEach, expect, vi, test } from "vitest";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Work } from "../apps/host/work.js";
import { answer } from "./fixtures/response.mjs";
const fixtures: string[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const d of fixtures.splice(0))
    rmSync(d, { recursive: true, force: true });
});
function setup(...answers: Response[]) {
  const data = mkdtempSync(join(tmpdir(), "luban-pg-"));
  fixtures.push(data);
  const open = () => new Work(data, join(data, "parent"), () => {});
  const work = open();
  const fetcher = vi.fn(
    async (_url: string, _init: { body: string }) =>
      answers.shift() ?? new Response("unexpected", { status: 400 }),
  );
  vi.stubGlobal("fetch", fetcher);
  const wait = async (id: string) => {
    await vi.waitFor(() => expect(work.view(id).running).toBe(false), {
      timeout: 4000,
      interval: 10,
    });
    return work.view(id);
  };
  const body = (i = 0) => JSON.parse(fetcher.mock.calls[i][1].body);
  const entries = () => {
    const d = join(data, "sessions");
    return readFileSync(join(d, readdirSync(d)[0]), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  };
  return { data, open, work, fetcher, wait, body, entries, answers };
}
test("PG05 separates manual and imported material lines", async () => {
  const { work, wait, body, fetcher } = setup(answer("ok"));
  const text = "整理\n材料：我的原文";
  const v = await wait(
    work.start(text, "fake", undefined, undefined, undefined, {
      materials: ["报告.xlsx"],
    }),
  );
  expect(v.messages[0].text).toBe(text + "\n材料：报告.xlsx");
  expect(JSON.stringify(body().messages.at(-1).content)).toContain(
    "材料：报告.xlsx",
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
});
test("PG06 bind original once", async () => {
  const { work, wait, body, entries } = setup(answer("plan"));
  const opts = { mode: { goal: true, plan: true }, materials: ["虚构.xlsx"] };
  const start = (text: string) =>
    work.start(text, "fake", undefined, undefined, undefined, opts);
  expect(() => start(" ")).toThrow();
  const text = "核对清单".repeat(300);
  await wait(start(text));
  const rows = entries();
  const goal = rows.find((e) => e.customType === "luban.intent.v1").data.goal;
  expect(rows.find((e) => e.id === goal.message).message.role).toBe("user");
  expect(goal.length).toBe(text.length);
  expect(goal.id).toBeTruthy();
  expect(JSON.stringify(body()).split(text)).toHaveLength(2);
});
const complete = (result = "交付结果") =>
  answer("", { status: "completed", result }, "finish_goal");
const opts = { mode: { goal: true } };
test("PG08 tool scope", async () => {
  for (const [options, enabled] of [
    [{}, false],
    [opts, true],
    [{ mode: { goal: true, permission: "read" } }, true],
    [{ mode: { goal: true, plan: true } }, false],
    [{ mode: { goal: true, permission: "none" } }, false],
    [{ ...opts, allowTools: false }, false],
  ] as const) {
    const { work, wait, body } = setup(enabled ? complete() : answer("ok"));
    await wait(
      work.start("task", "fake", undefined, undefined, undefined, options),
    );
    expect(JSON.stringify(body()).includes("finish_goal")).toBe(enabled);
    if (enabled) {
      const tool = body().tools.find((t) => t.function.name === "finish_goal");
      expect(Object.keys(tool.function.parameters.properties).sort()).toEqual([
        "result",
        "status",
      ]);
      expect(tool.function.description).not.toContain("证据");
    }
    if (options.mode?.permission === "read")
      expect(
        body()
          .tools.map((t) => t.function.name)
          .sort(),
      ).toEqual(["find", "finish_goal", "grep", "ls", "office_read", "read"]);
  }
});
async function duplicate() {
  const r = complete();
  return new Response(
    (await r.text()).replace(
      '"tool_calls":[',
      '"tool_calls":[{"index":1,"id":"call2","type":"function","function":{"name":"finish_goal","arguments":"{\\"status\\":\\"completed\\",\\"result\\":\\"other\\"}"}},',
    ),
    { headers: r.headers },
  );
}
test("PG09 terminal declarations", async () => {
  for (const [first, count, reason] of [
    [complete(), 1],
    [answer("", { status: "blocked", result: "缺少材料" }, "finish_goal"), 1],
    [complete("  "), 2, "empty_result"],
    [await duplicate(), 2, "multiple_tool_calls"],
    [answer("", { status: "invalid" }, "finish_goal"), 2],
    [
      new Response(
        (await complete().text()).replace(
          '"finish_reason":"tool_calls"',
          '"finish_reason":"length"',
        ),
        { headers: { "content-type": "text/event-stream" } },
      ),
      2,
      "truncated_call",
    ],
  ] as const) {
    const { work, wait, fetcher, entries } = setup(first, complete());
    await wait(
      work.start("task", "fake", undefined, undefined, undefined, opts),
    );
    expect(fetcher).toHaveBeenCalledTimes(count);
    if (reason === "truncated_call") {
      // Pi rejects length-limited tool calls before Host execution.
      expect(
        entries().find((e) => e.message?.role === "toolResult").message.isError,
      ).toBe(true);
    } else if (reason) {
      const failure = entries().find(
        (e) => e.message?.details?.status === "invalid",
      ).message;
      expect(failure.details.reason).toBe(reason);
      expect(failure.content[0].text).not.toContain(reason);
      expect(
        entries()
          .filter((e) => e.message?.role === "toolResult")
          .every((e) => e.message.toolName === "finish_goal"),
      ).toBe(true);
    }
    expect(
      entries().findLast((e) => e.type === "message").message.details.status,
    ).toMatch(/completed|blocked/);
  }
});
test("PG10 ordinary files and repaired failures do not require a read", async () => {
  const { work, wait, fetcher } = setup(
    answer("", { path: "../x", content: "no" }),
    answer("", { path: "tmp.md", content: "temp" }),
    answer("", { path: "note.md", content: "b" }),
    complete(),
  );
  const v = await wait(
    work.start("整理", "fake", undefined, undefined, undefined, opts),
  );
  expect(fetcher).toHaveBeenCalledTimes(4);
  expect(readFileSync(join(v.cwd, "note.md"), "utf8")).toBe("b");
  expect(v.messages.at(-1).text).toBe("交付结果");
});

test("PG24 only available Office outputs with current successful reads pass", async () => {
  const { data } = setup();
  const manager = SessionManager.inMemory(data);
  const goal = new Goal(
    manager,
    () => false,
    "run",
    data,
    () => {},
  );
  const call = {
    type: "toolCall",
    id: "f",
    name: "finish_goal",
    arguments: {},
  };
  manager.appendMessage({
    role: "assistant",
    content: [call],
    stopReason: "toolUse",
    timestamp: 1,
  });
  const declare = (status: "completed" | "blocked" = "completed") =>
    goal.tool().execute("f", { status, result: "结果" });
  const submit = async (status?: "completed" | "blocked") =>
    (await declare(status)).content[0].text;
  const observe = (
    toolName: string,
    path: string,
    details = {},
    isError = false,
  ) => {
    goal.observe({
      role: "assistant",
      content: [{ ...call, arguments: { path } }],
    });
    goal.observe({
      role: "toolResult",
      toolCallId: "f",
      toolName,
      details,
      isError,
    });
  };
  for (const output of ["a.xlsx", "b.xlsx"]) {
    writeFileSync(join(data, output), "file");
    observe("office_write", "source.xlsx", { output });
  }
  observe("office_read", "source.xlsx");
  observe("office_read", "a.xlsx", {}, true);
  observe("office_read", "a.xlsx", { truncated: true });
  expect((await declare()).details.reason).toBe("missing_readback");
  expect(await submit()).toContain("a.xlsx");
  expect(await submit("blocked")).toBe("结果");
  observe("office_read", "a.xlsx");
  observe("read", "b.xlsx", { truncation: { truncated: true } });
  expect(await submit()).toContain("b.xlsx");
  observe("read", "b.xlsx");
  expect((await declare()).details.reason).toBe("missing_readback");
  observe("office_read", "b.xlsx");
  expect(await submit()).toBe("结果");
  observe("edit", "a.xlsx");
  expect(await submit()).toContain("a.xlsx");
  observe("office_read", "a.xlsx");
  expect(await submit()).toBe("结果");
  rmSync(join(data, "a.xlsx"));
  expect((await declare()).details.reason).toBe("output_unavailable");
  manager.appendMessage({
    role: "assistant",
    content: [call],
    stopReason: "length",
    timestamp: 2,
  });
  expect((await declare()).details.reason).toBe("truncated_call");
});

test("PG11 missed declaration uses existing run", async () => {
  const { work, wait, body, fetcher } = setup(answer("准备执行"), complete());
  const id = work.start("核对", "fake", undefined, undefined, undefined, opts);
  expect(() => work.start("不可重叠", "fake", id)).toThrow();
  const v = await wait(id);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(body(1))).toContain("对照原目标和补充");
  expect(v.messages.map((m) => m.text).join("")).not.toContain(
    "对照原目标和补充",
  );
});
test("PG12 stop on missing or rejected declarations and tool errors", async () => {
  for (const response of [
    () => answer("等等"),
    () => complete(" "),
    () => answer("", { path: "missing" }, "read"),
    () => answer("", { status: "oops" }, "finish_goal"),
  ]) {
    const { work, fetcher, wait } = setup(
      ...Array.from({ length: 5 }, response),
    );
    const v = await wait(
      work.start("核对", "fake", undefined, undefined, undefined, opts),
    );
    expect(v.error).toContain("目标已暂停");
    expect(fetcher).toHaveBeenCalledTimes(3);
  }
  const { work, fetcher, wait } = setup(
    ...Array.from({ length: 4 }, () => answer("", { path: "." }, "ls")),
    answer("early"),
    complete(),
  );
  await wait(work.start("核对", "fake", undefined, undefined, undefined, opts));
  expect(fetcher).toHaveBeenCalledTimes(6);
});
test("PG27 unchanged reads do not renew the failure budget", async () => {
  const path = "note.md";
  const read = () => answer("", { path }, "read");
  const { work, wait, fetcher, entries } = setup(
    answer("", { path, content: "42" }),
    read(),
    complete(" "),
    read(),
    complete(" "),
    read(),
    complete(" "),
    complete(),
  );
  const v = await wait(
    work.start("核对", "fake", undefined, undefined, undefined, opts),
  );
  expect(v.error).toContain("目标已暂停");
  expect(fetcher).toHaveBeenCalledTimes(7);
  expect(entries().some((e) => e.customType === "luban.goal-check")).toBe(
    false,
  );
});
test("PG13 refusal timeout cancellation and transport failure", async () => {
  for (const choice of ["refuse", "timeout", "stop", "error"]) {
    const shell = process.platform === "win32" ? "powershell" : "bash";
    const { work, wait, fetcher } = setup(
      choice === "error"
        ? new Response("down", { status: 503 })
        : answer("", { command: "rm note.txt" }, shell),
      complete(),
    );
    const timer = global.setTimeout;
    if (choice === "timeout")
      vi.stubGlobal("setTimeout", (fn, ms, ...args) =>
        timer(fn, ms === 120000 ? 10 : ms, ...args),
      );
    const id = work.start(
      "核对",
      "fake",
      undefined,
      undefined,
      undefined,
      opts,
    );
    const file = join(work.directory(id), "note.txt");
    writeFileSync(file, "keep");
    if (choice === "refuse" || choice === "stop") {
      await vi.waitFor(() => expect(work.view(id).pending).toBeDefined());
      if (choice === "refuse")
        work.decide(id, work.view(id).pending!.id, false);
      else await work.stop(id);
    }
    const v = await wait(id);
    expect(v.error).toBeTruthy();
    if (choice === "timeout" || choice === "refuse")
      expect(v.error).toContain("目标已暂停");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(readFileSync(file, "utf8")).toBe("keep");
    vi.stubGlobal("setTimeout", timer);
  }
});
test("PG14 accept only final matching tool after followUp", async () => {
  const { work, wait, fetcher, entries, body } = setup(complete("替换答复"));
  let release;
  fetcher.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const id = work.start(
    "原目标",
    "fake",
    undefined,
    undefined,
    undefined,
    opts,
  );
  await vi.waitFor(() => expect(release).toBeDefined());
  await work.supplement(id, work.view(id).runId!, "followUp", "补充细节");
  release(complete("旧答复"));
  const v = await wait(id);
  expect(v.interrupted).toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(body(1))).toContain("补充细节");
  const rows = entries();
  const results = rows.filter((e) => e.customType === "luban.goal-result.v1");
  expect(results).toHaveLength(1);
  expect(
    rows.find((e) => e.id === results[0].data.entry).message.content[0].text,
  ).toBe("替换答复");
});
test("PG15 project delivery once across reopen", async () => {
  const { work, open, wait, data, entries, fetcher } = setup(
    answer("", { path: "结果.md", content: "正文" }),
    complete("最终交付"),
  );
  const id = work.start("工作", "fake", undefined, undefined, undefined, opts);
  const current = await wait(id);
  await work.shutdown();
  // Restore a pre-PG25 session without sending obsolete fields to the model.
  const rows = entries();
  const call = rows
    .flatMap((e) => e.message?.content ?? [])
    .find((c) => c.name === "finish_goal");
  call.arguments.evidence = [{ action: "write", path: "结果.md" }];
  const dir = join(data, "sessions");
  writeFileSync(
    join(dir, readdirSync(dir)[0]),
    rows.map((row) => JSON.stringify(row)).join("\n") + "\n",
  );
  const restored = open();
  for (const v of [current, restored.view(id)]) {
    expect(v.messages.filter((m) => m.text === "最终交付")).toHaveLength(1);
    expect(v.messages.at(-1).role).toBe("Luban");
    expect(v.messages[0].elapsedMs).toBeGreaterThanOrEqual(0);
    expect(v.messages.some((m) => m.file === "结果.md")).toBe(true);
    expect(v.messages.some((m) => m.tool === "finish_goal")).toBe(false);
    expect(v.messages.at(-1).review.files[0].path).toBe("结果.md");
  }
  expect(fetcher).toHaveBeenCalledTimes(2);
  await restored.shutdown();
});
test("PG16 blocked resume exit and stale client", async () => {
  const blocked = () =>
    answer("", { status: "blocked", result: "需要数据" }, "finish_goal");
  const { work, open, wait, entries, body } = setup(
    blocked(),
    complete(),
    blocked(),
    complete(),
  );
  const id = work.start(
    "原始任务",
    "fake",
    undefined,
    undefined,
    undefined,
    opts,
  );
  const first = await wait(id);
  expect(first.goalId).toBeTruthy();
  expect(open().view(id).goalId).toBe(first.goalId);
  const resume = { mode: { goal: true, goalId: first.goalId } };
  work.start("补充数据", "fake", id, undefined, undefined, resume);
  expect((await wait(id)).goalId).toBeUndefined();
  expect(JSON.stringify(body(1))).toContain("原始任务");
  expect(() =>
    work.start("继续", "fake", id, undefined, undefined, resume),
  ).toThrow("目标已变化");
  work.start("新目标", "fake", id, undefined, undefined, opts);
  const second = await wait(id);
  expect(second.goalId).not.toBe(first.goalId);
  expect(() => work.exitGoal(id, first.goalId!)).toThrow();
  work.exitGoal(id, second.goalId!);
  expect(open().view(id).goalId).toBeUndefined();
  work.start("普通", "fake", id);
  await wait(id);
  expect(body(3).tools.some((t) => t.function.name === "finish_goal")).toBe(
    false,
  );
});
test("PG17 resume after compaction and switch without replay", async () => {
  const { data, open, work, fetcher, wait, body } = setup(
    answer("检查"),
    answer("", { status: "blocked", result: "缺数据" }, "finish_goal"),
    complete(),
    answer("普通回复"),
  );
  const id = work.start(
    "原始目标甲",
    "fake",
    undefined,
    undefined,
    undefined,
    opts,
  );
  const goalId = (await wait(id)).goalId;
  const d = join(data, "sessions");
  const sm = SessionManager.open(join(d, readdirSync(d)[0]), d);
  sm.appendCompaction("摘要", null, 1200);
  const resumed = open();
  expect(resumed.view(id).goalId).toBe(goalId);
  expect(fetcher).toHaveBeenCalledTimes(2);
  const options = { mode: { goal: true, goalId }, connectionId: "other" };
  resumed.start(
    "继续",
    "fake",
    id,
    { ...model, id: "another-model" },
    undefined,
    options,
  );
  expect(() =>
    resumed.start("并发", "fake", id, model, undefined, options),
  ).toThrow();
  await vi.waitFor(() => expect(resumed.view(id).running).toBe(false));
  expect(JSON.stringify(body(2))).toContain("原始目标甲");
  expect(JSON.stringify(body(2))).not.toContain("对照原目标和补充");
  expect(resumed.view(id).goalId).toBeUndefined();
  resumed.start("普通", "fake", id, model, undefined, { connectionId: "new" });
  await vi.waitFor(() => expect(resumed.view(id).running).toBe(false));
  expect(JSON.stringify(body(3))).not.toContain("对照原目标和补充");
  expect(fetcher).toHaveBeenCalledTimes(4);
});
test("PG18 only actionable visible plan", async () => {
  for (const [reply, ready] of [
    ["先核实价格。\n" + planMarker, true],
    ["请提供材料？\n" + planMarker, false],
    ["讨论", false],
    ["~~~\n" + planMarker + "\n~~~", false],
    ["~~~\n" + planMarker, false],
  ] as const) {
    const { work, wait, open, body } = setup(answer(reply));
    const v = await wait(
      work.start("规划", "fake", undefined, undefined, undefined, {
        mode: { plan: true },
        allowTools: false,
      }),
    );
    expect(!!v.planId).toBe(ready);
    expect(open().view(v.id).planId).toBe(v.planId);
    if (ready) expect(v.messages.at(-1).text).toBe("先核实价格。");
    expect(body().tools ?? []).toEqual([]);
  }
});
test("PG19 bind latest plan exactly once", async () => {
  const { work, wait, fetcher, body } = setup(
    submit("初版"),
    submit("新版"),
    answer("交付"),
  );
  const plan = { mode: { plan: true, permission: "read" as const } };
  const id = work.start("规划", "fake", undefined, undefined, undefined, plan);
  const old = await wait(id);
  work.start("修改", "fake", id, undefined, undefined, plan);
  const latest = await wait(id);
  const execute = (
    executePlan: string,
    text = "",
    mode = { permission: "read" },
  ) =>
    work.start(text, "fake", id, undefined, undefined, { executePlan, mode });
  expect(() => execute(old.planId!)).toThrow();
  expect(() => execute(latest.planId!, "草稿")).toThrow();
  expect(() =>
    execute(latest.planId!, "", { permission: "standard" }),
  ).toThrow();
  expect(work.view(id).planning).toBe(true);
  execute(latest.planId!);
  expect(() => execute(latest.planId!)).toThrow();
  const v = await wait(id);
  expect(v.planId).toBeUndefined();
  expect(v.planning).toBeFalsy();
  expect(JSON.stringify(body(2).messages)).toContain("新版");
  expect(() => execute(latest.planId!)).toThrow();
  expect(fetcher).toHaveBeenCalledTimes(3);
});
test("PG23 write and read before first declaration", async () => {
  const path = "合计.md";
  const { work, wait, entries, fetcher } = setup(
    answer("", { path, content: "42" }),
    answer("", { path }, "read"),
    complete("合计 42 件"),
  );
  const v = await wait(
    work.start("写入并核对", "fake", undefined, undefined, undefined, opts),
  );
  expect(readFileSync(join(v.cwd, path), "utf8")).toBe("42");
  expect(fetcher).toHaveBeenCalledTimes(3);
  const tools = entries()
    .map((e) => e.message)
    .filter((m) => m?.role === "toolResult");
  expect(tools.map((m) => m.details?.status ?? m.toolName)).toEqual([
    "write",
    "read",
    "completed",
  ]);
  expect(v.messages.at(-1).text).toBe("合计 42 件");
});
const submit = (plan: string) => answer("", { plan }, "submit_plan");
test("PG33 Plan only exposes read tools and a single submission field", async () => {
  const { work, wait, body, entries, fetcher } = setup(
    submit(" "),
    submit("计划"),
  );
  await wait(
    work.start("工作", "fake", undefined, undefined, undefined, {
      mode: { plan: true, goal: true },
    }),
  );
  const tools = body().tools.map((t) => t.function);
  expect(tools.map((t) => t.name).sort()).toEqual([
    "find",
    "grep",
    "ls",
    "office_read",
    "read",
    "submit_plan",
  ]);
  expect(
    Object.keys(
      tools.find((t) => t.name === "submit_plan").parameters.properties,
    ),
  ).toEqual(["plan"]);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(
    entries()
      .filter((e) => e.message?.toolName === "submit_plan")
      .map((e) => e.message.details.submitted),
  ).toEqual([false, true]);
});
test("PG33 repeated invalid submissions stop", async () => {
  const { work, wait, fetcher } = setup(
    submit(" "),
    submit(" "),
    submit(" "),
    submit("x"),
  );
  const v = await wait(
    work.start("工作", "fake", undefined, undefined, undefined, {
      mode: { plan: true },
    }),
  );
  expect(v.error).toContain("计划提交未成功");
  expect(v.interrupted).toBe(false);
  expect(v.planId).toBeUndefined();
  expect(fetcher).toHaveBeenCalledTimes(3);
});
const planning = { mode: { plan: true } };
test("PG34 only final Plan delivery is visible after queued input", async () => {
  for (const kind of [
    "steer",
    "followUp",
    "stop",
    "error",
    "direct",
  ] as const) {
    const plan = "# 新计划\n" + "|测试|项目|\n".repeat(2000) + "```\nend\n```";
    const { work, open, wait, entries, fetcher } = setup(submit(plan));
    let release;
    fetcher.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const id = work.start(
      "规划",
      "fake",
      undefined,
      undefined,
      undefined,
      planning,
    );
    await vi.waitFor(() => expect(release).toBeDefined());
    if (kind === "steer" || kind === "followUp")
      await work.supplement(id, work.view(id).runId!, kind, "修改");
    if (kind === "stop") void work.stop(id);
    release(
      kind === "error"
        ? new Response("error", { status: 400 })
        : submit(kind === "direct" ? plan : "旧计划"),
    );
    const v = await wait(id);
    expect(work.running).toBe(false);
    expect(
      v.messages.some((m) => m.text === "旧计划" || m.tool === "submit_plan"),
    ).toBe(false);
    if (kind === "stop" || kind === "error") {
      expect(v.planId).toBeUndefined();
      continue;
    }
    expect(v.planId).toBeTruthy();
    expect(v.interrupted).toBe(false);
    expect(entries().find((e) => e.id === v.planId).message.toolName).toBe(
      "submit_plan",
    );
    for (const view of [v, open().view(id)])
      expect(view.messages.filter((m) => m.text === plan)).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledTimes(kind === "direct" ? 1 : 2);
  }
});
test("PG35 text-only fallback and compatibility after compaction", async () => {
  for (const options of [
    planning,
    { ...planning, allowTools: false },
    { mode: { plan: true, permission: "none" as const } },
  ]) {
    const { work, open, data, wait, fetcher } = setup(
      options === planning ? submit("原文") : answer("原文\n" + planMarker),
    );
    const id = work.start(
      "规划",
      "fake",
      undefined,
      undefined,
      undefined,
      options,
    );
    const v = await wait(id);
    expect(v.planId).toBeTruthy();
    const d = join(data, "sessions");
    const sm = SessionManager.open(join(d, readdirSync(d)[0]), d);
    sm.appendCompaction("摘要", null, 1200);
    const restored = open();
    expect(restored.view(id).messages.at(-1).text).toBe("原文");
    expect(() =>
      restored.start("", "fake", id, undefined, undefined, {
        executePlan: v.planId,
        mode: { permission: "none" },
      }),
    ).toThrow(/重新规划/);
    expect(fetcher).toHaveBeenCalledTimes(1);
  }
});
test("PG35 no textual shortcut or forced retry with tools", async () => {
  for (const reply of ["完整计划\n" + planMarker, "请提供材料？", "讨论"]) {
    const { work, wait, fetcher } = setup(answer(reply));
    const v = await wait(
      work.start("规划", "fake", undefined, undefined, undefined, planning),
    );
    expect(v.planId).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(1);
  }
});
test("PG36 execute a restored tool or legacy plan once with its original goal", async () => {
  for (const legacy of [false, true]) {
    const { work, open, wait, body, fetcher } = setup(
      legacy ? answer("保留原件\n" + planMarker) : submit("保留原件"),
      complete(),
    );
    const id = work.start("制定方案", "fake", undefined, undefined, undefined, {
      mode: { plan: true, goal: true },
      allowTools: !legacy,
    });
    const v = await wait(id);
    await work.shutdown();
    const restored = open();
    const options = {
      executePlan: v.planId,
      mode: { goal: true, goalId: v.goalId },
    };
    const start = (opt = options) =>
      restored.start("", "fake", id, undefined, undefined, opt);
    expect(() =>
      start({ ...options, mode: { goal: true, goalId: "stale" } }),
    ).toThrow();
    expect(() => start({ ...options, materials: ["材料.md"] })).toThrow();
    expect(restored.view(id).planId).toBeTruthy();
    start();
    expect(() => start()).toThrow();
    await vi.waitFor(() => expect(restored.view(id).running).toBe(false));
    expect(restored.view(id).messages.at(-1).text).toBe("交付结果");
    expect(restored.view(id).goalId).toBeUndefined();
    expect(JSON.stringify(body(1).messages)).toContain("保留原件");
    const names = body(1).tools.map((t) => t.function.name);
    expect(names).toContain("finish_goal");
    expect(names).not.toContain("submit_plan");
    expect(fetcher).toHaveBeenCalledTimes(2);
    await restored.shutdown();
  }
});
test("PG36 a plan from a different branch cannot be approved", async () => {
  const { work, wait, data, entries, fetcher } = setup(submit("原计划"));
  const id = work.start(
    "任务",
    "fake",
    undefined,
    undefined,
    undefined,
    planning,
  );
  const v = await wait(id);
  const d = join(data, "sessions");
  const sm = SessionManager.open(join(d, readdirSync(d)[0]), d);
  sm.branch(entries().find((e) => e.message?.role === "user").id);
  sm.appendCustomEntry("luban.intent.v1", { plan: true });
  expect(() =>
    work.start("", "fake", id, undefined, undefined, { executePlan: v.planId }),
  ).toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
});
test("Plan hides misplaced trailing protocol text without authorizing it", async () => {
  for (const allowTools of [true, false]) {
    const { work, wait, open } = setup(answer("保留原件。" + planMarker));
    const v = await wait(
      work.start("规划", "fake", undefined, undefined, undefined, {
        ...planning,
        allowTools,
      }),
    );
    expect(v.planId).toBeUndefined();
    expect(open().view(v.id).messages.at(-1).text).toBe("保留原件。");
  }
});
test("Goal context follows the first bound message across in-run compaction", async () => {
  let original: string | undefined;
  const extension = goalExtensions(undefined, () => original)[0];
  const context = extension.handlers.get("context")[0];
  const messages = [{ role: "user", content: "继续" }];
  expect((await context({ messages })).messages).toEqual(messages);
  original = "核对收据";
  const full = [
    { role: "user", content: "核对收据\n材料：a.csv" },
    ...messages,
  ];
  expect((await context({ messages: full })).messages).toEqual(full);
  const restored = await context({ messages });
  expect(restored.messages[0].content).toContain("核对收据");
  expect(restored.messages.at(-1)).toEqual(messages[0]);
});

test("Plan cannot reset the submission limit by repeating a directory listing", async () => {
  const mixed = async () => {
    const r = submit("错误混批");
    return new Response(
      (await r.text()).replace(
        '"tool_calls":[',
        '"tool_calls":[{"index":1,"id":"call2","type":"function","function":{"name":"ls","arguments":"{}"}},',
      ),
      { headers: r.headers },
    );
  };
  const { work, wait, fetcher } = setup(
    await mixed(),
    await mixed(),
    await mixed(),
    submit("不应执行"),
  );
  const v = await wait(
    work.start("规划", "fake", undefined, undefined, undefined, planning),
  );
  expect(v.planId).toBeUndefined();
  expect(v.error).toContain("计划提交未成功");
  expect(fetcher).toHaveBeenCalledTimes(3);
});
