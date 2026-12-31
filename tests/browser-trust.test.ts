import { expect, test, vi } from "vitest";
import { generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { BrowserTrust } from "../apps/host/browser-trust.js";
import { listen } from "../apps/host/server.js";

function identity() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  return {
    key: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    proof: (challenge: string) =>
      sign("sha256", Buffer.from(challenge), {
        key: privateKey,
        dsaEncoding: "ieee-p1363",
      }).toString("base64"),
  };
}

test("trusted keys persist but proofs expire, are single use and cannot survive revocation", () => {
  const data = mkdtempSync(join(tmpdir(), "luban-trust-"));
  try {
    const a = identity(),
      b = identity();
    new BrowserTrust(data).remember(a.key);
    const trust = new BrowserTrust(data);
    expect(trust.challenge(b.key)).toBeUndefined();
    const challenge = trust.challenge(a.key)!;
    expect(trust.accept(challenge, a.proof(challenge))).toBe(true);
    expect(trust.accept(challenge, a.proof(challenge))).toBe(false);
    const wrong = trust.challenge(a.key)!;
    expect(trust.accept(wrong, b.proof(wrong))).toBe(false);
    expect(trust.accept(wrong, a.proof(wrong))).toBe(false);
    const expired = trust.challenge(a.key)!;
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31000);
    expect(trust.accept(expired, a.proof(expired))).toBe(false);
    const pending = trust.challenge(a.key)!;
    trust.revoke();
    expect(trust.accept(pending, a.proof(pending))).toBe(false);
    expect(new BrowserTrust(data).challenge(a.key)).toBeUndefined();
  } finally {
    vi.restoreAllMocks();
    rmSync(data, { recursive: true, force: true });
  }
});

test("occupied port falls back to session only, then recovers and limits revocation to desktop", async () => {
  const web = resolve("apps/web");
  const data = mkdtempSync(join(tmpdir(), "luban-ports-"));
  const other = await listen(web);
  const webPort = Number(new URL(other.origin).port);
  const start = () =>
    listen(web, undefined, {
      data,
      parent: join(data, "work"),
      webPort,
      open() {},
    });
  let host: Awaited<ReturnType<typeof start>> | undefined;
  const { key } = identity();
  const post = (route: string, body: object, token?: string) =>
    fetch(host!.origin + "/api/" + route, {
      method: "POST",
      headers: {
        origin: host!.origin,
        "content-type": "application/json",
        authorization: "Bearer " + token,
      },
      body: JSON.stringify(body),
    });
  const ticket = (browser = true) =>
    host!.ticket(undefined, browser).split("#")[1];
  const pair = async (browser = true) =>
    (await (await post("pair", { ticket: ticket(browser), key })).json()).token;
  const state = (token: string) =>
    fetch(host!.origin + "/api/state", {
      headers: { authorization: "Bearer " + token },
    });
  try {
    host = await start();
    expect(host.origin).not.toBe(other.origin);
    const token = await pair();
    expect((await (await state(token)).json()).temporaryAddress).toContain(
      "书签暂不可用",
    );
    expect(existsSync(join(data, "trusted-browsers.json"))).toBe(false);
    expect((await post("challenge", { key })).status).toBe(401);
    await host.close();
    await other.close();
    host = await start();
    expect(host.origin).toBe(other.origin);
    const desktop = await pair(false);
    expect((await post("challenge", { key })).status).toBe(401);
    const browser = await pair();
    expect((await post("challenge", { key })).status).toBe(200);
    expect((await post("revoke-browsers", {}, browser)).status).toBe(403);
    const pending = ticket();
    expect((await post("revoke-browsers", {}, desktop)).ok).toBe(true);
    expect((await post("pair", { ticket: pending, key })).status).toBe(401);
    expect((await state(browser)).status).toBe(401);
    expect((await state(desktop)).ok).toBe(true);
    expect((await post("challenge", { key })).status).toBe(401);
  } finally {
    await host?.close();
    await other.close();
    rmSync(data, { recursive: true, force: true });
  }
});
