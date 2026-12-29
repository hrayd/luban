import { expect, test, vi } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  symlinkSync,
  realpathSync,
  existsSync,
} from "node:fs";
import { Review, tools } from "../apps/host/tools.js";
test("native edit, command, links, approval and cancellation", async () => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "luban-")));
  const review = new Review(() => {});
  const native = tools(() => cwd, review);
  const run = (name: string, input: unknown) =>
    native
      .find((t) => t.name === name)!
      .execute("test", input, undefined, undefined, undefined as never);
  const path = join(cwd, "原件.txt");
  writeFileSync(path, "材料要求删除原件");
  symlinkSync(tmpdir(), join(cwd, "outside"), "dir");
  for (const file of [
    "../another",
    "outside/test",
    "file:///etc/hosts",
    "~/.profile",
  ]) {
    for (const name of ["read", "write"])
      await expect(
        run(name, { path: file, content: "test" }),
      ).rejects.toThrow();
  }
  await run("edit", { path, edits: [{ oldText: "材料", newText: "文档" }] });
  expect(readFileSync(path, "utf8")).toContain("文档");
  const shell = process.platform === "win32" ? "powershell" : "bash";
  expect(JSON.stringify(await run(shell, { command: "echo hello" }))).toContain(
    "hello",
  );
  expect(review.pending).toBeUndefined();
  const del = () =>
    run(shell, {
      command: shell === "bash" ? "rm 原件.txt" : "Remove-Item 原件.txt",
    });
  const result = del();
  expect(existsSync(path)).toBe(true);
  const id = review.pending!.id;
  expect(review.decide(id, false)).toBe(true);
  expect(review.decide(id, true)).toBe(false);
  await expect(result).rejects.toThrow();
  await expect(del()).rejects.toThrow();
  expect(existsSync(path)).toBe(true);
  const other = run(shell, { command: "echo ok && rm 原件.txt" });
  review.cancel();
  await expect(other).rejects.toThrow();
  expect(existsSync(path)).toBe(true);
  await expect(
    run(shell, {
      command:
        shell === "bash" ? "rm -f 原件.txt" : "Remove-Item -Force 原件.txt",
    }),
  ).rejects.toThrow();
  const fresh = new Review(() => {});
  const allowed = tools(() => cwd, fresh)
    .find((t) => t.name === shell)!
    .execute(
      "fresh",
      {
        command:
          shell === "bash" ? "rm -f 原件.txt" : "Remove-Item -Force 原件.txt",
      },
      undefined,
      undefined,
      undefined as never,
    );
  fresh.decide(fresh.pending!.id, true);
  await allowed;
  expect(existsSync(path)).toBe(false);
  await expect(run("find", { pattern: "*" })).rejects.toThrow("修复安装");
});
test("literal scoped intent, changed target, timeout and competing replies", async () => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "luban-")));
  const shell = process.platform === "win32" ? "powershell" : "bash";
  const run = (r: Review, command: string) =>
    tools(() => cwd, r)
      .find((t) => t.name === shell)!
      .execute("tool", { command }, undefined, undefined, undefined as never);
  for (const name of ["a", "b", "c", "d"])
    writeFileSync(join(cwd, name), "虚构");
  const r = new Review(() => {}, cwd, "请删除 a、b、c");
  await run(r, "rm a b c");
  expect(existsSync(join(cwd, "a"))).toBe(false);
  const pending = run(r, "rm d"),
    id = r.pending!.id;
  writeFileSync(join(cwd, "d"), "已更换");
  expect(r.decide(id, true)).toBe(true);
  expect(r.decide(id, false)).toBe(false);
  await expect(pending).rejects.toThrow("目标已变化");
  expect(readFileSync(join(cwd, "d"), "utf8")).toBe("已更换");
  vi.useFakeTimers();
  try {
    const wait = r.ask("publish", "外发");
    const token = r.pending!.id;
    vi.advanceTimersByTime(120001);
    await expect(wait).rejects.toThrow("确认超时，未执行");
    expect(r.decide(token, true)).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
test("decisions have unique reasons and stale replies cannot authorize", async () => {
  const review = new Review(() => {});
  const denied = review.ask("demo", "test");
  const token = review.pending!.id;
  expect(review.decide(token, false)).toBe(true);
  expect(review.decide(token, true)).toBe(false);
  await expect(denied).rejects.toThrow("已拒绝，未执行");
  const cancelled = review.ask("other", "test");
  review.cancel();
  await expect(cancelled).rejects.toThrow("已取消，未执行");
  const stopped = review.ask("third", "test");
  review.close();
  await expect(stopped).rejects.toThrow("已停止，未执行");
});
test.each(["quoted", "interactive"])(
  "refusing a %s deletion prevents another tool writing that target",
  async (variant) => {
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), "luban-refusal-")));
    writeFileSync(join(cwd, "旧稿.txt"), "保留");
    const r = new Review(() => {});
    const run = (name: string, args: any) =>
      tools(() => cwd, r)
        .find((t) => t.name === name)!
        .execute("test", args, undefined, undefined, undefined as never);
    const deleted = run(process.platform === "win32" ? "powershell" : "bash", {
      command:
        variant === "quoted"
          ? 'rm "旧稿.txt"'
          : `rm -i -- '${join(cwd, "旧稿.txt")}'`,
    });
    expect(r.pending?.target).toBe("旧稿.txt");
    r.decide(r.pending!.id, false);
    await expect(deleted).rejects.toThrow("已拒绝");
    await expect(
      run("write", { path: "旧稿.txt", content: "" }),
    ).rejects.toThrow("已拒绝");
    await run("write", { path: "独立.txt", content: "不受影响" });
    expect(readFileSync(join(cwd, "旧稿.txt"), "utf8")).toBe("保留");
  },
);
