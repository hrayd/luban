import { test, expect, vi } from "vitest";
import { Link } from "../apps/host/connection.js";
import { readConnection, vault } from "../apps/desktop/vault.js";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("startup only queries the keychain after a credential is saved", () => {
  const data = mkdtempSync(join(tmpdir(), "vault-"));
  const protection = {
    isEncryptionAvailable: vi.fn(() => true),
    encryptString: (s: string) => Buffer.from(s).reverse(),
    decryptString: vi.fn((b: Buffer) => Buffer.from(b).reverse().toString()),
  };
  expect(readConnection(data, protection)).toMatchObject({ key: "", locked: false });
  expect(protection.isEncryptionAvailable).not.toHaveBeenCalled();
  expect(protection.decryptString).not.toHaveBeenCalled();

  const file = join(data, "connection.bin");
  expect(vault(file, protection).save("fictional")).toBe(true);
  expect(readConnection(data, protection)).toEqual({ file, key: "fictional", locked: false });
  expect(protection.decryptString).toHaveBeenCalledOnce();
});

test("protected restart, errors and session only", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "vault-")), "credential");
  const protection = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s).reverse(),
    decryptString: (b) => Buffer.from(b).reverse().toString(),
  };
  const storage = vault(file, protection);
  const link = new Link("", async (k) => storage.save(k));
  const key = "dummy-api-token";
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  try {
    expect(await link.configureOne("")).toContain("API Key");
    expect(existsSync(file)).toBe(false);
    expect(await link.configureOne(key)).toBe("");
    expect(readFileSync(file).includes(key)).toBe(false);
    expect(JSON.stringify(link.status())).not.toContain(key);
    expect(
      new Link(vault(file, protection).read(), async () => false).credential(),
    ).toBe(key);
    protection.isEncryptionAvailable = () => false;
    expect(await link.configureOne(key)).toBe("");
    expect(link.status().persistent).toBe(false);
    expect(storage.read()).toBe("");
    expect(fetcher).not.toHaveBeenCalled();
    protection.isEncryptionAvailable = () => true;
    expect(new Link(storage.read(), async () => false).credential()).toBe(key);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("OpenAI credential is bound to the catalog target and never returned in status", async () => {
  const saved = {
    model: "gpt-6-luna",
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    key: "fictional-token",
  };
  const restore = (fields = {}) =>
    new Link(JSON.stringify({ ...saved, ...fields }), async () => false);
  expect(restore().status()).toMatchObject({
    model: saved.model,
    provider: "OpenAI",
    configured: true,
  });
  expect(JSON.stringify(restore().status())).not.toContain(saved.key);
  expect(restore({ baseUrl: "https://example.invalid" }).credential()).toBe("");
  expect(restore({ provider: "deepseek" }).credential()).toBe("");
  expect(await restore().configureOne("dummy", "unknown")).toBe("模型不可用");
});

test("thinking belongs to one saved model and cannot enable unknown capabilities", async () => {
  let raw = "";
  const link = new Link("", async (data) => {
    raw = data;
    return true;
  });
  expect(
    await link.configure("fake", "deepseek-flash", { provider: "deepseek" }, [
      { id: "deepseek-flash" },
      { id: "deepseek-v4-pro" },
    ]),
  ).toBe("");
  const [a, b] = link.status().choices;
  expect(a.thinking).toBe("high");
  expect(await link.setThinking(a.id!, "medium")).toContain("不支持");
  const observed = link.observe(a.id!);
  expect(await link.setThinking(a.id!, "low")).toBe("");
  observed(undefined, true);
  expect(link.status().usedTools).toBe(true);
  expect(await link.setThinking(b.id!, "high")).toBe("");
  const restored = new Link(raw, async () => false);
  expect(restored.status().id).toBe(a.id);
  expect(restored.status().choices.map((m) => m.thinking)).toEqual([
    "low",
    "high",
  ]);
  expect(await restored.setThinking(a.id!, "max")).toContain("未更改");
  expect(restored.status().thinking).toBe("low");
  const stale = new Link(
    raw.replace('"thinking":"low"', '"thinking":"medium"'),
    async () => false,
  );
  expect(stale.status().thinking).toBe("high");
  expect(await link.setThinking(a.id!)).toContain("不支持");
  expect(await link.setThinking(a.id!, null)).toBe("");
  expect(link.find(a.id!)?.config.thinking).toBeUndefined();
  expect(
    new Link(raw, async () => true).status().choices.map((m) => m.thinking),
  ).toEqual(["high", "high"]);
  expect(
    await link.configureOne("fake", "deepseek-flash", {
      name: "custom",
      baseUrl: "https://example.invalid/v1",
      api: "openai-responses",
    }),
  ).toBe("");
  expect(await link.setThinking(link.status().id!, "low")).toContain("不支持");
  expect(link.status().levels).toEqual(["off"]);
});
