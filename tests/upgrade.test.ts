import { test, expect, vi, afterEach } from "vitest";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { join, dirname, basename } from "node:path";
import { tmpdir } from "node:os";
import { Work } from "../apps/host/work.js";
import { Link, model } from "../apps/host/connection.js";
import { readConnection } from "../apps/desktop/vault.js";
import { answer } from "./fixtures/response.mjs";
const roots: string[] = [];
function temp() {
  const dir = mkdtempSync(join(tmpdir(), "luban-upgrade-"));
  roots.push(dir);
  return dir;
}
afterEach(() => {
  vi.unstubAllGlobals();
  for (const dir of roots.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
function expectCopy(file: string, raw: string) {
  const copies = readdirSync(dirname(file)).filter(
    (name) => name.startsWith(basename(file) + ".") && name.endsWith(".bak"),
  );
  expect(copies).toHaveLength(1);
  expect(readFileSync(join(dirname(file), copies[0]), "utf8")).toBe(raw);
}
test("legacy credentials restore, future accounts cannot be overwritten and locked vault never falls back", async () => {
  const save = vi.fn(async () => true);
  const key = "fictional";
  const config = {
    model: model.id,
    provider: model.provider,
    baseUrl: model.baseUrl,
  };
  expect(new Link(key, save).credential()).toBe(key);
  expect(
    new Link(
      JSON.stringify({ connections: [{ id: "old", key, config }] }),
      save,
    ).credential(),
  ).toBe(key);
  for (const raw of [
    "{broken",
    JSON.stringify({ version: 99, accounts: [] }),
    JSON.stringify({ accounts: [{ models: [{}] }] }),
  ]) {
    const link = new Link(raw, save);
    expect(link.warning).toContain("不兼容");
    expect(await link.configureOne("dummy")).toBe(link.warning);
  }
  expect(save).not.toHaveBeenCalled();
  const dir = temp();
  writeFileSync(join(dir, "deepseek.bin"), "stale");
  writeFileSync(join(dir, "connection.bin"), "new");
  expect(
    readConnection(dir, {
      isEncryptionAvailable: () => true,
      encryptString: vi.fn(),
      decryptString: (b) => {
        if (b.toString() === "new") throw Error();
        return b.toString();
      },
    }),
  ).toMatchObject({ locked: true, key: "" });
});
test("unsupported folder settings and history index remain byte-identical and recoverable", () => {
  const data = temp(),
    parent = join(data, "work");
  const raw = '{"version":42,"recent":[]}';
  for (const name of ["history.json", "folders.json"])
    writeFileSync(join(data, name), raw);
  const w = new Work(data, parent, () => {});
  expect(() => w.folders.setTheme("dark")).toThrow("备份");
  expect(() => w.start("hi", "fake")).toThrow();
  for (const name of ["history.json", "folders.json"]) {
    const file = join(data, name);
    expect(readFileSync(file, "utf8")).toBe(raw);
    expectCopy(file, raw);
  }
});
test("Pi v2 opens and continues after upgrade, future and truncated sessions block reads, writes and removal", async () => {
  const data = temp(),
    parent = join(data, "work");
  const open = () => new Work(data, parent, () => {});
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(answer("旧回复"))
    .mockResolvedValueOnce(answer("新回复"));
  vi.stubGlobal("fetch", fetcher);
  const w = open(),
    id = w.start("虚构", "fake");
  await vi.waitFor(() => expect(w.running).toBe(false));
  const [{ file }] = JSON.parse(
    readFileSync(join(data, "history.json"), "utf8"),
  );
  const rows = readFileSync(file, "utf8").trimEnd().split("\n");
  const header = JSON.parse(rows[0]);
  const raw = (version: number) =>
    [JSON.stringify({ ...header, version }), ...rows.slice(1)].join("\n") +
    "\n";
  writeFileSync(file, raw(2));
  const next = open();
  expect(next.view(id).messages.at(-1)?.text).toBe("旧回复");
  expectCopy(file, raw(2));
  next.start("继续", "fake", id);
  await vi.waitFor(() => expect(next.running).toBe(false));
  expect(open().view(id).messages.at(-1)?.text).toBe("新回复");
  for (const bad of [raw(99), raw(3) + "{broken"]) {
    writeFileSync(file, bad);
    const blocked = open();
    expect(() => blocked.view(id)).toThrow("备份");
    expect(() => blocked.start("停止", "fake", id)).toThrow("备份");
    expect(() => blocked.remove(id)).toThrow("备份");
    expect(blocked.sessionBlocked).toBe(true);
    expect(readFileSync(file, "utf8")).toBe(bad);
    expect(
      readdirSync(dirname(file)).some(
        (name) =>
          name.endsWith(".bak") &&
          readFileSync(join(dirname(file), name), "utf8") === bad,
      ),
    ).toBe(true);
  }
  expect(fetcher).toHaveBeenCalledTimes(2);
});
