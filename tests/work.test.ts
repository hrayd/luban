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
