import { test, expect } from "vitest";
import { failure, failures } from "../apps/host/outcome.js";
import { Link } from "../apps/host/connection.js";
import { report } from "../apps/diagnostics.js";
test.each([
  ["401", "auth"],
  ["403 forbidden", "auth"],
  ["429", "rate"],
  ["429 insufficient_quota", "quota"],
  ["503", "service"],
  ["network error", "network"],
  ["model_not_found", "capability"],
  ["系统代理解析超时", "proxy"],
  ["bad", "unknown"],
])("safe failure %s", (message, kind) => {
  const key = failure(message + " fake-private-data");
  expect(key).toBe(kind);
  expect(
    JSON.stringify(report("0.1.0", { request: failures[key] })),
  ).not.toContain("fake-private-data");
});
test("request evidence belongs to one saved model", async () => {
  const link = new Link("fake", async () => true);
  const id = link.status().id!;
  expect(link.lastRequest).toBeUndefined();
  const update = link.observe(id);
  update("auth");
  expect(link.status().lastRequest).toContain("认证");
  update(undefined, true);
  expect(link.status().usedTools).toBe(true);
  expect(link.lastRequest).toBe("成功");
  await link.manage(id, true);
  update("rate");
  expect(link.lastRequest).toBeUndefined();
});
import { skillLabel, bundled } from "../apps/host/skills.js";
import { join } from "node:path";
test("skill attribution requires a trusted directory", () => {
  expect(skillLabel(bundled, "data")).toContain("内置技能");
  expect(
    skillLabel(join("data", "skills", "weekly-report", "SKILL.md"), "data"),
  ).toBe("用户技能 weekly-report");
  expect(
    skillLabel(join("project", "skills", "weekly-report", "SKILL.md"), "data"),
  ).toBeUndefined();
});
test("diagnostics reject unexpected raw error strings", () => {
  expect(
    JSON.stringify(report("0.1.0", { request: "fake-sensitive-text" })),
  ).not.toContain("fake-sensitive-text");
});
test("replacing a connection does not reuse capability evidence or accept late updates", async () => {
  const link = new Link("", async () => true);
  expect(await link.configureOne("fiction-A", "gpt-6-luna")).toBe("");
  const first = link.status().id!;
  const observe = link.observe(first);
  observe(undefined, true, true);
  expect(link.status().usedImage).toBe(true);
  await link.manage(first, true);
  expect(await link.configureOne("fiction-B", "gpt-6-luna")).toBe("");
  observe("rate");
  expect(link.status().usedImage).toBeUndefined();
  expect(link.status().lastRequest).toBeUndefined();
  expect(link.lastRequest).toBeUndefined();
});
