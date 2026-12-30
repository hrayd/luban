import { normalize } from "node:path";
import type { SessionManager } from "@earendil-works/pi-coding-agent";
import type { Line, RunReview } from "../../packages/protocol/index.js";
import { projectWarning } from "./project-context.js";
import type { Snapshot } from "./git-status.js";
import type { Review } from "./tools.js";

const kind = "luban.run-review.v1";
type Branch = ReturnType<SessionManager["getBranch"]>;
type Receipt = {
  start: string | null;
  elapsedMs?: number;
  timingOnly?: boolean;
  note?: string;
  snapshot?: Snapshot;
  partial?: boolean;
  skipped?: { index: number; reason: string }[];
};
const shell = (name: string) => name === "bash" || name === "powershell";

export function recordReview(
  manager: SessionManager,
  receipt: Receipt,
  commands: Review["commands"],
) {
  const branch = manager.getBranch();
  const start =
    receipt.start === null
      ? 0
      : branch.findIndex((e) => e.id === receipt.start) + 1;
  if (receipt.start !== null && !start) return;
  const entries = branch.slice(start);
  if (!entries.some((e) => e.type === "message" && e.message.role === "user"))
    return;
  if (
    !receipt.note &&
    !entries.some(
      (e) =>
        e.type === "message" &&
        e.message.role === "assistant" &&
        e.message.content.some(
          (c) =>
            c.type === "toolCall" &&
            (shell(c.name) || c.name === "edit" || c.name === "write"),
        ),
    )
  ) {
    // Read-only work needs timing, without attaching a Git snapshot or a review card.
    if (receipt.elapsedMs !== undefined)
      manager.appendCustomEntry(kind, {
        timingOnly: true,
        start: receipt.start,
        elapsedMs: receipt.elapsedMs,
        partial: receipt.partial,
      });
    return;
  }
  // Providers can reuse call IDs across model turns. Keep only unmatched preflight exceptions.
  const skipped: NonNullable<Receipt["skipped"]> = [];
  let index = 0;
  for (const e of entries) {
    if (e.type !== "message" || e.message.role !== "assistant") continue;
    for (const c of e.message.content) {
      if (c.type !== "toolCall" || !shell(c.name)) continue;
      const attempt = commands[index];
      if (attempt?.id === c.id && !attempt.started)
        skipped.push({ index, reason: attempt.reason ?? "执行前已中止" });
      index++;
    }
  }
  manager.appendCustomEntry(kind, {
    ...receipt,
    skipped: skipped.length ? skipped : undefined,
  });
}

function summarize(
  entries: Branch,
  lines: Map<string, Line>,
  data: Receipt,
): RunReview {
  const files = new Map<string, RunReview["files"][number]>();
  function file(path: string) {
    const f = files.get(path) ?? { path, actions: [], diffs: [] };
    files.set(path, f);
    return f;
  }
  const commands: RunReview["commands"] = [];
  const pending = new Map<string, RunReview["commands"][number]>();
  const warnings = new Set<string>();
  const snapshot = data.snapshot;
  const skipped = new Map(data.skipped?.map((s) => [s.index, s.reason]));
  let office = false;
  for (const e of entries) {
    if (e.type !== "message") continue;
    const m = e.message;
    if (m.role === "assistant") {
      for (const c of m.content) {
        if (c.type !== "toolCall" || !shell(c.name)) continue;
        const reason = skipped.get(commands.length);
        const row = {
          command: String(c.arguments?.command ?? c.name),
          result: reason ? "未执行 · " + reason : "结果未知",
        };
        commands.push(row);
        pending.set(c.id, row);
      }
    }
    if (m.role !== "toolResult") continue;
    const line = lines.get(e.id);
    if (!line) continue;
    if (shell(m.toolName)) {
      const command = pending.get(m.toolCallId);
      if (!command) continue;
      pending.delete(m.toolCallId);
      command.anchor = e.id;
      if (typeof line.exit === "number") command.result = "退出码 " + line.exit;
      else if (command.result === "结果未知")
        command.result = "无退出码，查看输出";
      if (line.truncated) command.result += " · 输出已截断";
    }
    if (m.toolName === "office_write") office = true;
    if (m.toolName !== "edit" && m.toolName !== "write") continue;
    if (!line.file || m.isError) {
      warnings.add("文件操作未完成，请检查原件");
      continue;
    }
    const f = file(normalize(line.file));
    f.actions.push(m.toolName === "edit" ? "编辑" : "写入");
    if (line.diff) f.diffs.push(e.id);
  }
  if (data.partial && (commands.length || files.size || warnings.size))
    warnings.add("运行未完整结束，仅列已记录结果");
  const written = files.size;
  const prior = new Set(snapshot?.prior);
  for (const change of snapshot?.changes ?? []) {
    if (typeof change.path !== "string") throw Error();
    const f = file(change.path);
    if (change.before) prior.add(change.path);
    f.status = change.before
      ? change.after
        ? "状态变化"
        : "原状态消失"
      : change.after === "??"
        ? "未跟踪"
        : "出现变化";
    if (change.after?.includes("D")) f.deleted = true;
    if (!f.actions.length) f.status += " · 来源未确认";
  }
  for (const f of files.values()) {
    if (prior.has(f.path)) {
      f.status = ["开始前已有修改", f.status].filter(Boolean).join(" · ");
      warnings.add("含原有修改");
    } else if (snapshot && !f.status) f.status = "未观察到净状态变化";
  }
  if (commands.some((c) => !/^退出码 0(?: |$)/.test(c.result)))
    warnings.add("有命令需核对");
  if (commands.length && !snapshot) warnings.add("Git 状态不可用");
  const details: string[] = [];
  if (snapshot && commands.length)
    details.push("Git 状态未变的文件可能也有修改");
  if (office && (commands.length || written))
    details.push("办公文件另存结果见工具记录");
  const extra = files.size - written;
  const summary =
    written || extra || commands.length || warnings.size
      ? [
          "本轮核对",
          written ? "工具写入 " + written + " 个文件" : "",
          extra ? "另有 " + extra + " 个路径待核对" : "",
          commands.length
            ? "命令 " + commands.length + " 次"
            : "未记录命令验证",
        ]
          .filter(Boolean)
          .join(" · ")
      : "";
  return {
    note: projectWarning(data.note),
    summary,
    files: [...files.values()],
    commands,
    warnings: [...warnings],
    details,
  };
}

export function restoreReviews(branch: Branch, lines: Map<string, Line>) {
  let boundary = 0;
  for (const [i, e] of branch.entries()) {
    if (e.type !== "custom" || e.customType !== kind) continue;
    try {
      const data = e.data as Receipt;
      if (!data || (data.note !== undefined && typeof data.note !== "string"))
        continue;
      if (
        data.snapshot &&
        (!Array.isArray(data.snapshot.changes) ||
          !Array.isArray(data.snapshot.prior))
      )
        continue;
      let start = i;
      while (start > boundary && branch[start - 1].id !== data.start) start--;
      if ((branch[start - 1]?.id ?? null) !== data.start) continue;
      const entries = branch.slice(start, i);
      const last = entries.findLast((entry) => lines.has(entry.id));
      if (!last) continue;
      const requests = entries.filter(
        (e) => e.type === "message" && e.message.role === "user",
      );
      // A queued follow-up has its own boundary. Never assign the whole run to it.
      if (requests.length === 1) {
        const request = lines.get(requests[0].id);
        if (request && data.partial) request.completed = false;
        if (
          request?.completed &&
          typeof data.elapsedMs === "number" &&
          Number.isFinite(data.elapsedMs) &&
          data.elapsedMs >= 0
        )
          request.elapsedMs = data.elapsedMs;
      }
      if (!data.timingOnly)
        lines.get(last.id)!.review = summarize(entries, lines, data);
    } catch {
      /* Unknown or invalid supplementary data never hides the conversation. */
    } finally {
      boundary = i + 1;
    }
  }
}
