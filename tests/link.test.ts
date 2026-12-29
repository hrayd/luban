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
    expect(vault(file, protection).read()).toBe(key);
    protection.isEncryptionAvailable = () => false;
    expect(await link.test(key)).toBe("");
    expect(link.status().persistent).toBe(false);
    expect(storage.read()).toBe("");
    protection.isEncryptionAvailable = () => true;
    expect(storage.read()).toBe(key);
  } finally {
    vi.unstubAllGlobals();
  }
});
