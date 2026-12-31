import { expect, test, vi, afterEach } from "vitest";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getModel } from "@earendil-works/pi-ai/compat";
import { systemPrompt } from "../apps/host/system-prompt.js";
import { toolGuidance } from "../apps/host/coding-policy.js";
import { Work } from "../apps/host/work.js";
import { model } from "../apps/host/connection.js";
import { answer } from "./fixtures/response.mjs";

const rootDirs: string[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const path of rootDirs.splice(0))
    rmSync(path, { recursive: true, force: true });
});
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "prompt-"));
  rootDirs.push(root);
  const open = () =>
    new Work(join(root, "private"), join(root, "office"), () => {});
  return { root, open, w: open() };
}
async function done(w: Work, id: string) {
  await vi.waitFor(() => expect(w.running).toBe(false), {
    interval: 10,
    timeout: 6000,
  });
  return w.view(id);
}
test("incomplete tool sets never instruct use of an unavailable tool", () => {
  for (const names of [
    [],
    ["read"],
    ["office_read"],
    ["read", "office_read"],
    ["read", "edit", "write"],
    ["office_write"],
  ]) {
    const text = systemPrompt(
      names.map((name) => ({ name })),
      { goal: true },
      false,
    );
    expect(text).toContain("技能和目标不能扩大本轮权限");
    for (const name of ["read", "write", "office_read", "office_write"])
      if (!names.includes(name))
        expect(text).not.toMatch(new RegExp("\\b" + name + "\\b"));
    if (names.length) expect(text).toContain("说明限制");
  }
});
test.each([
  model,
  getModel("openai", "gpt-6-luna"),
  getModel("anthropic", "claude-sonnet-4-6"),
  getModel("google", "gemini-2.5-pro"),
])("serialized prompt tracks tool scope on $api", async (m) => {
  const { w } = fixture();
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (_: string, o: any) => {
    requests.push(o.body);
    return new Response("{}", { status: 400 });
  });
  for (const [mode, allowTools, count] of [
    [{}, true, 9],
    [{ permission: "read" }, true, 5],
    [{ plan: true }, true, 5],
    [{ plan: true, permission: "none" }, true, 0],
    [{}, false, 0],
  ] as const) {
    const before = requests.length;
    const view = await done(
      w,
      w.start("goal-check", "fake", undefined, m, undefined, {
        mode: { ...mode, goal: true },
        allowTools,
      }),
    );
    expect(view.error).toBeTruthy();
    expect(requests).toHaveLength(before + 1);
    const raw = requests.at(-1)!;
    expect(raw).toContain("goal-check");
    expect(raw.includes("Plan 模式")).toBe("plan" in mode);
    expect(raw.includes("office_write")).toBe(count === 9);
    expect(raw.includes("原生 write")).toBe(count === 9);
    expect(raw.includes("office_read")).toBe(count > 0);
    expect(raw.includes("先用 read")).toBe(count > 0);
    expect(raw.includes("本轮工具已关闭")).toBe(!count);
    expect(raw.includes("本轮只读")).toBe(count === 5);
    expect(raw.includes("weekly-report")).toBe(count > 0);
    expect(raw).not.toContain("以下规范适用于源码与普通文本");
    if (count !== 9) expect(raw).not.toContain("edits[].oldText");
  }
});
test("effective prompt changes on restart, explicit skills do not grant write access", async () => {
  const { root, w, open } = fixture(),
    requests: any[] = [];
  const project = join(root, "project");
  mkdirSync(project);
  writeFileSync(join(project, "AGENTS.md"), "fiction-rule");
  const folder = await w.folders.openProject(
    { path: project },
    async () => true,
  );
  vi.stubGlobal("fetch", async (_: string, o: any) => {
    requests.push(JSON.parse(o.body));
    return answer("ok");
  });
  const id = w.start("first", "fake", undefined, model, folder!.id);
  await done(w, id);
  const next = open();
  for (const permission of ["read", "none", "standard"] as const) {
    const v = await done(
      next,
      next.start("/skill:weekly-report 核对", "fake", id, model, undefined, {
        mode: { permission },
      }),
    );
    expect(v.error).toBeUndefined();
    const body = requests.at(-1),
      prompt = body.messages.findLast((m: any) => m.role === "system").content;
    expect(JSON.stringify(body.messages.at(-1).content)).toContain("工作周报");
    expect(prompt.includes("office_write")).toBe(permission === "standard");
    expect(prompt.includes("本轮工具已关闭")).toBe(permission === "none");
    expect(prompt.includes("本轮只读")).toBe(permission === "read");
    expect(body.tools?.length ?? 0).toBe(
      permission === "standard" ? 9 : permission === "read" ? 5 : 0,
    );
    if (permission === "none")
      expect(prompt).toMatch(/Removed.*project_context/);
    if (permission === "standard") expect(prompt).toContain("fiction-rule");
  }
});

// Hold the model and permission constant while varying only the prompt addendum.
class GuidedWork extends Work {
  protected override prompt(...args: Parameters<Work["prompt"]>) {
    return { ...super.prompt(...args), append: toolGuidance(args[0]) };
  }
}

test.each([
  model,
  getModel("openai", "gpt-6-luna"),
  getModel("anthropic", "claude-sonnet-4-6"),
  getModel("google", "gemini-2.5-pro"),
])("Pi guidance adds no declarations or effort changes on $api", async (m) => {
  const { root, w } = fixture();
  const candidate = new GuidedWork(
    join(root, "test"),
    join(root, "office"),
    () => {},
  );
  const requests: any[] = [];
  vi.stubGlobal("fetch", async (_: string, o: any) => {
    requests.push(JSON.parse(o.body));
    return new Response("{}", { status: 400 });
  });
  for (const permission of ["standard", "read", "none"] as const) {
    for (const runner of [w, candidate])
      await done(
        runner,
        runner.start("task", "fake", undefined, m, undefined, {
          mode: { permission },
        }),
      );
    const [a, b] = requests.splice(0);
    const declaration = (r: any) =>
      r.tools ??
      r.input?.filter((item: any) =>
        ["configuration_update", "additional_tools"].includes(item.type),
      );
    expect(declaration(b)).toEqual(declaration(a));
    for (const key of [
      "reasoning_effort",
      "reasoning",
      "thinking",
      "generationConfig",
      "output_config",
    ])
      expect(b[key]).toEqual(a[key]);
    const text = JSON.stringify(b);
    expect(text.includes("以下规范适用于源码与普通文本")).toBe(
      permission !== "none",
    );
    expect(text.includes("Use edit for targeted changes")).toBe(
      permission === "standard",
    );
    expect(text.includes("Use read to examine files")).toBe(
      permission !== "none",
    );
  }
});

test.each([
  model,
  getModel("openai", "gpt-6-luna"),
  getModel("anthropic", "claude-sonnet-4-6"),
  getModel("google", "gemini-2.5-pro"),
])(
  "PG21 serializes only authorized Goal and Plan capabilities on $api",
  async (m) => {
    const { w } = fixture();
    const requests: string[] = [];
    vi.stubGlobal("fetch", async (_: string, init: any) => {
      requests.push(init.body);
      return new Response("{}", { status: 400 });
    });
    for (const [mode, tools, finish] of [
      [{}, true, false],
      [{ goal: true }, true, true],
      [{ goal: true, permission: "read" }, true, true],
      [{ plan: true, goal: true }, true, false],
      [{ plan: true }, false, false],
      [{ plan: true, permission: "none" }, true, false],
      [{ goal: true, permission: "none" }, true, false],
      [{ goal: true }, false, false],
    ] as const) {
      const count = requests.length;
      const v = await done(
        w,
        w.start("pg21-unique-body", "fake", undefined, m, undefined, {
          mode,
          allowTools: tools,
        }),
      );
      expect(v.error).toBeTruthy();
      expect(requests).toHaveLength(count + 1);
      const raw = requests.at(-1)!;
      expect(raw.split("pg21-unique-body")).toHaveLength(2);
      expect(raw.includes("finish_goal")).toBe(finish);
      const planning = "plan" in mode;
      const canRead = planning && tools && mode.permission !== "none";
      expect(raw.includes("只读探索")).toBe(canRead);
      for (const rule of [
        "同意局部取舍",
        "无法自行查明",
        "重新提交完整计划",
        "验收方法",
      ])
        expect(raw.includes(rule)).toBe(planning);
      expect(raw.includes("LUBAN_PLAN_READY")).toBe(planning && !canRead);
      expect(raw.includes("submit_plan")).toBe(canRead);
    }
  },
);
