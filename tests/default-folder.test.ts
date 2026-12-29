import { test, expect } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  renameSync,
  readdirSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Folders } from "../apps/host/folders.js";

test("default chats reuse a lazy, identity-checked folder across restarts", () => {
  const data = realpathSync(mkdtempSync(join(tmpdir(), "luban-default-")));
  try {
    const parent = join(data, "work");
    const folders = new Folders(data, parent);
    expect(existsSync(parent)).toBe(false);
    const cwd = folders.resolve(undefined, parent, "默认项目");
    expect(cwd).toBe(join(parent, "默认项目"));
    expect(new Folders(data, parent).resolve()).toBe(cwd);
    expect(readdirSync(parent)).toEqual(["默认项目"]);
    renameSync(cwd, cwd + "-old");
    mkdirSync(cwd);
    expect(() => new Folders(data, parent).resolve()).toThrow("替换");
  } finally {
    rmSync(data, { recursive: true });
  }
});
