import { test, expect, vi } from "vitest";
import { createServer } from "node:https";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Link } from "../apps/host/connection.js";
import { modelFetch } from "../apps/host/network.js";
import { certificate } from "./fixtures/certificate.mjs";

const config = {
  api: "openai-completions",
  name: "内部服务",
  baseUrl: "http://office.invalid/v1",
};
test("HTTP consent gates discovery and manual setup, survives restart", async () => {
  let data = "";
  const link = new Link("", async (raw) => {
    data = raw;
    return true;
  });
  const mock = vi.fn(async () => Response.json({ data: [{ id: "a" }] }));
  vi.stubGlobal("fetch", mock);
  try {
    await expect(link.models("demo", config)).rejects.toThrow("HTTP");
    expect(await link.configureOne("demo", "a", config)).toContain("HTTP");
    expect(mock).not.toHaveBeenCalled();
    const allowed = { ...config, allowHttp: true };
    expect(await link.models("demo", allowed)).toHaveLength(1);
    expect(await link.configureOne("demo", "a", allowed)).toBe("");
    expect(new Link(data, async () => true).status().allowHttp).toBe(true);
    await expect(link.models("demo", config)).rejects.toThrow("HTTP");
  } finally {
    vi.unstubAllGlobals();
  }
});
test("TLS handshake, group pin, isolated requests, rotation and revocation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "luban-trust-"));
  let sent = 0,
    data = "";
  const server = createServer(certificate(dir), (req, res) => {
    sent++;
    res.end(JSON.stringify({ data: [{ id: "a" }] }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const baseUrl = "https://127.0.0.1:" + (server.address() as any).port + "/v1";
  const dest = { ...config, baseUrl };
  vi.stubGlobal(
    "fetch",
    modelFetch(fetch, {}, async () => "DIRECT"),
  );
  try {
    let link = new Link("", async (raw) => {
      data = raw;
      return true;
    });
    const info = await link.certificate(dest);
    expect(info.trusted).toBe(false);
    expect(sent).toBe(0);
    const rows = [{ id: "a" }, { id: "b" }];
    expect(
      await link.configure(
        "demo",
        "a",
        { ...dest, pin: info.fingerprint },
        rows,
      ),
    ).toBe("");
    link = new Link(data, async () => true);
    const id = link.status().id!;
    expect(link.status().choices.every((c) => c.pin === info.fingerprint)).toBe(
      true,
    );
    await Promise.all([
      expect(link.models("", undefined, id)).resolves.toHaveLength(1),
      expect(link.models("demo", dest)).rejects.toThrow(),
    ]);
    expect(sent).toBe(1);
    const clock = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.parse(info.expires) + 1000);
    try {
      await expect(link.models("", undefined, id)).rejects.toThrow("已过期");
    } finally {
      clock.mockRestore();
    }
    expect(sent).toBe(1);
    server.setSecureContext(certificate(dir));
    await expect(link.models("", undefined, id)).rejects.toThrow("已变更");
    expect(sent).toBe(1);
    const next = await link.certificate(undefined, id);
    expect(
      await link.configure(
        "",
        "a",
        { pin: next.fingerprint },
        rows,
        id,
        () => true,
      ),
    ).toContain("停止");
    expect(
      await link.configure("", "a", { pin: next.fingerprint }, rows, id),
    ).toBe("");
    await link.models("", undefined, id);
    expect(sent).toBe(2);
    expect(await link.configure("", "a", { pin: "" }, rows, id)).toBe("");
    await expect(link.models("", undefined, id)).rejects.toThrow();
    server.setSecureContext(certificate(dir, "127.0.0.2"));
    await expect(link.certificate(dest)).rejects.toThrow("不匹配");
    expect(sent).toBe(2);
  } finally {
    vi.unstubAllGlobals();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("check the destination behind CONNECT before sending any credentials", async () => {
  const { createServer: http } = await import("node:http");
  const { connect } = await import("node:net");
  const dir = mkdtempSync(join(tmpdir(), "luban-tunnel-"));
  let sent = 0,
    tunnels = 0;
  const server = createServer(certificate(dir, "192.0.2.1"), (_, res) => {
    sent++;
    res.end(JSON.stringify({ data: [{ id: "a" }] }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const proxy = http().on("connect", (_, socket) => {
    tunnels++;
    const upstream = connect(
      (server.address() as any).port,
      "127.0.0.1",
      () => {
        socket.write("HTTP/1.1 200 OK\r\n\r\n");
        socket.pipe(upstream).pipe(socket);
      },
    );
  });
  await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
  vi.stubGlobal(
    "fetch",
    modelFetch(
      fetch,
      {},
      async () => "PROXY 127.0.0.1:" + (proxy.address() as any).port,
    ),
  );
  try {
    const link = new Link("", async () => true);
    const target = { ...config, baseUrl: "https://192.0.2.1/v1" };
    const info = await link.certificate(target);
    expect(sent).toBe(0);
    await link.models("demo", { ...target, pin: info.fingerprint });
    expect(sent).toBe(1);
    expect(tunnels).toBe(2);
  } finally {
    vi.unstubAllGlobals();
    proxy.close();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("only explicit exceptions and probes restrict the request origin", async () => {
  const { transport } = await import("../apps/host/trust.js");
  const base = vi.fn(async () => new Response("ok"));
  const send = modelFetch(base, {}, async () => "DIRECT");
  const origin = "https://service.invalid";
  const other = () => send("https://second.invalid/v1");
  await transport.run({ origin }, other);
  await transport.run({ origin, custom: true }, other);
  expect(base).toHaveBeenCalledTimes(2);
  for (const exception of [
    { allowHttp: true },
    { probe: true },
    { pin: "fingerprint" },
  ]) {
    await expect(
      transport.run({ origin, ...exception }, other),
    ).rejects.toThrow("连接地址已改变");
  }
  expect(base).toHaveBeenCalledTimes(2);
});
test("certificate recovery preserves the active model and refuses invalid edits", async () => {
  const link = new Link("", async () => true);
  const base = { ...config, baseUrl: "https://team.invalid/v1" };
  expect(
    await link.configure("demo", "b", base, [{ id: "a" }, { id: "b" }]),
  ).toBe("");
  const id = link.status().choices[0].id!;
  expect(await link.configureOne("other", "deepseek-flash")).toBe("");
  const selected = link.status().id;
  const pin = Array(32).fill("AB").join(":");
  await expect(link.updatePin(id, "bad", () => false)).rejects.toThrow(
    "证书信任配置无效",
  );
  expect(await link.updatePin(id, pin, () => true)).toContain("停止");
  expect(await link.updatePin(id, pin, () => false)).toBe("");
  expect(link.status().id).toBe(selected);
  expect(link.status().choices.filter((c) => c.pin === pin)).toHaveLength(2);
  expect(link.status().pin).toBeUndefined();
});
