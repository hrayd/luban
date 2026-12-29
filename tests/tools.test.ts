import { expect, test } from "vitest";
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
  const allowed = run(shell, {
    command:
      shell === "bash" ? "rm -f 原件.txt" : "Remove-Item -Force 原件.txt",
  });
  review.decide(review.pending!.id, true);
  await allowed;
  expect(existsSync(path)).toBe(false);
  await expect(run("find", { pattern: "*" })).rejects.toThrow("修复安装");
});
