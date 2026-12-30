import { expect, test, vi, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  defineTool,
} from "@earendil-works/pi-coding-agent";
import { model } from "../apps/host/connection.js";
import { answer } from "./fixtures/response.mjs";

afterEach(() => vi.unstubAllGlobals());
async function probe(first: Response, queue?: "steer" | "followUp" | "abort") {
  const cwd = mkdtempSync(join(tmpdir(), "luban-boundary-"));
  const runtime = await ModelRuntime.create({
    modelsPath: null,
    credentials: new InMemoryCredentialStore(),
    refreshOnCreate: false,
  });
  await runtime.setRuntimeApiKey(model.provider, "fake");
  const settingsManager = SettingsManager.inMemory({
    retry: { enabled: false, provider: { maxRetries: 0 } },
  });
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce(answer("", {}, "finish_goal"));
  vi.stubGlobal("fetch", fetcher);
  let reminders = 0;
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir: cwd,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noContextFiles: true,
    noThemes: true,
    noPromptTemplates: true,
    extensionFactories: [
      (pi) => {
        pi.on("agent_before_settle", (e) => {
          if (
            e.outcome !== "completed" ||
            e.context.contextMessages.at(-1)?.role === "toolResult" ||
            reminders
          )
            return;
          reminders++;
          return {
            entries: [
              ...e.entries,
              {
                type: "custom_message",
                customType: "check",
                display: false,
                content: "check remaining",
              },
            ],
            continue: true,
          };
        });
      },
    ],
  });
  await loader.reload();
  const manager = SessionManager.inMemory(cwd);
  const customTools = ["finish_goal", "submit_plan", "other"].map((name) =>
    defineTool({
      name,
      label: name,
      description: name,
      parameters:
        name === "submit_plan"
          ? Type.Object({ plan: Type.String() })
          : Type.Object({}),
      async execute(_, args) {
        const message = manager
          .buildSessionContext()
          .messages.findLast((m) => m.role === "assistant");
        const single =
          message?.role === "assistant" &&
          message.content.filter((c) => c.type === "toolCall").length === 1;
        return {
          content: [
            { type: "text", text: name === "submit_plan" ? args.plan : "ok" },
          ],
          details: {},
          terminate: single && name !== "other",
        };
      },
    }),
  );
  const { session } = await createAgentSession({
    cwd,
    agentDir: cwd,
    model,
    modelRuntime: runtime,
    sessionManager: manager,
    resourceLoader: loader,
    settingsManager,
    customTools,
    tools: customTools.map((t) => t.name),
  });
  let queued = false;
  session.subscribe((e) => {
    if (e.type === "tool_execution_start" && queue && !queued) {
      queued = true;
      void (queue === "abort" ? session.abort() : session[queue]("extra"));
    }
  });
  try {
    await session.prompt("go");
    await session.waitForIdle();
    return {
      projected: manager
        .buildSessionProjection()
        .entries.at(-1)
        ?.messages.at(-1),
      count: fetcher.mock.calls.length,
      last: session.messages.at(-1)?.role,
      reminders,
      body: fetcher.mock.calls[1]?.[1].body,
    };
  } finally {
    session.dispose();
    await runtime.dispose();
    rmSync(cwd, { recursive: true, force: true });
  }
}
test("PG01 terminal tool", async () => {
  expect(await probe(answer("", {}, "finish_goal"))).toMatchObject({
    count: 1,
    last: "toolResult",
    reminders: 0,
  });
});
test("PG02 continuation only on normal end", async () => {
  const early = await probe(answer("early"));
  expect(early).toMatchObject({ count: 2, last: "toolResult", reminders: 1 });
  expect(early.body).toContain("check remaining");
  expect(
    await probe(new Response("unavailable", { status: 503 })),
  ).toMatchObject({ count: 1, reminders: 0 });
  expect(await probe(answer("", {}, "other"), "abort")).toMatchObject({
    count: 1,
    reminders: 0,
  });
});
async function batch(second: string) {
  const r = answer("", {}, "finish_goal");
  return new Response(
    (await r.text()).replace(
      '"tool_calls":[',
      '"tool_calls":[{"index":1,"id":"call2","type":"function","function":{"name":"' +
        second +
        '","arguments":"{}"}},',
    ),
    { headers: r.headers },
  );
}
test("PG03 mixed and duplicate batches and queue", async () => {
  expect(await probe(await batch("other"))).toMatchObject({
    count: 2,
    reminders: 0,
  });
  expect(await probe(await batch("finish_goal"))).toMatchObject({
    count: 2,
    reminders: 0,
  });
  for (const mode of ["steer", "followUp"] as const) {
    const r = await probe(answer("", {}, "finish_goal"), mode);
    expect(r).toMatchObject({ count: 2, reminders: 0 });
    expect(r.body).toContain("extra");
  }
});
test("PG31 Pi preserves a fragmented plan only as a final successful result", async () => {
  const plan = "# 实施\n" + "|甲|乙|\n".repeat(2000) + "```ts\nconst x=42\n```";
  const r = answer("", { plan }, "submit_plan");
  const chunks = (await r.text()).split("\n\n");
  const delta = JSON.parse(chunks[1].slice(6));
  const fn = delta.choices[0].delta.tool_calls[0].function;
  const tail = fn.arguments.slice(101);
  fn.arguments = fn.arguments.slice(0, 101);
  chunks[1] = "data: " + JSON.stringify(delta);
  delta.choices[0].delta.tool_calls = [
    { index: 0, function: { arguments: tail } },
  ];
  chunks.splice(2, 0, "data: " + JSON.stringify(delta));
  const first = await probe(
    new Response(chunks.join("\n\n"), { headers: r.headers }),
  );
  expect(first).toMatchObject({
    count: 1,
    projected: {
      role: "toolResult",
      toolName: "submit_plan",
      isError: false,
      content: [{ type: "text", text: plan }],
    },
  });
  for (const queue of ["steer", "followUp"] as const) {
    const next = await probe(answer("", { plan }, "submit_plan"), queue);
    expect(next.count).toBe(2);
    expect(next.body).toContain("extra");
    expect(next.projected.toolName).not.toBe("submit_plan");
  }
  for (const bad of [
    chunks
      .join("\n\n")
      .replace('"finish_reason":"tool_calls"', '"finish_reason":"length"'),
    (await batch("other").then((r) => r.text()))
      .replace("finish_goal", "submit_plan")
      .replaceAll('"arguments":"{}"', '"arguments":"{\\"plan\\":\\"x\\"}"'),
  ]) {
    const next = await probe(new Response(bad, { headers: r.headers }));
    expect(next.count).toBe(2);
    expect(next.projected.toolName).not.toBe("submit_plan");
  }
});
