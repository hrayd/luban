import { test, expect, vi, afterEach } from "vitest";
import { takeReloadDrafts } from "../apps/web/reload.js";

afterEach(() => vi.unstubAllGlobals());
test("reload preserves a separate goal from the previous composer only if unsent", () => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("history", { state: null });
  vi.stubGlobal("performance", {
    getEntriesByType: () => [{ type: "reload" }],
  });
  vi.stubGlobal("sessionStorage", {
    getItem: () =>
      JSON.stringify({
        pictures: {},
        imports: {},
        targets: {},
        drafts: { a: "原草稿", b: "", c: "已发送" },
        modes: {
          a: { goal: "目标" },
          b: { goal: "原目标", plan: true },
          c: { goal: "已发送目标" },
        },
        pending: { key: "c", receipt: "accepted" },
      }),
    removeItem: () => {},
  });
  const restored = takeReloadDrafts(false, "accepted")!;
  expect(restored.drafts).toEqual({ a: "目标\n原草稿", b: "原目标" });
  expect(restored.modes).toEqual({
    a: { goal: true },
    b: { goal: true, plan: true },
  });
});
