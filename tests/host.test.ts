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
