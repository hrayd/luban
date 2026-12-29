import { afterEach, expect, test, vi } from "vitest";
import { Link, providers } from "../apps/host/connection.js";
import { answer } from "./fixtures/response.mjs";
afterEach(() => vi.unstubAllGlobals());

test.each([
  [
    "openai",
    "https://api.openai.com/v1/models",
    "authorization",
    "Bearer demo-key",
  ],
  [
    "deepseek",
    "https://api.deepseek.com/models",
    "authorization",
    "Bearer demo-key",
  ],
  ["anthropic", "https://api.anthropic.com/v1/models", "x-api-key", "demo-key"],
  [
    "google",
    "https://generativelanguage.googleapis.com/v1beta/models",
    "x-goog-api-key",
    "demo-key",
  ],
])(
  "lists %s using endpoint-bound authentication, pagination and text filtering",
  async (provider, url, header, value) => {
    expect(providers.find((p) => p.source === provider)).not.toHaveProperty(
      "model",
    );
    const google = provider === "google";
    const fetcher = vi.fn(async (target, options) => {
      expect(options.headers.get(header)).toBe(value);
      expect(options.redirect).toBe("error");
      expect(target.split("?")[0]).toBe(url);
      const cursor = google
        ? "pageToken"
        : provider === "anthropic"
          ? "after_id"
          : "after";
      if (new URL(target).searchParams.get(cursor) === "next")
        return Response.json({
          data: [{ id: "new-chat" }, { id: "other-chat" }],
        });
      const rows = [
        { id: "audio-demo" },
        { id: "text-embedding-3-small" },
        { id: "old", deprecated: true },
        { id: "photo", output_modalities: ["image"] },
        { id: "nontext", supportedGenerationMethods: ["embedContent"] },
        { id: "demo-key" },
        {
          id: "new-chat",
          name: "models/new-chat",
          input_modalities: ["image", "text"],
          context_window: 65536,
        },
      ];
      return Response.json(
        google
          ? { models: rows, nextPageToken: "next" }
          : { data: rows, has_more: true, last_id: "next" },
      );
    });
    vi.stubGlobal("fetch", fetcher);
    const link = new Link("", async () => true);
    const rows = await link.models("demo-key", { provider });
    expect(rows.map((m) => m.id)).toEqual(["new-chat", "other-chat"]);
    expect(rows[0]).toMatchObject({ vision: true, context: 65536 });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(link.status().choices).toEqual([]);
  },
);

test("one protected secret, atomic updates, stable IDs, group removal and legacy restore", async () => {
  let raw = "";
  const store = async (s: string) => {
    raw = s;
    return true;
  };
  const link = new Link("", store);
  const fetcher = vi.fn(async (url, opts) => {
    if (url.endsWith("/models"))
      return Response.json({ data: [{ id: "new-chat" }] });
    throw new Error("Unexpected inference request");
  });
  vi.stubGlobal("fetch", fetcher);
  const provider = { provider: "deepseek" };
  const models = [{ id: "deepseek-flash" }, { id: "new-chat", context: 65536 }];
  expect(
    await link.configure("fake-secret", "new-chat", provider, models),
  ).toBe("");
  expect(fetcher).not.toHaveBeenCalled();
  expect(raw.split("fake-secret")).toHaveLength(2);
  const restored = new Link(raw, store);
  const { choices, id } = restored.status();
  expect(choices).toHaveLength(2);
  expect(choices[0].group).toBe(choices[1].group);
  expect(restored.current().contextWindow).toBe(65536);
  expect(JSON.stringify(restored.status())).not.toContain("fake-secret");
  for (const c of choices)
    expect(restored.credential(c.id)).toBe("fake-secret");
  const before = raw;
  expect(
    await restored.configure(
      "",
      "new-chat",
      provider,
      [...models, { id: "bad id" }],
      id,
    ),
  ).toContain("模型");
  expect(raw).toBe(before);
  expect(
    await restored.configure(
      "",
      "new-chat",
      provider,
      [models[1]],
      id,
      () => true,
    ),
  ).toContain("正在使用");
  expect(
    await restored.models(
      "",
      {
        api: "openai-completions",
        baseUrl: "https://untrusted.invalid",
        name: "other",
      },
      id,
    ),
  ).toHaveLength(1);
  expect(fetcher.mock.calls.at(-1)![0]).toBe("https://api.deepseek.com/models");
  expect(
    await restored.configure(
      "",
      "new-chat",
      provider,
      [...models, { id: "third" }],
      id,
    ),
  ).toBe("");
  expect(restored.status().id).toBe(id);
  expect(restored.status().choices[0].id).toBe(choices[0].id);
  await restored.manage(choices[0].id!, true);
  expect(new Link(raw, store).status().choices).toEqual([]);
  const legacy = new Link(
    JSON.stringify({
      connections: [
        {
          id: "old",
          key: "prior-key",
          config: {
            provider: "deepseek",
            model: "deepseek-flash",
            baseUrl: "https://api.deepseek.com",
          },
        },
      ],
      selected: "old",
    }),
    store,
  );
  expect(await legacy.configure("", "new-chat", provider, models, "old")).toBe(
    "",
  );
  expect(new Link(raw, store).credential("old")).toBe("prior-key");
});

test("custom endpoints stay fixed for stored keys and return sanitized list errors", async () => {
  const link = new Link("", async () => true);
  const config = {
    api: "openai-completions",
    baseUrl: "https://gateway.example/v1",
    name: "Example",
  };
  const mock = vi.fn(async (url, opts) =>
    opts.body ? answer("OK") : new Response("private error", { status: 403 }),
  );
  vi.stubGlobal("fetch", mock);
  await expect(
    link.models("secret", { ...config, baseUrl: "http://example.org" }),
  ).rejects.toThrow("地址");
  expect(mock).not.toHaveBeenCalled();
  expect(
    await link.configure("secret", "first", config, [
      { id: "first" },
      { id: "second" },
    ]),
  ).toBe("");
  await expect(
    link.models(
      "",
      { ...config, baseUrl: "https://different.example" },
      link.status().id,
    ),
  ).rejects.toThrow("鉴权");
  expect(mock.mock.calls.at(-1)![0]).toBe("https://gateway.example/v1/models");
});

test("saving 52 models, editing them and changing the default never calls the provider", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  let saved = "";
  const link = new Link("", async (raw) => {
    saved = raw;
    return true;
  });
  const models = Array.from({ length: 52 }, (_, i) => ({
    id: "fiction-chat-" + i,
  }));
  expect(
    await link.configure(
      "demo",
      "fiction-chat-0",
      { provider: "openai" },
      models,
    ),
  ).toBe("");
  expect(new Link(saved, async () => true).status().choices).toHaveLength(52);
  const next = link.status().choices[1].id!;
  expect(
    await link.configure(
      "",
      "fiction-chat-0",
      undefined,
      models.slice(0, 2),
      next,
    ),
  ).toBe("");
  expect(await link.manage(next, false)).toBe("");
  expect(link.current().id).toBe("fiction-chat-1");
  expect(fetcher).not.toHaveBeenCalled();
});
