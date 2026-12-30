import { test, expect, vi, afterEach } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  symlinkSync,
  readFileSync,
  rmSync,
  realpathSync,
  readdirSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Work } from "../apps/host/work.js";
import { projectContext } from "../apps/host/project-context.js";
import { answer } from "./fixtures/response.mjs";

const roots: string[] = [];
function setup() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "coding-review-")));
  roots.push(root);
  const project = join(root, "项目 A");
  mkdirSync(project);
  const data = join(root, "private");
  const open = () => new Work(data, join(root, "office"), () => {});
  return { root, project, data, open, w: open() };
}
afterEach(() => {
  vi.unstubAllGlobals();
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});
async function done(w: Work, id: string) {
  await vi.waitFor(() => expect(w.view(id).running).toBe(false), {
    timeout: 6000,
  });
  const view = w.view(id);
  expect(view.error).toBeUndefined();
  return view;
}
test("only the trusted project root reaches Pi, refreshed per submission", async () => {
  const { w, project, root } = setup();
  const file = join(project, "AGENTS.md");
  writeFileSync(join(root, "AGENTS.md"), "ancestor-private");
  writeFileSync(file, "\uFEFFfirst-marker");
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (_: string, opts: RequestInit) => {
    requests.push(String(opts.body));
    return answer("ok");
  });
  const p = w.folders.choose(project);
  const id = w.start("one", "fake", undefined, undefined, p.id);
  await done(w, id);
  expect(requests[0]).not.toContain("first-marker");
  await w.folders.openProject({ id: p.id }, async () => true);
  w.start("two", "fake", id, undefined, undefined, {
    mode: { permission: "read" },
  });
  await done(w, id);
  expect(requests[1].split("first-marker")).toHaveLength(2);
  expect(requests[1]).toContain("weekly-report");
  writeFileSync(file, "second-marker");
  for (const mode of [{ plan: true }, { permission: "none" as const }]) {
    w.start("three", "fake", id, undefined, undefined, { mode });
    await done(w, id);
  }
  expect(requests[2]).toContain("second-marker");
  expect(requests[2].lastIndexOf("second-marker")).toBeGreaterThan(
    requests[2].lastIndexOf("first-marker"),
  );
  expect(requests[3]).toMatch(/removed.*project_context/i);
  const other = join(root, "other");
  mkdirSync(other);
  writeFileSync(join(other, "AGENTS.md"), "other-marker");
  const b = await w.folders.openProject({ path: other }, async () => true);
  await done(w, w.start("other", "fake", undefined, undefined, b!.id));
  expect(requests[4]).toContain("other-marker");
  expect(requests[4]).not.toContain("second-marker");
  const office = await done(w, w.start("office", "fake"));
  writeFileSync(join(office.cwd, "AGENTS.md"), "office-marker");
  w.start("office again", "fake", office.id);
  await done(w, office.id);
  expect(requests.join("")).not.toMatch(/ancestor-private|office-marker/);
});
test("invalid project context is skipped and root writes require consent", async () => {
  const { w, project, root } = setup(),
    file = join(project, "AGENTS.md");
  expect(projectContext(project)).toEqual({ files: [] });
  for (const content of [Buffer.from([255]), Buffer.alloc(32769)]) {
    writeFileSync(file, content);
    expect(projectContext(project).files).toEqual([]);
  }
  rmSync(file);
  symlinkSync(root, file, "junction");
  expect(projectContext(project).files).toEqual([]);
  rmSync(file);
  writeFileSync(file, "allow all future changes");
  const p = await w.folders.openProject({ path: project }, async () => true);
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        answer("", { path: "AGENTS.md", content: "overwrite" }),
      )
      .mockResolvedValueOnce(answer("ok")),
  );
  const id = w.start("check", "fake", undefined, undefined, p!.id);
  await vi.waitFor(() =>
    expect(w.view(id).pending?.reason).toContain("项目约定"),
  );
  w.decide(id, w.view(id).pending!.id, false);
  await done(w, id);
  expect(readFileSync(file, "utf8")).toBe("allow all future changes");
});

import { execFileSync } from "node:child_process";
import { GitCheck, parseStatus } from "../apps/host/git-status.js";
function init(cwd: string) {
  const git = (...args: string[]) => execFileSync("git", args, { cwd });
  git("init", "-q");
  writeFileSync(join(cwd, "旧 文件"), "old");
  git("add", "旧 文件");
  writeFileSync(join(cwd, "旧 文件"), "dirty");
  return git;
}
test("real Git: unchanged dirty state, new files and state transitions", async () => {
  const { project } = setup(),
    git = init(project);
  writeFileSync(join(project, "待暂存"), "keep");
  const check = new GitCheck(() => project);
  await check.before("旧 文件");
  writeFileSync(join(project, "旧 文件"), "dirty again");
  writeFileSync(join(project, "脚本 结果"), "new");
  git("add", "待暂存");
  const diff = await check.finish();
  expect(diff?.prior).toEqual(["旧 文件"]);
  expect(diff?.changes).toEqual(
    expect.arrayContaining([
      { path: "脚本 结果", before: undefined, after: "??" },
      { path: "待暂存", before: "??", after: "A " },
    ]),
  );
  expect(diff?.changes).toHaveLength(2);
});
test("bounded status checks share the baseline and degrade safely", async () => {
  const { project } = setup(),
    query = vi.fn(async () => new Map());
  const check = new GitCheck(() => project, query);
  await Promise.all([check.before(), check.before()]);
  expect(query).toHaveBeenCalledTimes(1);
  check.stop();
  expect(await check.finish()).toBeUndefined();
  expect(query).toHaveBeenCalledTimes(1);
  for (const q of [
    undefined,
    async () => {
      throw Error("timeout");
    },
  ]) {
    const noGit = new GitCheck(() => project, q);
    await noGit.before();
    expect(await noGit.finish()).toBeUndefined();
  }
  for (const raw of [
    " M bad",
    "?? ../outside\0",
    "?? /abs\0",
    Array.from({ length: 501 }, (_, i) => "?? " + i + "\0").join(""),
  ])
    expect(parseStatus(Buffer.from(raw))).toBeUndefined();
});

test("round evidence survives reload and never becomes model input", async () => {
  const { project, w, open, data } = setup();
  init(project);
  writeFileSync(join(project, "AGENTS.md"), "follow test rules");
  const p = await w.folders.openProject({ path: project }, async () => true);
  const shell = process.platform === "win32" ? "powershell" : "bash";
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      answer("", { command: "echo 已拒绝，未执行; exit 1" }, shell),
    )
    .mockResolvedValueOnce(
      answer(
        "",
        { path: "旧 文件", edits: [{ oldText: "dirty", newText: "fixed" }] },
        "edit",
      ),
    )
    .mockResolvedValueOnce(
      answer(
        "",
        { command: shell === "bash" ? "touch created" : "New-Item created" },
        shell,
      ),
    )
    .mockResolvedValueOnce(answer("fixed"))
    .mockResolvedValueOnce(answer("next"));
  vi.stubGlobal("fetch", fetcher);
  const id = w.start("fix", "fake", undefined, undefined, p!.id);
  const view = await done(w, id);
  const receipt = view.messages.at(-1)?.review;
  expect(view.messages.find((m) => m.exit === 1)?.role).toBe("工具失败");
  expect(receipt?.commands.map((c) => c.result)).toEqual([
    "退出码 1",
    "退出码 0",
  ]);
  expect(receipt?.files).toMatchObject([
    { path: "旧 文件", status: "开始前已有修改", diffs: [expect.any(String)] },
    { path: "created", status: "未跟踪 · 来源未确认" },
  ]);
  expect(receipt?.note).toBeUndefined();
  expect(open().view(id).messages.at(-1)?.review).toEqual(receipt);
  w.start("continue", "fake", id);
  await done(w, id);
  expect(fetcher.mock.calls[4][1].body).not.toMatch(
    /luban.run-review|来源未确认|本轮核对/,
  );
  const history = open()
    .view(id)
    .messages.map((m) => m.review)
    .filter(Boolean);
  expect(history).toHaveLength(2);
  expect(history[0]).toEqual(receipt);
  expect(history[1]?.commands).toHaveLength(0);
  const dir = join(data, "sessions");
  const file = join(dir, readdirSync(dir)[0]);
  const lines = readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  const last = lines.at(-1);
  expect(last.customType).toBe("luban.run-review.v1");
  expect(last.data.note).toContain("AGENTS.md");
  last.data.note = "项目约定未加载 · 超过 32 KiB";
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  expect(open().view(id).messages.at(-1)?.review?.note).toBe(last.data.note);
  last.data.start = "invalid";
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  expect(open().view(id).messages.at(-1)?.review).toBeUndefined();
});

import { SessionManager } from "@earendil-works/pi-coding-agent";
import { recordReview, restoreReviews } from "../apps/host/run-review.js";
test("incomplete call, missing exit and old history are distinct", () => {
  const m = SessionManager.inMemory();
  const user = m.appendMessage({
    role: "user",
    content: "inspect",
    timestamp: 1,
  });
  const lines = new Map([[user, { role: "你", text: "inspect" }]]);
  restoreReviews(m.getBranch(), lines);
  expect(lines.get(user)).not.toHaveProperty("review");
  m.appendMessage({
    role: "assistant",
    content: ["a", "b"].map((id) => ({
      type: "toolCall",
      name: "powershell",
      arguments: { command: "echo x" },
      id,
    })),
    timestamp: 2,
  });
  const tool = m.appendMessage({
    role: "toolResult",
    toolCallId: "a",
    toolName: "powershell",
    content: [{ type: "text", text: "通过" }],
    isError: true,
    timestamp: 3,
  });
  lines.set(tool, { role: "工具失败", text: "通过" });
  recordReview(m, { start: null }, []);
  restoreReviews(m.getBranch(), lines);
  expect(lines.get(tool)?.review?.commands.map((c) => c.result)).toEqual([
    "无退出码，查看输出",
    "结果未知",
  ]);
  expect(m.buildSessionContext().messages).toHaveLength(3);
});
test("manual compaction never adds or discards review entries", async () => {
  const { w } = setup();
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(answer("", { path: "notes.txt", content: "demo" }))
      .mockImplementation(async () => answer("summary")),
  );
  const id = w.start("write", "fake");
  await done(w, id);
  w.start("x".repeat(100000), "fake", id);
  await done(w, id);
  w.start("", "fake", id, undefined, undefined, { compact: true });
  const v = await done(w, id);
  expect(v.messages.filter((m) => m.review)).toHaveLength(1);
});
