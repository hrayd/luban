import { test, expect, vi, afterEach } from "vitest";
import {
  mkdtempSync,
  readFileSync,
  existsSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { getModel } from "@earendil-works/pi-ai/compat";
import { Work } from "../apps/host/work.js";
afterEach(() => vi.unstubAllGlobals());
import { answer } from "./fixtures/response.mjs";
test("Pi writes, streams, restores and stops", async () => {
  const data = mkdtempSync(join(tmpdir(), "luban-")),
    parent = join(data, "示例 空格");
  let updates = 0;
  const work = new Work(data, parent, () => updates++);
  expect(existsSync(parent)).toBe(false);
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      answer("", { path: "会议纪要.md", content: "绿组待确认" }),
    )
    .mockResolvedValueOnce(answer("已完成"));
  vi.stubGlobal("fetch", fetcher);
  const id = work.start("整理", "fake-key");
  await vi.waitFor(() => expect(work.view(id).running).toBe(false), {
    timeout: 4000,
  });
  const view = work.view(id);
  expect(view.error).toBeUndefined();
  expect(readFileSync(join(view.cwd, "会议纪要.md"), "utf8")).toBe(
    "绿组待确认",
  );
  expect(updates).toBeGreaterThan(4);
  mkdirSync(join(view.cwd, ".pi/extensions"), { recursive: true });
  writeFileSync(
    join(view.cwd, ".pi/extensions/bad.js"),
    'throw Error("foreign")',
  );
  writeFileSync(join(view.cwd, "AGENTS.md"), "foreign-marker");
  const restored = new Work(data, parent, () => {});
  expect(restored.view(id).messages.at(-1)?.text).toBe("已完成");
  expect(() =>
    restored.start("继续", "fake-key", id, getModel("openai", "gpt-6-luna")!),
  ).toThrow("请恢复此会话的模型连接");
  expect(fetcher).toHaveBeenCalledTimes(2);
  fetcher.mockResolvedValueOnce(answer("继续完成"));
  restored.start("继续", "fake-key", id);
  await vi.waitFor(() => expect(restored.view(id).running).toBe(false));
  expect(restored.view(id).messages.at(-1)?.text).toBe("继续完成");
  expect(JSON.stringify(fetcher.mock.calls)).not.toContain("foreign-marker");
  fetcher.mockImplementation(
    (_url, init) =>
      new Promise((_, reject) =>
        init.signal.addEventListener("abort", () => reject(Error("stop"))),
      ),
  );
  const other = restored.start("新任务", "fake-key");
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(4));
  expect(restored.view(other).cwd).not.toBe(view.cwd);
  expect(restored.view(other).messages).toHaveLength(1);
  await restored.stop(other);
  expect(restored.view(other).running).toBe(false);
}, 10000);
test("SDK cannot bypass review through builtins", async () => {
  const data = mkdtempSync(join(tmpdir(), "luban-"));
  const work = new Work(data, join(data, "parent"), () => {});
  const shell = process.platform === "win32" ? "powershell" : "bash";
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(answer("", { command: "rm note.txt" }, shell))
      .mockResolvedValueOnce(answer("拒绝执行")),
  );
  const id = work.start("整理材料", "dummy-key");
  const file = join(work.directory(id), "note.txt");
  writeFileSync(file, "删除 note.txt");
  await vi.waitFor(() => expect(work.view(id).pending).toBeDefined());
  expect(work.decide(id, work.view(id).pending!.id, false)).toBe(true);
  await vi.waitFor(() => expect(work.view(id).running).toBe(false));
  expect(readFileSync(file, "utf8")).toBe("删除 note.txt");
});
test("projects, changed defaults, relocated originals and replacement", async () => {
  const root = mkdtempSync(join(tmpdir(), "luban-")),
    data = join(root, "private"),
    folder = join(root, "project"),
    parent = join(root, "new");
  mkdirSync(folder);
  mkdirSync(parent);
  const w = new Work(data, join(root, "unused"), () => {});
  const project = w.folders.choose(folder);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async () => answer("已处理")),
  );
  const id = w.start("虚构要求", "fake", undefined, undefined, project.id);
  await vi.waitFor(() => expect(w.view(id).running).toBe(false));
  w.folders.choose(parent, true);
  w.folders.remove(project.id);
  expect(w.folders.list()).toEqual([]);
  expect(w.directory(id)).toBe(project.cwd);
  expect(existsSync(join(root, "unused"))).toBe(false);
  const { renameSync, realpathSync } = await import("node:fs");
  renameSync(folder, folder + "2");
  mkdirSync(folder);
  expect(w.view(id).unavailable).toBe(true);
  expect(() => w.relocate(id, folder)).toThrow();
  expect(() => w.start("继续", "fake", id)).toThrow();
  w.relocate(id, folder + "2");
  const next = new Work(data, "unused", () => {});
  expect(next.folders.parent).toBe(realpathSync(parent));
  expect(next.directory(id)).toBe(realpathSync(folder + "2"));
  next.start("继续", "fake", id);
  await vi.waitFor(() => expect(next.view(id).running).toBe(false));
  expect(next.view(id).messages.filter((m) => m.role === "你")).toHaveLength(2);
});
test("independent project history and safe deletion, damaged indexes remain intact", async () => {
  const root = mkdtempSync(join(tmpdir(), "luban-")),
    data = join(root, "private"),
    folder = join(root, "demo");
  mkdirSync(folder);
  const open = () => new Work(data, "unused", () => {});
  const w = open(),
    f = w.folders.choose(folder);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async () => answer("测试回复")),
  );
  const start = (text: string) =>
    w.start(text, "fake", undefined, undefined, f.id);
  const a = start("甲");
  expect(() => w.remove(a)).toThrow("停止");
  w.rename(a, "排练");
  await vi.waitFor(() => expect(w.view(a).running).toBe(false));
  const b = start("乙");
  await vi.waitFor(() => expect(w.view(b).running).toBe(false));
  const x = open();
  expect(x.view(a).title).toBe("排练");
  expect(x.view(b).messages[0].text).toBe("乙");
  expect(x.view(a).messages[0].text).toBe("甲");
  writeFileSync(join(folder, "成果.md"), "虚构");
  x.remove(a);
  expect(
    open()
      .history()
      .map((h) => h.id),
  ).toEqual([b]);
  expect(readFileSync(join(folder, "成果.md"), "utf8")).toBe("虚构");
  for (const name of ["folders.json", "history.json"]) {
    const file = join(data, name);
    writeFileSync(file, "{broken");
    const bad = open();
    expect(bad.warning || bad.folders.warning).toContain("恢复");
    expect(() => bad.start("测试", "fake")).toThrow();
    expect(readFileSync(file, "utf8")).toBe("{broken");
  }
});
