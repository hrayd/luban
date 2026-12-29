import { test, expect, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { discover } from "../apps/host/skills.js";
const unavailable = vi.hoisted(() => ({ name: "" }));
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    lstatSync: (file: string, ...args: []) => {
      if (String(file).endsWith(join("skills", unavailable.name, "SKILL.md")))
        throw Error("missing");
      return fs.lstatSync(file, ...args);
    },
  };
});
const names = ["xlsx", "docx", "pdf", "weekly-report"];
test.each(names)(
  "missing built-in %s leaves other skills available",
  (name) => {
    const data = mkdtempSync(join(tmpdir(), "luban-skills-"));
    try {
      unavailable.name = name;
      const result = discover(data);
      expect(result.warnings.join(" ")).toContain(name);
      expect(result.skills.map((s) => s.name).sort()).toEqual(
        names.filter((n) => n !== name).sort(),
      );
    } finally {
      rmSync(data, { recursive: true, force: true });
    }
  },
);
