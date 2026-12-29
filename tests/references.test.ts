import { test, expect } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  symlinkSync,
  linkSync,
  realpathSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { references } from "../apps/host/references.js";

test("references browse one level, then search descendant basenames without following links", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "luban-ref-"))),
    root = join(base, "project");
  mkdirSync(join(root, "docs", "子 目录"), { recursive: true });
  writeFileSync(join(root, "docs", "README.md"), "");
  writeFileSync(join(root, "docs", "子 目录", "read me.md"), "");
  writeFileSync(join(root, "docs", "not-read.md"), "");
  writeFileSync(join(base, "read-outside"), "");
  linkSync(join(base, "read-outside"), join(root, "read-hard"));
  symlinkSync(base, join(root, "link"), "junction");
  expect(await references(root)).toEqual([{ path: "docs", directory: true }]);
  expect((await references(root, "docs/")).map((i) => i.path)).toEqual([
    "docs/子 目录",
    "docs/not-read.md",
    "docs/README.md",
  ]);
  expect(
    (await references(root, "", "reaD")).map((i) => i.path).sort(),
  ).toEqual(["docs/README.md", "docs/子 目录/read me.md"]);
  expect(await references(root, "docs/", "子")).toEqual([]);
  expect(await references(root, "", "子")).toEqual([
    { path: "docs/子 目录", directory: true },
  ]);
  expect(await references(root, "", "read", () => true)).toEqual([]);
  for (const bad of [
    "../",
    "docs/../../",
    "/",
    "C:/",
    "link/",
    "docs/README.md/",
    "missing/",
  ])
    await expect(references(root, bad)).rejects.toThrow();
});
