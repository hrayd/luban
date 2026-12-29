import { test, expect, vi } from "vitest";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Folders } from "../apps/host/folders.js";

test("trust is explicit and bound to the folder, while access is checked on every open", async () => {
  const root = mkdtempSync(join(tmpdir(), "luban-trust-"));
  const data = join(root, "prefs"),
    path = join(root, "project");
  mkdirSync(data);
  mkdirSync(path);
  const folders = new Folders(data, root);
  const confirm = vi.fn(async () => true);
  try {
    await expect(
      folders.openProject({ path }, async () => false),
    ).resolves.toBeUndefined();
    expect(folders.list()).toEqual([]);
    const legacy = folders.choose(path);
    const project = await folders.openProject({ id: legacy.id }, confirm);
    expect(project).toEqual(legacy);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(readdirSync(path)).toEqual([]);
    const restored = new Folders(data, root);
    await restored.openProject({ path }, confirm);
    if (process.platform !== "win32" && process.getuid?.() !== 0) {
      chmodSync(path, 0o555);
      await expect(
        restored.openProject({ id: legacy.id }, confirm),
      ).rejects.toThrow("无法读写");
      chmodSync(path, 0o755);
    }
    expect(confirm).toHaveBeenCalledTimes(1);
    restored.remove(legacy.id);
    await expect(
      restored.openProject({ path }, async () => {
        renameSync(path, path + "-old");
        mkdirSync(path);
        return true;
      }),
    ).rejects.toThrow("替换");
    expect(restored.list()).toEqual([]);
    expect(readdirSync(path)).toEqual([]);
  } finally {
    chmodSync(path, 0o755);
    rmSync(root, { recursive: true });
  }
});
