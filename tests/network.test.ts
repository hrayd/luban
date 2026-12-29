import { it, expect, vi } from "vitest";
import { modelFetch, systemRoute } from "../apps/host/network.js";
import { createServer } from "node:http";
it("respects system, explicit proxy and local routes without fallback or redirects", async () => {
  const base = vi.fn(async () => new Response("ok"));
  const resolve = vi.fn(async () => "PROXY localhost:8980; DIRECT");
  const request = modelFetch(base, {}, resolve);
  await request("https://example.org/test?private=yes");
  expect(resolve).toHaveBeenCalledWith("https://example.org");
  expect(base).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      redirect: "error",
      dispatcher: expect.anything(),
    }),
  );
  await request("http://127.0.0.1:3456");
  await modelFetch(
    base,
    { HTTPS_PROXY: "http://localhost:8980" },
    resolve,
  )("https://example.org");
  expect(resolve).toHaveBeenCalledTimes(1);
  expect(systemRoute("DIRECT")).toBe("");
  expect(() => systemRoute("SOCKS5 localhost:99; DIRECT")).toThrow(/代理/);
});
it("connects to a local controlled proxy and never retries direct on refusal", async () => {
  let seen = 0;
  const server = createServer().on("connect", (_, s) => {
    seen++;
    s.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const request = modelFetch(
      fetch,
      {},
      async () => "PROXY 127.0.0.1:" + (server.address() as any).port,
    );
    await expect(request("https://example.invalid")).rejects.toThrow();
    expect(seen).toBe(1);
  } finally {
    server.close();
  }
});
it("can retry explicitly after network failure, reuse direct streaming and abort", async () => {
  let sent = 0;
  const server = createServer((_, res) => {
    sent++;
    res.write("chunk");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as import("node:net").AddressInfo).port;
  try {
    const resolver = vi
      .fn()
      .mockRejectedValueOnce(Error("网络不可用"))
      .mockResolvedValue("DIRECT");
    const request = modelFetch(fetch, {}, resolver);
    const url = "http://127.0.0.1:" + port + "/model";
    const base = vi.fn(
      async (_input: Parameters<typeof fetch>[0], init?: RequestInit) =>
        fetch(url, init),
    );
    const controlled = modelFetch(base, {}, resolver);
    await expect(controlled("https://model.invalid")).rejects.toThrow(
      "网络不可用",
    );
    expect(sent).toBe(0);
    const controller = new AbortController();
    const res = await controlled("https://model.invalid", {
      signal: controller.signal,
    });
    const reader = res.body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("chunk");
    controller.abort();
    await expect(reader.read()).rejects.toThrow();
    expect(sent).toBe(1);
    const loopback = await request(url);
    await loopback.body!.cancel();
    expect(resolver).toHaveBeenCalledTimes(2);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
