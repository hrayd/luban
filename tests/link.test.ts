import { test, expect, vi } from "vitest";
import { Link } from "../apps/host/connection.js";
import { vault } from "../apps/desktop/vault.js";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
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
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response("Unauthorized", { status: 401 }))
    .mockImplementation(
      () =>
        new Response(
          'data: {"choices":[{"index":0,"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        ),
    );
  vi.stubGlobal("fetch", fetcher);
  try {
    expect(await link.test(key)).toContain("鉴权");
    expect(existsSync(file)).toBe(false);
    expect(await link.test(key)).toBe("");
    expect(readFileSync(file).includes(key)).toBe(false);
    expect(JSON.stringify(link.status())).not.toContain(key);
    expect(
      new Link(vault(file, protection).read(), async () => false).credential(),
    ).toBe(key);
    protection.isEncryptionAvailable = () => false;
    expect(await link.test(key)).toBe("");
    expect(link.status().persistent).toBe(false);
    expect(storage.read()).toBe("");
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
  expect(await restore().test("dummy", "unknown")).toBe("模型不可用");
});
