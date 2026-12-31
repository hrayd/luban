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
import { tools } from "../apps/host/tools.js";
test("native edit, command, links, direct execution", async () => {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), "luban-")));
  const native = tools(() => cwd);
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
  const del = () =>
    run(shell, {
      command: shell === "bash" ? "rm 原件.txt" : "Remove-Item 原件.txt",
    });
  await del();
  expect(existsSync(path)).toBe(false);
  for (const file of ["package.json", ".env", "AGENTS.md"]) {
    await run("write", { path: file, content: "first" });
    await run("edit", {
      path: file,
      edits: [{ oldText: "first", newText: "second" }],
    });
    expect(readFileSync(join(cwd, file), "utf8")).toBe("second");
  }
});
