import { afterEach, expect, test, vi } from "vitest";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  getModel,
  getModels,
  getProviders,
  clampThinkingLevel,
  getSupportedThinkingLevels,
} from "@earendil-works/pi-ai/compat";
import { Work } from "../apps/host/work.js";
import { Link, model } from "../apps/host/connection.js";
import { tools, Review } from "../apps/host/tools.js";
import { codingPolicy } from "../apps/host/coding-policy.js";
import { answer } from "./fixtures/response.mjs";

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "luban-policy-"));
  roots.push(root);
  const open = () =>
    new Work(join(root, "private"), join(root, "office"), () => {});
  const project = join(root, "项目");
  mkdirSync(project);
  return { open, w: open(), project };
}
async function done(w: Work, id: string) {
  await vi.waitFor(() => expect(w.view(id).running).toBe(false), {
    timeout: 6000,
    interval: 10,
  });
  return w.view(id);
}
const active = tools(() => process.cwd(), new Review(() => {}));
const base = { thinkingLevel: "off", append: [] };
test("catalog preserves effective baseline or selects a supported low/medium, never rounds up", () => {
  let count = 0;
  for (const p of getProviders())
    for (const m of getModels(p)) {
      const levels = getSupportedThinkingLevels(m);
      const current = clampThinkingLevel(m, "off");
      const selected = codingPolicy("C", m, active, "task").thinkingLevel;
      const effective = clampThinkingLevel(m, selected);
      if (
        levels.indexOf(effective) < levels.indexOf(current) ||
        (effective !== current && !["low", "medium"].includes(effective))
      )
        throw Error(m.provider + "/" + m.id);
      count++;
    }
  expect(count).toBeGreaterThan(10);
  for (const [m, expected] of [
    [model, "low"],
    [getModel("deepseek", "deepseek-v4-pro"), "off"],
    [getModel("openai", "gpt-6-luna"), "medium"],
    [getModel("openai", "gpt-5.2-pro"), "off"],
    [{ ...model, reasoning: false }, "off"],
  ] as const) {
    expect(codingPolicy("D", m, active, "task").thinkingLevel).toBe(expected);
  }
});
test("only real active Pi guidelines, no office, credentials or permission crossover", () => {
  const guidance = active
    .filter((t) => ["read", "write", "edit"].includes(t.name))
    .flatMap((t) => t.promptGuidelines ?? []);
  expect(guidance.length).toBe(4);
  const b = codingPolicy("B", model, [...active, ...active], "task");
  expect(b.thinkingLevel).toBe("off");
  expect(b.append.slice(1)).toEqual(guidance);
  expect(codingPolicy("C", model, active, "task")).toEqual({
    thinkingLevel: "low",
    append: [],
  });
  expect(codingPolicy(undefined, model, active, "task")).toEqual(base);
  expect(codingPolicy("A", model, active, "task")).toEqual(base);
  expect(codingPolicy("D", model, [], "task")).toEqual(base);
  for (const skill of ["xlsx", "docx", "pdf", "weekly-report"])
    expect(
      codingPolicy("D", model, active, " /skill:" + skill + "\n核对"),
    ).toEqual(base);
  expect(
    codingPolicy(
      "D",
      model,
      active.filter((t) => t.name === "read"),
      "task",
    ).append.slice(1),
  ).toEqual([guidance[0]]);
});

const marker = "以下规范适用于源码与普通文本";
const sse = (text: string) => answer(text);
test.each([
  ["deepseek", "deepseek-flash", "off", "low"],
  ["openai", "gpt-6-luna", "none", "medium"],
  ["anthropic", "claude-sonnet-4-6", "disabled", "medium"],
  ["google", "gemini-2.5-pro", 0, 8192],
] as const)(
  "four policy arms and custom fallback on %s",
  async (provider, id, baseLevel, candidate) => {
    const { w } = fixture();
    const known = getModel(provider, id)!;
    const link = new Link("", async () => true);
    expect(
      await link.configureOne("fiction", id, {
        name: "fixture",
        api: known.api,
        baseUrl: "https://example.invalid/v1",
      }),
    ).toBe("");
    const requests: any[] = [];
    vi.stubGlobal("fetch", async (_: string, opts: any) => {
      requests.push(JSON.parse(opts.body));
      return new Response('{"error":{"message":"fixture"}}', { status: 400 });
    });
    for (const m of [known, link.current()]) {
      const custom = m.provider.startsWith("custom-");
      let normal: any;
      for (const trial of [undefined, "A", "B", "C", "D"] as const) {
        const before = requests.length;
        const view = await done(
          w,
          w.start("demo", "fake", undefined, m, undefined, { trial }),
        );
        expect(view.error).toBeTruthy();
        expect(requests.length).toBe(before + 1);
        const request = requests.at(-1),
          raw = JSON.stringify(request);
        expect(raw.includes(marker)).toBe(trial === "B" || trial === "D");
        expect(raw).toContain("只用 office_read 和 office_write");
        expect(raw).toContain("weekly-report");
        const fields =
          provider === "google"
            ? request.generationConfig?.thinkingConfig?.thinkingBudget
            : provider === "anthropic"
              ? (request.output_config?.effort ?? request.thinking?.type)
              : provider === "openai"
                ? (request.input.findLast(
                    (v: any) => v.type === "configuration_update",
                  )?.reasoning.effort ?? request.reasoning?.effort)
                : (request.reasoning_effort ??
                  (request.thinking?.type === "disabled" ? "off" : undefined));
        expect(fields).toEqual(
          custom
            ? undefined
            : !trial
              ? provider === "deepseek"
                ? "high"
                : candidate
              : trial === "C" || trial === "D"
                ? candidate
                : baseLevel,
        );
        const declarations =
          request.tools ??
          request.input?.filter((v: any) => v.type === "additional_tools");
        expect(JSON.stringify(declarations)).toContain("office_write");
        if (!trial) normal = request;
        else
          expect(declarations).toEqual(
            normal.tools ??
              normal.input.filter((v: any) => v.type === "additional_tools"),
          );
        if (trial === "C") {
          for (const field of [
            "messages",
            "input",
            "instructions",
            "system",
            "systemInstruction",
            "contents",
          ])
            expect(request[field]).toEqual(normal[field]);
        }
      }
    }
  },
);
test("restore actual levels and remove addendum in resumed office turn, then re-enable", async () => {
  const { open, w, project } = fixture(),
    bodies: any[] = [];
  writeFileSync(join(project, "AGENTS.md"), "root-rule");
  const folder = await w.folders.openProject(
    { path: project },
    async () => true,
  );
  vi.stubGlobal("fetch", async (_: string, o: any) => {
    bodies.push(JSON.parse(o.body));
    return sse("OK");
  });
  const id = w.start("fix", "dummy", undefined, model, folder!.id, {
    trial: "D",
  });
  await done(w, id);
  const next = open();
  next.start("整理项目周报", "dummy", id);
  await done(next, id);
  next.start("again", "dummy", id, model, undefined, { trial: "D" });
  await done(next, id);
  expect(bodies.map((b) => b.reasoning_effort)).toEqual(["low", "high", "low"]);
  const system = bodies.map(
    (b) => b.messages.filter((m: any) => m.role === "system").at(-1).content,
  );
  expect(system[0]).toContain("root-rule");
  expect(system[0]).toContain(marker);
  expect(system[1]).toMatch(/Removed.*addendum/);
  expect(system[2]).toContain(marker);
  expect(bodies).toHaveLength(3);
});
test("plan, read, no tools and explicit office skills stay scoped", async () => {
  const { w } = fixture(),
    bodies: any[] = [];
  vi.stubGlobal("fetch", async (_: string, o: any) => {
    bodies.push(JSON.parse(o.body));
    return sse("OK");
  });
  for (const mode of [
    { plan: true },
    { permission: "read" },
    { permission: "none" },
  ] as const) {
    await done(
      w,
      w.start("sample", "fake", undefined, model, undefined, {
        trial: "D",
        mode,
      }),
    );
    const body = bodies.at(-1),
      disabled = "permission" in mode && mode.permission === "none";
    const prompt = body.messages[0].content;
    expect(prompt.includes(marker)).toBe(!disabled);
    expect(prompt).not.toContain("edits[].oldText");
    expect(body.tools?.map((t: any) => t.function.name) ?? []).toEqual(
      disabled ? [] : ["read", "ls", "find", "grep", "office_read", ...("plan" in mode ? ["submit_plan"] : [])],
    );
    expect(body.thinking.type).toBe(disabled ? "disabled" : "enabled");
  }
  for (const skill of ["xlsx", "weekly-report", "pdf", "docx"]) {
    await done(
      w,
      w.start(
        "/skill:" + skill + " test",
        "fake",
        undefined,
        model,
        undefined,
        { trial: "D" },
      ),
    );
    expect(JSON.stringify(bodies.at(-1))).not.toContain(marker);
    expect(bodies.at(-1).thinking.type).toBe("disabled");
  }
});

test("queue inherits a single run, model switch resolves again and manual compaction follows Pi", async () => {
  const { w } = fixture(),
    req: any[] = [];
  let release: () => void;
  vi.stubGlobal("fetch", async (_: string, opt: any) => {
    req.push(JSON.parse(opt.body));
    if (req.length === 1) {
      await new Promise<void>((r) => (release = r));
      return answer("", { path: "notes.txt", content: "task" });
    }
    return answer("continued");
  });
  const id = w.start("code", "k", undefined, model, undefined, {
    trial: "D",
    connectionId: "one",
  });
  const token = w.view(id).runId!;
  await vi.waitFor(() => expect(release).toBeDefined());
  await w.supplement(id, token, "followUp", "more");
  await w.supplement(id, token, "steer", "now");
  release!();
  expect((await done(w, id)).error).toBeUndefined();
  expect(req.map((b) => b.reasoning_effort)).toEqual(["low", "low", "low"]);
  expect(JSON.stringify(req.at(-1))).toContain("more");
  w.start(
    "x".repeat(100000),
    "k",
    id,
    getModel("deepseek", "deepseek-v4-pro"),
    undefined,
    { trial: "D", connectionId: "two" },
  );
  expect((await done(w, id)).error).toBeUndefined();
  expect(req.at(-1).thinking.type).toBe("disabled");
  w.start("back", "k", id, model, undefined, {
    connectionId: "one",
    trial: "D",
  });
  expect((await done(w, id)).error).toBeUndefined();
  expect(req.at(-1).reasoning_effort).toBe("low");
  const count = req.length;
  w.start("", "k", id, model, undefined, {
    compact: true,
    connectionId: "one",
    trial: "D",
  });
  expect((await done(w, id)).error).toBeUndefined();
  expect(req.length).toBeGreaterThan(count);
  for (const b of req.slice(count)) expect(b.reasoning_effort).toBe("high");
  w.start("normal", "k", id, model, undefined, { connectionId: "one" });
  expect((await done(w, id)).error).toBeUndefined();
  expect(req.at(-1).reasoning_effort).toBe("high");
});
test("automatic compaction runs in the Coding turn; subsequent ordinary run follows Pi", async () => {
  const { w, open } = fixture(),
    req: any[] = [];
  vi.stubGlobal("fetch", async (_: string, opt: any) => {
    req.push(JSON.parse(opt.body));
    if (req.length !== 2)
      return answer(req.length === 1 ? "early" : "fiction-summary");
    return new Response(
      (await answer("threshold").text()).replaceAll(
        '"created":1',
        '"created":1,"usage":{"prompt_tokens":' +
          (model.contextWindow - 200) +
          ',"completion_tokens":20,"total_tokens":' +
          (model.contextWindow - 180) +
          "}",
      ),
    );
  });
  const id = w.start("start", "k");
  await done(w, id);
  w.start("x".repeat(100000), "k", id, model, undefined, { trial: "D" });
  expect((await done(w, id)).error).toBeUndefined();
  expect(req.length).toBeGreaterThan(2);
  expect(req[2].reasoning_effort).toBe("low");
  const restored = open();
  restored.start("office", "k", id);
  expect((await done(restored, id)).error).toBeUndefined();
  expect(JSON.stringify(req.at(-1))).toContain("fiction-summary");
  expect(req.at(-1).reasoning_effort).toBe("high");
});

test("Responses preserves optional office fields on the official endpoint only", async () => {
  const { w } = fixture();
  const requests: any[] = [];
  vi.stubGlobal("fetch", async (_: string, o: any) => {
    requests.push(JSON.parse(o.body));
    return new Response("{}", { status: 400 });
  });
  for (const host of ["api.openai.com", "api.openai.com.example.invalid"]) {
    const link = new Link("", async () => true);
    expect(
      await link.configureOne("fake", "gpt-6-luna", {
        name: "fixture",
        baseUrl: "https://" + host + "/v1/",
        api: "openai-responses",
      }),
    ).toBe("");
    await done(w, w.start("stock.csv", "fake", undefined, link.current()));
    const body = requests.at(-1);
    expect(body.reasoning).toBeUndefined();
    for (const [name, field] of [
      ["office_read", "path"],
      ["office_write", "output"],
    ]) {
      const tool = body.tools.find((t: any) => t.name === name);
      expect(tool.strict).toBe(host === "api.openai.com" ? false : undefined);
      expect(tool.parameters.required).toEqual([field]);
    }
  }
});

test("model choice applies to ordinary, skill and tool-free requests at run start", async () => {
  const { project } = fixture();
  const link = new Link("", async () => true);
  await link.configureOne("fake", "gpt-6-luna", { provider: "openai" });
  const connectionId = link.status().id!;
  const w = new Work(
    join(project, "private"),
    join(project, "office"),
    () => {},
    link,
  );
  const requests: any[] = [];
  vi.stubGlobal("fetch", async (_: string, o: any) => {
    requests.push(JSON.parse(o.body));
    return new Response("{}", { status: 400 });
  });
  for (const [text, level] of [
    ["demo", "medium"],
    ["/skill:xlsx check", "low"],
    ["chat", "high"],
  ] as const) {
    expect(await link.setThinking(connectionId, level)).toBe("");
    const id = w.start(text, "fake", undefined, link.current(), undefined, {
      connectionId,
      allowTools: text !== "chat",
    });
    await link.setThinking(connectionId, "off");
    await done(w, id);
    const body = requests.at(-1);
    expect(
      body.input.findLast((v: any) => v.type === "configuration_update")
        ?.reasoning.effort ?? body.reasoning?.effort,
    ).toBe(level);
    expect(JSON.stringify(body)).not.toContain(marker);
  }
});

test("Pi default on a fresh run matches reset on a resumed session, including explicit off", async () => {
  const { project } = fixture();
  let raw = "";
  const link = new Link("", async (value) => {
    raw = value;
    return true;
  });
  await link.configureOne("fake", model.id, { provider: model.provider });
  const connectionId = link.status().id!;
  const open = (source: Link) =>
    new Work(
      join(project, "private"),
      join(project, "office"),
      () => {},
      source,
    );
  const w = open(link);
  const requests: any[] = [];
  vi.stubGlobal("fetch", async (_: string, opts: any) => {
    requests.push(JSON.parse(opts.body));
    return sse("ok");
  });
  const options = { connectionId };
  const id = w.start("普通", "fake", undefined, model, undefined, options);
  await done(w, id);
  expect(link.status().thinkingOverridden).toBe(false);
  expect(requests[0].reasoning_effort).toBe(link.status().thinking);
  expect(await link.setThinking(connectionId, "off")).toBe("");
  await done(w, w.start("明确关闭", "fake", id, model, undefined, options));
  expect(requests[1].thinking.type).toBe("disabled");
  const restored = new Link(raw, async () => true);
  expect(restored.status().thinkingOverridden).toBe(true);
  expect(restored.status().thinking).toBe("off");
  expect(await restored.setThinking(connectionId, null)).toBe("");
  const next = open(restored);
  await done(
    next,
    next.start(
      "/skill:weekly-report 周报",
      "fake",
      id,
      model,
      undefined,
      options,
    ),
  );
  expect(requests[2].reasoning_effort).toBe(requests[0].reasoning_effort);
  expect(restored.status().thinkingOverridden).toBe(false);
});
