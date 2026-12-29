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
    await expect(wait).rejects.toThrow();
    expect(r.decide(token, true)).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
