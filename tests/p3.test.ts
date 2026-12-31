import { completeSimple, getModel } from "@earendil-works/pi-ai/compat";
import { afterEach, test, expect, vi } from "vitest";
import { Link, model } from "../apps/host/connection.js";
import { Work } from "../apps/host/work.js";
import { answer } from "./fixtures/response.mjs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
afterEach(() => vi.unstubAllGlobals());
function setup() {
  const data = mkdtempSync(join(tmpdir(), "luban-demo-"));
  return new Work(data, join(data, "fiction"), () => {});
}
const done = async (w: Work, id: string) => {
  await vi.waitFor(() => expect(w.view(id).running).toBe(false), {
    timeout: 5000,
  });
  expect(w.view(id).error).toBeUndefined();
  return w.view(id);
};
const baseUrl = "https://fiction.invalid/v1";
function events(...events: object[]) {
  return new Response(
    events
      .map(
        (event) =>
          (event.type ? "event: " + event.type + "\n" : "") +
          "data: " +
          JSON.stringify(event) +
          "\n\n",
      )
      .join(""),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}
function okResponse(api: string) {
  if (api === "openai-completions") return answer("OK");
  if (api === "google-generative-ai")
    return events({
      candidates: [
        {
          content: { role: "model", parts: [{ text: "OK" }] },
          finishReason: "STOP",
        },
      ],
    });
  if (api === "anthropic-messages")
    return events(
      {
        type: "message_start",
        message: { id: "1", usage: { input_tokens: 1, output_tokens: 0 } },
      },
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "text", text: "" },
      },
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text: "OK" },
      },
      { type: "content_block_stop", index: 0 },
      {
        type: "message_delta",
        delta: { stop_reason: "end_turn" },
        usage: { output_tokens: 1 },
      },
      { type: "message_stop" },
    );
  const item = {
    type: "message",
    role: "assistant",
    id: "msg_1",
    content: [{ type: "output_text", text: "OK", annotations: [] }],
  };
  return events(
    { type: "response.output_item.added", item: { ...item, content: [] } },
    {
      type: "response.content_part.added",
      part: { type: "output_text", text: "" },
    },
    { type: "response.output_text.delta", delta: "OK" },
    { type: "response.output_item.done", item },
    {
      type: "response.completed",
      response: { id: "r1", status: "completed", output: [item] },
    },
  );
}
test("Pi serializes the four custom protocols with literal credentials", async () => {
  const link = new Link("", async () => true);
  for (const [api, path] of [
    ["openai-completions", "chat/completions"],
    ["openai-responses", "responses"],
    ["anthropic-messages", "messages"],
    ["google-generative-ai", "streamgeneratecontent"],
  ]) {
    const mock = vi.fn(async () => okResponse(api));

    vi.stubGlobal("fetch", mock);
    const result = await link.configureOne("fake-secret", "demo", {
      name: "演练",
      api,
      baseUrl: api.startsWith("anthropic")
        ? "https://fiction.invalid"
        : baseUrl,
    });
    expect(result, api).toBe("");
    expect(mock).not.toHaveBeenCalled();
    await completeSimple(
      link.current(),
      {
        messages: [{ role: "user", content: "fiction", timestamp: Date.now() }],
      },
      { apiKey: link.credential(), maxRetries: 0 },
    );
    const [url, options] = mock.mock.calls[0];
    expect(String(url).toLowerCase()).toContain(
      baseUrl + "/" + (api.startsWith("google") ? "models/demo:" : "") + path,
    );
    expect(JSON.stringify([...new Headers(options.headers)])).toContain(
      "fake-secret",
    );
    expect(JSON.stringify(link.status())).not.toContain("fake-secret");
  }
  expect(link.status().choices).toHaveLength(4);
});
test("reject bad addresses and failed model discovery without replacing a working credential", async () => {
  const link = new Link("original", async () => true);
  const mock = vi.fn(async () => new Response("Rate limit", { status: 429 }));
  vi.stubGlobal("fetch", mock);
  for (const baseUrl of [
    "http://example.invalid",
    "https://a:b@example.invalid",
    "not-a-url",
    "https://example.invalid/?key=a",
  ])
    expect(
      await link.configureOne("fake", "demo", {
        api: "openai-completions",
        name: "演练",
        baseUrl,
      }),
    ).toContain("地址");
  expect(mock).not.toHaveBeenCalled();
  await expect(link.models("fake", { provider: "deepseek" })).rejects.toThrow(
    "请求过多",
  );
  expect(link.credential()).toBe("original");
});
test("two concurrent runs on one provider, selective clear and explicit switch", async () => {
  const w = setup(),
    link = new Link("first", async () => true);
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (url, opts) => {
    const body = JSON.parse(opts.body);
    const key = new Headers(opts.headers).get("authorization");
    requests.push(key + " " + body.messages.at(-1).content[0].text);
    if (key === "Bearer first")
      return new Promise((_, reject) =>
        opts.signal.addEventListener("abort", () => reject(Error("aborted"))),
      );
    return answer("done");
  });
  await link.configureOne("second");
  const selected = link.status().id;
  const a = w.start(
    "alpha",
    link.credential("original"),
    undefined,
    model,
    undefined,
    { connectionId: "original" },
  );
  expect(() => w.start("busy", link.credential(), a, model)).toThrow("当前会话正在运行");
  const b = w.start("beta", link.credential(), undefined, model, undefined, {
    connectionId: selected,
  });
  await vi.waitFor(
    () =>
      expect(requests.sort()).toEqual([
        "Bearer first alpha",
        "Bearer second beta",
      ]),
    { timeout: 3000 },
  );
  expect(w.directory(a)).toBe(w.directory(b));
  await w.stopConnection("original");
  await link.manage("original", true);
  expect(link.credential("original")).toBe("");
  expect(w.view(a).error).toContain("停止");
  await done(w, b);
  w.start("gamma", link.credential(), a, model, undefined, {
    connectionId: selected,
  });
  expect((await done(w, a)).connectionId).toBe(selected);
  expect(requests.at(-1)).toBe("Bearer second gamma");
});
import { createServer } from "node:http";
import { noRedirect } from "../apps/host/connection.js";
test("loopback redirect never reaches another origin", async () => {
  let leaked = false;
  const sink = createServer((_, res) => {
    leaked = true;
    res.end();
  });
  const origin = (s) => "http://127.0.0.1:" + s.address().port;
  const source = createServer((_, res) => {
    res.writeHead(307, { location: origin(sink) });
    res.end();
  });
  for (const s of [sink, source])
    await new Promise((r) => s.listen(0, "127.0.0.1", r));
  try {
    vi.stubGlobal("fetch", noRedirect(fetch));
    const link = new Link("", async () => true);
    await expect(
      link.models("fiction", {
        name: "test",
        baseUrl: origin(source),
        api: "openai-completions",
      }),
    ).rejects.toThrow();
    expect(leaked).toBe(false);
  } finally {
    source.close();
    sink.close();
  }
});
test("tool history cannot follow a text-only connection, original remains usable", async () => {
  const w = setup();
  const mock = vi
    .fn()
    .mockResolvedValueOnce(answer("", { path: "demo.md", content: "demo" }))
    .mockImplementation(() => answer("ok"));
  vi.stubGlobal("fetch", mock);
  const id = w.start("write", "one", undefined, model, undefined, {
    connectionId: "a",
  });
  await done(w, id);
  expect(() =>
    w.start("switch", "two", id, model, undefined, {
      connectionId: "b",
      allowTools: false,
    }),
  ).toThrow("历史含工具");
  expect(mock).toHaveBeenCalledTimes(2);
  w.start("continue", "one", id, model, undefined, { connectionId: "a" });
  await done(w, id);
  expect(mock.mock.calls[2][1].body).toContain("demo.md");
  const fresh = w.start("text", "two", undefined, model, undefined, {
    connectionId: "b",
    allowTools: false,
  });
  await done(w, fresh);
  expect(JSON.parse(mock.mock.calls[3][1].body).tools?.length ?? 0).toBe(0);
});
test("Pi steers after tools, follows up after completion, rejects stale tokens", async () => {
  const w = setup(),
    requests: string[] = [];
  let release;
  vi.stubGlobal("fetch", async (_, opts) => {
    requests.push(opts.body);
    if (requests.length === 1) await new Promise((r) => (release = r));
    return requests.length === 1
      ? answer("", { path: "test.md", content: "demo" })
      : answer("finished");
  });
  const id = w.start("start", "fiction"),
    token = w.view(id).runId!;
  await vi.waitFor(() => expect(release).toBeDefined());
  await w.supplement(id, token, "followUp", "after-next");
  await w.supplement(id, token, "steer", "adjust-now");
  expect(w.view(id).queued).toEqual(["adjust-now", "after-next"]);
  release();
  const v = await done(w, id);
  expect(v.queued).toBeUndefined();
  expect(v.unsent).toBeUndefined();
  expect(requests).toHaveLength(3);
  expect(requests[1]).toContain("test.md");
  expect(requests[1]).toContain("adjust-now");
  expect(requests[1]).not.toContain("after-next");
  expect(requests[2]).toContain("after-next");
  expect(v.messages.filter((m) => m.review)).toHaveLength(1);
  expect(v.messages.map((m) => m.role)).toEqual([
    "你",
    "工具结果",
    "你",
    "Luban",
    "你",
    "Luban",
  ]);
  await expect(w.supplement(id, token, "steer", "late")).rejects.toThrow(
    "已保留",
  );
  expect(w.history()).toHaveLength(1);
});
test("stop discards unconsumed input", async () => {
  const w = setup();
  let started = false;
  vi.stubGlobal(
    "fetch",
    (_, opts) =>
      new Promise((_, reject) => {
        started = true;
        opts.signal.addEventListener("abort", () => reject(Error()));
      }),
  );
  const id = w.start("start", "fiction"),
    token = w.view(id).runId!;
  await vi.waitFor(() => expect(started).toBe(true));
  await w.supplement(id, token, "followUp", "discard-this");
  await w.stop(id, token);
  expect(w.view(id).unsent).toEqual({ runId: token, texts: ["discard-this"] });
  vi.stubGlobal("fetch", async (_, opts) =>
    answer(opts.body.includes("discard-this") ? "bad" : "ok"),
  );
  w.start("resume", "fiction", id);
  expect((await done(w, id)).messages.at(-1)?.text).toBe("ok");
  expect(w.view(id).unsent).toBeUndefined();
});
test("manual Pi compaction keeps full history, locks sends and uses SDK totals", async () => {
  const w = setup();
  const withUsage = async (text: string) =>
    new Response(
      (await answer(text).text()).replaceAll(
        '"created":1',
        '"created":1,"usage":{"prompt_tokens":100,"completion_tokens":20,"total_tokens":120}',
      ),
    );
  vi.stubGlobal("fetch", () => withUsage("first"));
  const id = w.start("early note", "fiction");
  const initial = await done(w, id);
  expect(initial.usage).toMatchObject({
    total: 120,
    context: 120,
    window: model.contextWindow,
  });
  expect(initial.usage?.cost).toBeGreaterThan(0);
  w.start("x".repeat(100000), "fiction", id);
  await done(w, id);
  vi.stubGlobal("fetch", () => withUsage("summary-demo"));
  const compact = () =>
    w.start("", "fiction", id, model, undefined, { compact: true });
  compact();
  expect(() => w.start("busy", "fiction", id)).toThrow("当前会话正在运行");
  const view = await done(w, id);
  expect(view.messages[0].text).toBe("early note");
  expect(view.usage?.context).toBeUndefined();
  compact();
  await vi.waitFor(() => expect(w.view(id).running).toBe(false));
  expect(w.view(id).error).toContain("压缩");
  let body = "";
  vi.stubGlobal("fetch", (_, opts) => {
    body = opts.body;
    return answer("continued");
  });
  w.start("follow", "fiction", id);
  const result = await done(w, id);
  expect(body).toContain("summary-demo");
  expect(result.messages.at(-1)?.text).toBe("continued");
  expect(result.usage?.total).toBeUndefined();
  expect(result.usage?.cost).toBeUndefined();
});
import { discover } from "../apps/host/skills.js";
import { mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
test("only packaged and trusted user skills, collisions and broken skills do not block work", async () => {
  const data = mkdtempSync(join(tmpdir(), "luban-skills-")),
    user = join(data, "skills"),
    w = new Work(data, join(data, "demo"), () => {});
  const put = (root, name, desc) => {
    const folder = join(root, name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, "SKILL.md"),
      "---\nname: " + name + "\ndescription: " + desc + "\n---\n虚构技能",
    );
  };
  put(user, "sample", "demo-marker");
  put(user, "weekly-report", "collision-marker");
  put(user, "broken", "");
  const project = mkdtempSync(join(tmpdir(), "luban-project-"));
  put(join(project, ".pi/skills"), "unexpected", "project-marker");
  symlinkSync(
    join(project, ".pi/skills/unexpected"),
    join(user, "link"),
    "junction",
  );
  expect(discover(data).warnings.length).toBeGreaterThanOrEqual(3);
  const requests = [];
  vi.stubGlobal("fetch", async (_, opts) => {
    requests.push(opts.body);
    return answer("ok");
  });
  const folder = w.folders.choose(project);
  await done(w, w.start("hello", "fake", undefined, model, folder.id));
  expect(requests[0]).toContain("demo-marker");
  expect(requests[0]).not.toMatch(/project-marker|collision-marker/);
  rmSync(join(user, "sample"), { recursive: true });
  await done(w, w.start("second", "fake"));
  expect(requests[1]).not.toContain("demo-marker");
  expect(requests[1]).toContain("weekly-report");
});
test("Pi automatically compacts a full context, and the following turn can use the summary", async () => {
  const w = setup(),
    requests: string[] = [];
  vi.stubGlobal("fetch", async (_, opts) => {
    requests.push(opts.body);
    if (requests.length !== 2)
      return answer(requests.length === 1 ? "early" : "auto-summary");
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
  const id = w.start("early", "demo");
  await done(w, id);
  w.start("y".repeat(100000), "demo", id);
  const v = await done(w, id);
  expect(v.messages[0].text).toBe("early");
  expect(requests.length).toBeGreaterThan(2);
  w.start("resume", "demo", id);
  await done(w, id);
  expect(requests.at(-1)?.includes("auto-summary")).toBe(true);
});
function planResponse(api: string) {
  const name = "submit_plan",
    args = { plan: "保留报告原件" },
    json = JSON.stringify(args);
  if (api === "openai-completions") return answer("", args, name);
  if (api === "google-generative-ai")
    return events({
      candidates: [
        {
          content: { role: "model", parts: [{ functionCall: { name, args } }] },
          finishReason: "STOP",
        },
      ],
    });
  if (api === "anthropic-messages")
    return events(
      {
        type: "message_start",
        message: { id: "1", usage: { input_tokens: 1, output_tokens: 0 } },
      },
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "tool_use", name, id: "tool1", input: {} },
      },
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json: json },
      },
      { type: "content_block_stop", index: 0 },
      {
        type: "message_delta",
        delta: { stop_reason: "tool_use" },
        usage: { output_tokens: 1 },
      },
      { type: "message_stop" },
    );
  const item = {
    type: "function_call",
    name,
    arguments: json,
    id: "fc_1",
    call_id: "call_1",
  };
  return events(
    { type: "response.output_item.added", item: { ...item, arguments: "" } },
    { type: "response.function_call_arguments.delta", delta: json },
    { type: "response.output_item.done", item },
    {
      type: "response.completed",
      response: { id: "r1", status: "completed", output: [item] },
    },
  );
}
test.each([
  model,
  getModel("openai", "gpt-6-luna"),
  getModel("anthropic", "claude-sonnet-4-6"),
  getModel("google", "gemini-2.5-pro"),
])("PG38 $api discussion, plan, approval", async (m) => {
  const w = setup();
  const steps = [okResponse(m.api), planResponse(m.api), okResponse(m.api)];
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (_, init) => {
    requests.push(init.body);
    return steps.shift() ?? new Response("unexpected", { status: 400 });
  });
  const options = { mode: { plan: true } };
  const id = w.start("先澄清", "fake", undefined, m, undefined, options);
  expect((await done(w, id)).planId).toBeUndefined();
  expect(requests).toHaveLength(1);
  w.start("保留", "fake", id, m, undefined, options);
  const v = await done(w, id);
  expect(v.planId).toBeTruthy();
  expect(v.messages.at(-1).text).toBe("保留报告原件");
  expect(requests).toHaveLength(2);
  w.start("", "fake", id, m, undefined, { executePlan: v.planId });
  expect((await done(w, id)).messages.at(-1).text).toBe("OK");
  expect(requests).toHaveLength(3);
  expect(requests[2]).toContain("保留报告原件");
  await w.shutdown();
});
