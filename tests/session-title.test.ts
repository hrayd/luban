import { test, expect, vi, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Link, model } from "../apps/host/connection.js";
import { Work } from "../apps/host/work.js";
import { answer } from "./fixtures/response.mjs";
import { sessionTitle } from "../apps/host/session-title.js";

afterEach(() => vi.unstubAllGlobals());

async function setup(
  title: () => Promise<Response>,
  reply = async () => answer("主回复"),
) {
  const data = mkdtempSync(join(tmpdir(), "luban-title-"));
  const link = new Link("", async () => true);
  await link.configureOne("fiction-key");
  const connectionId = link.status().choices[0].id!;
  const open = () => new Work(data, join(data, "work"), () => {}, link);
  const work = open();
  const requests: any[] = [];
  const main: any[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (body.messages[0].content.startsWith("Create a concise title")) {
      requests.push(body);
      return title();
    }
    main.push(body);
    return reply();
  });
  const send = (text: string, id?: string) =>
    work.start(text, "fiction-key", id, model, undefined, {
      connectionId,
      materials: ["附件路径.md"],
    });
  return {
    work,
    open,
    send,
    requests,
    main,
    async close() {
      await work.shutdown();
      rmSync(data, { recursive: true, force: true });
    },
  };
}

test("title can arrive during generation and stays out of the transcript on resume", async () => {
  let finish!: () => void;
  const reply = new Promise<Response>((resolve) => {
    finish = () => resolve(answer("主回复"));
  });
  const t = await setup(
    async () => answer("**订单汇总**\n额外解释"),
    () => reply,
  );
  try {
    const id = t.send("请汇总订单");
    await vi.waitFor(() => expect(t.work.history()[0].title).toBe("订单汇总"));
    expect(t.work.view(id).running).toBe(true);
    const req = t.requests[0];
    expect(req.model).toBe(model.id);
    expect(req.messages).toHaveLength(2);
    expect(JSON.parse(req.messages[1].content)).toEqual(["请汇总订单"]);
    expect(req.tools).toBeUndefined();
    finish();
    await vi.waitFor(() => expect(t.work.running).toBe(false));
    expect(t.work.view(id).titleGeneratedAt).toBeGreaterThan(0);
    const restored = t.open().view(id);
    expect(restored.title).toBe("订单汇总");
    expect(restored.titleGeneratedAt).toBeUndefined();
    t.work.rename(id, "手动标题");
    expect(t.work.view(id).titleGeneratedAt).toBeUndefined();
    expect(t.work.view(id).messages.at(-1)?.text).toBe("主回复");
    t.send("继续", id);
    await vi.waitFor(() => expect(t.work.running).toBe(false));
    expect(t.requests).toHaveLength(1);
    expect(t.main).toHaveLength(2);
    expect(JSON.stringify(t.main)).not.toContain("订单汇总");
  } finally {
    finish();
    await t.close();
  }
});

test.each(["自动", "改名", "删除", "关闭"])(
  "slow title never blocks main response · %s",
  async (action) => {
    let finish!: () => void;
    const pending = new Promise<Response>((resolve) => {
      finish = () => resolve(answer("新标题"));
    });
    const t = await setup(() => pending);
    try {
      const id = t.send("原文");
      await vi.waitFor(() => expect(t.work.running).toBe(false));
      expect(t.requests).toHaveLength(1);
      expect(t.work.view(id).title).toBe("原文");
      expect(t.work.view(id).messages.at(-1)?.text).toBe("主回复");
      if (action === "改名") t.work.rename(id, "手动标题");
      if (action === "删除") t.work.remove(id);
      if (action === "关闭") await t.work.shutdown();
      finish();
      await new Promise((resolve) => setImmediate(resolve));
      const saved = t.open().history();
      if (action === "删除") expect(saved).toHaveLength(0);
      else
        expect(saved[0].title).toBe(
          action === "自动"
            ? "新标题"
            : action === "改名"
              ? "手动标题"
              : "原文",
        );
    } finally {
      finish();
      await t.close();
    }
  },
);

test("title failure stays silent and is never retried", async () => {
  const t = await setup(async () => new Response("", { status: 503 }));
  try {
    const id = t.send("初始问题");
    await vi.waitFor(() => expect(t.work.running).toBe(false));
    t.send("继续", id);
    await vi.waitFor(() => expect(t.work.running).toBe(false));
    expect(t.requests).toHaveLength(1);
    expect(t.work.view(id).title).toBe("初始问题");
    expect(t.work.view(id).error).toBeUndefined();
  } finally {
    await t.close();
  }
});
test("caps input at a UTF-8 boundary and rejects tool calls", async () => {
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    expect(JSON.parse(body.messages[1].content)[0]).toBe("中".repeat(1365));
    return answer("", { command: "echo bad" }, "bash");
  });
  expect.assertions(2);
  expect(
    await sessionTitle(
      "中".repeat(2000),
      model,
      "fake",
      new AbortController().signal,
    ),
  ).toBeUndefined();
});
