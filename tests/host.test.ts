import { test, expect } from "vitest";
import { resolve } from "node:path";
import { listen } from "../apps/host/server.js";
test("loopback, origin, replay, SSE and shutdown", async () => {
  const api = await listen(resolve("apps/web")),
    origin = api.origin;
  const body = JSON.stringify({ ticket: api.ticket().split("#")[1] });
  const pair = (source = origin) =>
    fetch(origin + "/api/pair", {
      method: "POST",
      headers: { origin: source, "Content-Type": "application/json" },
      body,
    });
  expect((await fetch(origin + "/api/state")).status).toBe(401);
  expect((await pair("https://example.invalid")).status).toBe(403);
  const { token } = await (await pair()).json();
  expect((await pair()).status).toBe(401);
  const headers = { authorization: "Bearer " + token };
  expect((await fetch(origin + "/api/state", { headers })).ok).toBe(true);
  const reader = (
    await fetch(origin + "/api/events", { headers })
  ).body!.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toContain(
    "ready",
  );
  await api.close();
  await expect(fetch(origin)).rejects.toThrow();
});

test("browser pairing resolves temporary folders and rejects replaced directories", async () => {
  const { mkdtempSync, renameSync, mkdirSync, rmSync } =
    await import("node:fs");
  const { tmpdir } = await import("node:os");
  const data = mkdtempSync(resolve(tmpdir(), "luban-handoff-"));
  const parent = resolve(data, "workspace");
  const api = await listen(resolve("apps/web"), undefined, {
    data,
    parent,
    open() {},
  });
  const post = async (route: string, body: object, token = "") => {
    const res = await fetch(api.origin + "/api/" + route, {
      method: "POST",
      headers: {
        origin: api.origin,
        "Content-Type": "application/json",
        authorization: "Bearer " + token,
      },
      body: JSON.stringify(body),
    });
    expect(res.ok).toBe(true);
    return res.json();
  };
  const pair = (project?: string) =>
    post("pair", { ticket: api.ticket({ project }).split("#")[1] });
  try {
    const { token } = await pair();
    const { folder } = await post(
      "import",
      { name: "demo.txt", text: "示例", parent, preview: "默认项目" },
      token,
    );
    expect((await pair(folder.id)).target.cwd).toBe(folder.cwd);
    renameSync(folder.cwd, folder.cwd + "-old");
    mkdirSync(folder.cwd);
    expect((await pair(folder.id)).target.cwd).toBeUndefined();
  } finally {
    await api.close();
    rmSync(data, { recursive: true, force: true });
  }
});
