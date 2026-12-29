// Explicit, billable. Only use the official endpoint and isolated fictional material.
import { Link } from "../dist/host/connection.js";
import { Work } from "../dist/host/work.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseEnv } from "node:util";
import { setGlobalProxyFromEnv } from "node:http";
import assert from "node:assert/strict";
const { OPENAI_KEY: key, OPENAI_MODEL: model } = parseEnv(
  readFileSync(".env", "utf8"),
);
assert(key && model && !process.env.DEBUG);
if (process.env.HTTPS_PROXY) setGlobalProxyFromEnv();
const raw = globalThis.fetch;
globalThis.fetch = (url, opts) => {
  assert.equal(new URL(url).origin, "https://api.openai.com");
  return raw(url, { ...opts, redirect: "error" });
};
const data = mkdtempSync(join(tmpdir(), "luban-p3-"));
let saved = "";
const save = async (value) => {
  saved = value;
  return true;
};
let link = new Link("", save);
const work = new Work(data, join(data, "demo"), () => {});
async function run(text, ...extra) {
  const id = work.start(
    text,
    link.credential(),
    undefined,
    link.current(),
    undefined,
    undefined,
    undefined,
    link.status().id,
    true,
    ...extra,
  );
  for (let n = 0; n < 600 && work.view(id).running; n++)
    await new Promise((r) => setTimeout(r, 200));
  const v = work.view(id);
  console.log(
    v.messages.map((m) => m.tool ?? m.role),
    v.error ?? "",
  );
  assert(!v.running && !v.error && !v.pending);
  return v;
}
try {
  for (const api of ["", "openai-responses"]) {
    const config = {
      provider: "openai",
      api,
      name: "云桥",
      baseUrl: "https://api.openai.com/v1",
    };
    assert.equal(await link.test(key, model, config), "");
    link = new Link(saved, save);
    console.log(api || "builtin", "verified", link.status().host);
    const v = await run(
      "用 write 将虚构记录「纸箱 12 件」原样写入 库存.md，然后简短确认。",
    );
    assert.equal(
      readFileSync(join(v.cwd, "库存.md"), "utf8").trim(),
      "纸箱 12 件",
    );
  }
} finally {
  await work.shutdown();
  rmSync(data, { recursive: true, force: true });
}
