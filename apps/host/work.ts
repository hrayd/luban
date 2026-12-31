import { changedCertificate, unknownCertificate, transport } from "./trust.js";
import { isDeepStrictEqual } from "node:util";
import type { ComposerMode } from "../../packages/protocol/index.js";
import { backup, protectedMessage } from "../backup.js";
import { randomUUID } from "node:crypto";
import { type CommandAttempt, tools, target } from "./tools.js";
import {
  Folders,
  verify,
  identity,
  Notice,
  atomic,
} from "./folders.js";
import {
  writeFileSync,
  unlinkSync,
  lstatSync,
  existsSync,
  mkdirSync,
  readFileSync,
} from "node:fs";
import { join, dirname, isAbsolute, relative, extname, normalize } from "node:path";
import {
  CURRENT_SESSION_VERSION,
  createAgentSession,
  createExtensionRuntime,
  ModelRuntime,
  SettingsManager,
  SessionManager,
  type ResourceLoader,
  type AgentSession,
} from "@earendil-works/pi-coding-agent";
import { InMemoryCredentialStore } from "@earendil-works/pi-ai";
import {
  model as defaultModel,
  piDefault,
  type Builtin,
} from "./connection.js";
import type {
  Picture,
  ThinkingLevel,
  Entry,
  Line,
  LineAttachment,
  View,
} from "../../packages/protocol/index.js";

import { Goal, goalExtensions, deliveryKind, type Delivery } from "./goal.js";
import {
  planMarker,
  planTool,
  planText,
  bindGoal,
  intentKind,
  readIntent,
  originalGoal,
  type Intent,
} from "./intent.js";
import { discover } from "./skills.js";
import { recordReview, restoreReviews } from "./run-review.js";
import { codingPolicy, type CodingTrial } from "./coding-policy.js";
import { sessionTitle } from "./session-title.js";
import { systemPrompt } from "./system-prompt.js";
import { GitCheck } from "./git-status.js";
import {
  projectContext,
  projectWarning,
  type ProjectContext,
} from "./project-context.js";
function resources(
  skills: ReturnType<typeof discover>,
  context: ProjectContext,
  prompt: { main: string; append: string[] },
  extensions: ReturnType<typeof goalExtensions>,
): ResourceLoader {
  const runtime = createExtensionRuntime();
  return {
    getExtensions: () => ({ extensions, errors: [], runtime }),
    getSkills: () => skills,
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: context.files }),
    getSystemPrompt: () => prompt.main,
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => prompt.append,
    getAppendSystemPromptSources: () => [],
    extendResources: () => {},
    reload: async () => {},
  };
}
type RecordInfo = Entry & {
  empty?: boolean;
  original?: string;
  modelId?: string;
  identity: string;
  file: string;
};
import { skillLabel } from "./skills.js";
function commentary(signature?: string) {
  if (typeof signature !== "string" || !signature.startsWith("{")) return false;
  try {
    const value = JSON.parse(signature);
    return (
      value.v === 1 &&
      typeof value.id === "string" &&
      value.phase === "commentary"
    );
  } catch {
    return false;
  }
}

// 仅将发送时明确记录的材料转成卡片。旧消息和 Pi 追加的文本原样展示。
const attachmentKind = "luban.attachments";
type AttachmentInfo = { length: number; names: string[] };

function userLine(
  text: string,
  cwd: string,
  images: Picture[],
  info?: AttachmentInfo,
): Line {
  const attachments: LineAttachment[] = [];
  let restoreLength: number | undefined;
  if (
    info &&
    Number.isSafeInteger(info.length) &&
    info.length > 0 &&
    info.length <= text.length &&
    Array.isArray(info.names) &&
    info.names.every((name) => typeof name === "string")
  ) {
    const rows = info.names.map((name) => "\n材料：" + name);
    const block = rows.join("");
    if (text.startsWith(block, info.length)) {
      let body = text.slice(0, info.length);
      for (const [i, name] of info.names.entries()) {
        try {
          if (lstatSync(target(cwd, name)).isFile()) {
            attachments.push({ kind: "file", name });
            continue;
          }
        } catch {}
        body += rows[i];
      }
      const suffix = text.slice(info.length + block.length);
      if (suffix) restoreLength = body.length;
      text = body + suffix;
    }
  }
  for (const { data, mimeType } of images)
    attachments.push({ kind: "image", data, mimeType });
  return {
    role: "你",
    text,
    ...(restoreLength !== undefined ? { restoreLength } : {}),
    ...(attachments.length ? { attachments } : {}),
  };
}

function project(
  messages: AgentSession["messages"],
  cwd: string,
  data: string,
  history?: {
    entries: { id: string; timestamp: string }[];
    attachments: Map<string, AttachmentInfo>;
    delivered: Map<string, string>;
    plans: Set<string>;
    lines: Map<string, Line>;
  },
  planning = false,
  currentAttachments?: AttachmentInfo,
): Line[] {
  const lines: Line[] = [];
  let request: Line | undefined;
  let requestedAt = 0;

  const calls = new Map<
    string,
    { path?: string; output?: string; command?: string; pattern?: string; content?: unknown }
  >();
  function push(line: Line, index: number) {
    if (history) {
      const id = history.entries[index].id;
      history.lines.set(id, line);
      if (line.tool) line.anchor = id;
    }
    lines.push(line);
  }
  for (const [index, m] of messages.entries()) {
    if (m.role !== "user" && m.role !== "assistant" && m.role !== "toolResult")
      continue;
    if (m.role === "assistant")
      for (const c of m.content)
        if (c.type === "toolCall") calls.set(c.id, c.arguments);
    const text =
      m.role !== "toolResult"
        ? ""
        : typeof m.content === "string"
          ? m.content
          : m.content
              .map((c) =>
                c.type === "text"
                  ? c.text
                  : c.type === "image"
                    ? " [图片]"
                    : "",
              )
              .join("");
    if (m.role !== "toolResult") {
      if (m.role === "user") {
        let body = "";
        const images: Picture[] = [];
        if (typeof m.content === "string") body = m.content;
        else
          for (const c of m.content) {
            if (c.type === "text") body += c.text;
            else if (
              c.type === "image" &&
              typeof c.data === "string" &&
              (c.mimeType === "image/png" || c.mimeType === "image/jpeg")
            )
              images.push({ data: c.data, mimeType: c.mimeType });
            else body += " [图片]";
          }
        request = userLine(
          body,
          cwd,
          images,
          history
            ? history.attachments.get(history.entries[index].id)
            : currentAttachments,
        );
        currentAttachments = undefined;
        requestedAt = m.timestamp;
        push(request, index);
      } else {
        if (request) {
          const outcome =
            m.stopReason === "error"
              ? failures[failure(m.errorMessage)]
              : m.stopReason === "aborted"
                ? "已停止。请核对已写文件。"
                : m.stopReason === "length"
                  ? "回复达到长度限制，请核对结果。"
                  : undefined;
          if (outcome) request.outcome = outcome;
          else delete request.outcome;
        }
        if (
          m.content.some(
            (c) =>
              c.type === "toolCall" &&
              (c.name === "finish_goal" || c.name === "submit_plan"),
          )
        )
          continue;
        // A single Responses message can contain blocks from different phases.
        let line: Line | undefined;
        for (const block of m.content) {
          if (block.type !== "text" || !block.text) continue;
          const progress = m.stopReason === "toolUse" || commentary(block.textSignature);
          if (line && !!line.commentary === progress) line.text += block.text;
          else {
            line = {
              role: "Luban",
              text: block.text,
              ...(progress ? { commentary: true } : {}),
            };
            push(line, index);
          }
        }
        if (
          line &&
          !line.commentary &&
          (planning || history?.plans.has(history.entries[index].id))
        ) {
          // A misplaced suffix must never authorize execution. Hide the wire
          // marker independently from the stricter planText acceptance rule.
          const trimmed = line.text.trimEnd();
          if (trimmed.endsWith(planMarker))
            line.text = trimmed.slice(0, -planMarker.length).trimEnd();
        }
        if (history && request) {
          request.completed =
            m.stopReason === "stop" && !!line?.text.trim() && !line.commentary;
          const end =
            m.durationMs === undefined
              ? Date.parse(history.entries[index].timestamp)
              : m.timestamp + m.durationMs;
          const elapsed = end - requestedAt;
          if (
            request.completed &&
            requestedAt > 0 &&
            Number.isFinite(elapsed) &&
            elapsed >= 0
          )
            request.elapsedMs = elapsed;
        }
      }
      continue;
    }
    if (m.toolName === "submit_plan") {
      if (!m.isError && history?.plans.has(history.entries[index].id)) {
        if (request) request.completed = true;
        push({ role: "Luban", text }, index);
      }
      continue;
    }
    if (m.toolName === "finish_goal") {
      const run = history?.delivered.get(history.entries[index].id);
      if (
        run &&
        (m.details as Partial<Delivery> | undefined)?.run === run &&
        !m.isError
      ) {
        if (request) request.completed = true;
        push({ role: "Luban", text }, index);
      }
      continue;
    }
    const args = calls.get(m.toolCallId);
    calls.delete(m.toolCallId);
    const path =
      typeof args?.path === "string"
        ? isAbsolute(args.path)
          ? relative(cwd, args.path)
          : args.path
        : undefined;
    const skill =
      m.toolName === "read" && path?.startsWith("..")
        ? skillLabel(args?.path, data)
        : undefined;
    const d = m.details as
      | {
          output?: string;
          diff?: string;
          exit?: number;
          truncated?: boolean;
          truncation?: { truncated?: boolean };
        }
      | undefined;
    const skipped =
      d?.exit === undefined &&
      /不可执行|工作区外|链接不可用|目标已变化|未执行/.test(text);
    push(
      {
        role: m.isError ? (skipped ? "工具未执行" : "工具失败") : "工具结果",
        tool: m.toolName,
        input:
          skill ??
          [args?.command, path, args?.output, args?.pattern]
            .filter(Boolean)
            .join(" "),
        text: (skill ? args?.path + "\n" : "") + m.toolName + " · " + text,
        diff: typeof d?.diff === "string" ? d.diff : undefined,
        written: !m.isError && m.toolName === "write" && typeof args?.content === "string"
          ? args.content : undefined,
        exit: d?.exit,
        truncated:
          d?.truncated ||
          d?.truncation?.truncated ||
          /\[Showing (?:lines|last)|truncated/i.test(text),
        file:
          !m.isError && ["write", "edit"].includes(m.toolName)
            ? path && normalize(path)
            : !m.isError && m.toolName.startsWith("office_")
              ? d?.output
              : undefined,
      },
      index,
    );
  }
  return lines;
}
function transcript(manager: SessionManager, cwd: string, data: string) {
  const branch = manager.getBranch();
  const entries = branch.filter((e) => e.type === "message");
  const lines = new Map<string, Line>();
  const attachments = new Map<string, AttachmentInfo>();
  const plans = new Set<string>();
  const delivered = new Map<string, string>();
  let planning = false;
  for (const entry of branch) {
    if (
      planning &&
      entry.type === "message" &&
      entry.message.role === "assistant"
    )
      plans.add(entry.id);
    if (entry.type === "custom" && entry.customType === attachmentKind) {
      const info = entry.data as AttachmentInfo & { message: string };
      if (info?.message) attachments.set(info.message, info);
    }
    if (entry.type === "custom" && entry.customType === intentKind) {
      const intent = entry.data as Intent;
      planning = !!intent?.plan;
      const id = intent?.planId;
      if (id) plans.add(id);
    }
    if (entry.type === "custom" && entry.customType === deliveryKind) {
      const d = entry.data as Delivery;
      if (d?.entry && d.run) delivered.set(d.entry, d.run);
    }
  }
  const result = project(
    entries.map((e) => e.message),
    cwd,
    data,
    { entries, lines, delivered, plans, attachments },
  );
  restoreReviews(branch, lines);
  return result;
}
function usage(session: AgentSession, manager: SessionManager) {
  const stats = session.getSessionStats(),
    context = session.getContextUsage();
  const assistants = manager
    .getEntries()
    .flatMap((e) =>
      e.type === "message" && e.message.role === "assistant" ? [e.message] : [],
    );
  const complete =
    stats.tokens.total > 0 && assistants.every((m) => m.usage.totalTokens > 0);
  const priced =
    complete &&
    assistants.every(
      (m) => !m.provider.startsWith("custom-") && m.usage.cost.total > 0,
    );
  return {
    context: context?.tokens || undefined,
    window: session.model?.provider.startsWith("custom-")
      ? undefined
      : context?.contextWindow,
    total: complete ? stats.tokens.total : undefined,
    cost: priced && stats.cost > 0 ? stats.cost : undefined,
  };
}
import { failure, failures } from "./outcome.js";
import type { Link } from "./connection.js";
type Run = {
  title?: AbortController;
  startedAt: number;
  usedTool?: boolean;
  projectNote?: string;
  git?: GitCheck;
  observe?: ReturnType<Link["observe"]>;
  compact?: boolean;
  images?: Picture[];
  attachments?: AttachmentInfo;
  intent: Intent;
  body: string;
  token: string;
  activity?: string;
  commands: CommandAttempt[];
  session?: AgentSession;
  stopped: boolean;
  messages: Line[];
  done?: Promise<void>;
};
export class Work {
  readonly folders: Folders;
  private file: string;
  warning = "";
  private entries: RecordInfo[];
  private generatedAt = new WeakMap<RecordInfo, number>();
  private titles = new Map<string, AbortController>();
  // Only keep discarded Pi input in memory, until the next send or deletion.
  private unsent = new Map<string, NonNullable<View["unsent"]>>();
  private active = new Map<string, Run>();
  get running() {
    return this.active.size > 0;
  }
  private errors = new Map<
    string,
    string | { message: string; failedPin?: string }
  >();
  constructor(
    private data: string,
    private parent: string,
    private notify: () => void,
    private link?: Link,
  ) {
    mkdirSync(data, { recursive: true });
    this.folders = new Folders(data, parent);
    this.file = join(data, "history.json");
    this.entries = [];
    if (existsSync(this.file))
      try {
        const values = JSON.parse(readFileSync(this.file, "utf8"));
        if (
          !Array.isArray(values) ||
          !values.every(
            (e) =>
              e &&
              typeof e.id === "string" &&
              typeof e.title === "string" &&
              typeof e.identity === "string" &&
              typeof e.interrupted === "boolean" &&
              isAbsolute(e.cwd) &&
              dirname(e.file) === join(data, "sessions") &&
              e.file.endsWith("_" + e.id + ".jsonl") &&
              (!existsSync(e.file) || lstatSync(e.file).isFile()),
          ) ||
          new Set(values.map((e) => e.id)).size !== values.length
        )
          throw Error();
        this.entries = values;
      } catch {
        this.warning = protectedMessage(this.file, "会话索引");
      }
  }
  private blocked = new Set<string>();
  get sessionBlocked() {
    return this.blocked.size > 0;
  }
  private openSession(item: RecordInfo) {
    // Pi can rewrite legacy JSONL during open, even for a read-only view.
    try {
      if (!lstatSync(item.file).isFile()) throw Error();
      const rows = readFileSync(item.file, "utf8").trimEnd().split("\n");
      const header = JSON.parse(rows[0]);
      const version = header.version === undefined ? 1 : header.version;
      if (
        header.type !== "session" ||
        header.id !== item.id ||
        header.cwd !== (item.original ?? item.cwd) ||
        !Number.isInteger(version) ||
        version < 1 ||
        version > CURRENT_SESSION_VERSION
      )
        throw Error();
      const ids = new Set<string>();
      for (let i = 1; i < rows.length; i++) {
        const e = JSON.parse(rows[i]);
        if (
          !e ||
          typeof e.type !== "string" ||
          e.type === "session" ||
          (e.type === "message" && typeof e.message?.role !== "string")
        )
          throw Error();
        if (version >= 2) {
          if (
            !e.id ||
            typeof e.id !== "string" ||
            ids.has(e.id) ||
            (e.parentId !== null && !ids.has(e.parentId))
          )
            throw Error();
          ids.add(e.id);
        }
      }
      if (version < CURRENT_SESSION_VERSION) backup(item.file);
      const manager = SessionManager.open(item.file, dirname(item.file));
      this.blocked.delete(item.id);
      return manager;
    } catch {
      this.blocked.add(item.id);
      throw new Notice(protectedMessage(item.file, "会话"));
    }
  }
  private save(entries = this.entries) {
    if (this.warning) throw new Notice(this.warning);
    atomic(this.file, entries);
    this.entries = entries;
  }
  private cancelTitle(id: string) {
    this.titles.get(id)?.abort();
    this.titles.delete(id);
  }
  private async generateTitle(
    id: string,
    text: string,
    model: Builtin,
    key: string,
    job: AbortController,
  ) {
    const signal = AbortSignal.any([job.signal, AbortSignal.timeout(60_000)]);
    try {
      // Share the connection policy, never the main request's certificate errors.
      const scope = transport.getStore()!;
      const title = await transport.run({ ...scope }, () =>
        sessionTitle(text, model, key, signal),
      );
      if (title && !signal.aborted) this.rename(id, title, true);
    } catch {
      // A failed auxiliary request or write leaves the original title intact.
    } finally {
      this.titles.delete(id);
    }
  }
  rename(id: string, title: string, generated = false) {
    const item = this.lookup(id);
    if (!title.trim() || title.length > 120)
      throw new Notice("请输入 1 到 120 个字符的标题");
    const old = item.title;
    item.title = title.trim();
    try {
      this.save();
    } catch (e) {
      item.title = old;
      throw e;
    }
    if (generated && old !== item.title) this.generatedAt.set(item, Date.now());
    else this.generatedAt.delete(item);
    this.cancelTitle(id);
    this.notify();
  }
  remove(id: string) {
    const item = this.lookup(id);
    if (this.active.has(id)) throw new Notice("请先停止，再删除会话。");
    if (existsSync(item.file)) this.openSession(item);
    const previous = this.entries;
    this.save(previous.filter((e) => e !== item));
    try {
      if (existsSync(item.file)) unlinkSync(item.file);
    } catch (e) {
      this.save(previous);
      throw e;
    }
    this.cancelTitle(id);
    this.errors.delete(id);
    this.unsent.delete(id);
    this.notify();
  }
  relocate(id: string, path: string) {
    const item = this.lookup(id);
    if (this.active.has(id)) throw new Notice("运行中不能更改目录");
    const next = this.folders.bind(path);
    if (next.identity !== item.identity)
      throw new Notice("这不是原目录，请重新选择。");
    const copy = {
      ...item,
      original: item.original ?? item.cwd,
      cwd: next.cwd,
    };
    const entries = this.entries.map((e) => (e === item ? copy : e));
    this.save(entries);
  }
  history() {
    return this.entries.map(({ file, identity, original, ...entry }, index) => ({
      ...entry,
      titleGeneratedAt: this.generatedAt.get(this.entries[index]),
      status: entry.interrupted && !this.active.has(entry.id) ? "上次中断" : undefined,
      running: this.active.has(entry.id),
      interrupted: entry.interrupted && !this.active.has(entry.id),
    }));
  }
  private lookup(id: string) {
    const item = this.entries.find((e) => e.id === id);
    if (!item) throw Error("会话不存在");
    return item;
  }
  directory(id: string) {
    return verify(this.lookup(id));
  }
  private requireIdle(id: string) {
    if (this.active.has(id)) throw new Notice("当前会话正在运行，请等待完成或先停止。");
  }
  importText(body: {
    id?: string;
    preview?: string;
    project?: string;
    parent?: string;
    name: string;
    text?: string;
    binary?: string;
  }) {
    const { name, text, binary, id, project, parent } = body;
    const office = /\.(xlsx|docx|pdf)$/i.test(name);
    if (
      typeof name !== "string" ||
      /[\\/:*?"<>|\x00-\x1f]/.test(name) ||
      (office
        ? typeof binary !== "string" ||
          !binary ||
          binary.length > 16 * 1024 * 1024 ||
          Buffer.from(binary, "base64").toString("base64") !== binary
        : typeof text !== "string" ||
          Buffer.byteLength(text) > 1024 * 1024 ||
          !/^.+\.(txt|md|markdown|csv|ts|tsx|js|jsx|json|py|css|html|log|yaml|yml|xml|sql|java|go|rs|c|h|cpp|sh)$/i.test(
            name,
          ) ||
          text.includes("\0"))
    )
      throw new Notice(
        "请使用 12 MB 内的 XLSX、DOCX、PDF 或 1 MB 内的 UTF-8 文本、Markdown、CSV 或源码。",
      );
    const cwd = id
      ? this.directory(id)
      : this.folders.resolve(project, parent, body.preview);
    if (id) this.requireIdle(id);
    const ext = extname(name);
    for (let n = 0; n < 1000; n++) {
      const copy = n ? name.slice(0, -ext.length) + " (" + n + ")" + ext : name;
      try {
        writeFileSync(
          join(cwd, copy),
          office ? Buffer.from(binary!, "base64") : text!,
          { flag: "wx", mode: 0o600 },
        );
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "EEXIST") continue;
        throw e;
      }
      return {
        name: copy,
        folder: !id && !project ? this.folders.draft(cwd) : undefined,
      };
    }
    throw new Notice("重名文件过多，请重命名后重试。");
  }
  locate(id: string, path?: string) {
    const cwd = this.directory(id);
    if (!path) return cwd;
    try {
      const file = target(cwd, path);
      if (lstatSync(file).isFile()) return dirname(file);
    } catch {}
    throw new Notice("成果已移动或无法访问，请打开工作目录重新定位。");
  }
  openMaterial(id: string, name: string) {
    const cwd = this.directory(id);
    let file: string;
    try {
      file = target(cwd, name);
      if (!lstatSync(file).isFile()) throw Error();
    } catch {
      throw new Notice("材料已移动或无法访问，请重新添加。");
    }
    return file;
  }
  exitGoal(id: string, goalId: string) {
    const item = this.lookup(id);
    if (!goalId || this.active.has(id)) throw new Notice("请先停止当前任务");
    const manager = this.openSession(item);
    const intent = readIntent(manager);
    if (intent.goal?.id !== goalId) throw new Notice("目标已变化，请重新核对");
    manager.appendCustomEntry(intentKind, {
      plan: intent.plan,
      permission: intent.permission,
    });
    this.notify();
  }
  view(id: string): View {
    const item = this.lookup(id),
      run = this.active.get(id);
    const manager =
      !run && existsSync(item.file) ? this.openSession(item) : undefined;
    const intent = run?.intent ?? (manager ? readIntent(manager) : {});
    const messages =
      run?.messages ??
      (manager ? transcript(manager, item.cwd, this.data) : []);
    const problem = this.errors.get(id);
    const error = typeof problem === "object" ? problem.message : problem;
    const checkCertificate =
      typeof problem === "object" &&
      !!item.connectionId &&
      this.link?.find(item.connectionId)?.config.pin === problem.failedPin;
    if (typeof problem === "object") {
      const last = messages.findLast((m) => m.role === "你");
      if (
        last?.outcome === failures.network ||
        last?.outcome === failures.unknown
      )
        delete last.outcome;
    }
    return {
      ...this.history().find((e) => e.id === id)!,
      goalId: intent.goal?.id,
      planning: intent.plan,
      permission: intent.permission,
      planId: intent.planId,
      projectNote: projectWarning(run?.projectNote),
      unavailable: (() => {
        try {
          verify(item);
          return false;
        } catch {
          return true;
        }
      })(),
      messages,
      runId: run?.token,
      queued: run?.session?.pendingMessageCount
        ? [...run.session.getSteeringMessages(), ...run.session.getFollowUpMessages()]
        : undefined,
      unsent: this.unsent.get(id),
      startedAt: run?.startedAt,
      stopping: run?.stopped,
      compacting: run?.compact || run?.session?.isCompacting,
      activity: run?.stopped ? "正在停止，已写文件保留…" : run?.activity,
      running: !!run,
      error,
      checkCertificate: checkCertificate || undefined,
    };
  }
  start(
    text: string,
    key: string,
    id?: string,
    model: Builtin = defaultModel,
    projectId?: string,
    options: {
      expected?: string;
      preview?: string;
      connectionId?: string;
      mode?: ComposerMode;
      materials?: string[];
      executePlan?: string;
      trial?: CodingTrial;
      allowTools?: boolean;
      compact?: boolean;
      images?: Picture[];
    } = {},
  ) {
    const { expected, preview, connectionId, allowTools = true } = options;
    const mode = options.mode ?? {};
    if (
      (mode.permission !== undefined &&
        !["standard", "read", "none"].includes(mode.permission)) ||
      (mode.plan !== undefined && typeof mode.plan !== "boolean") ||
      (mode.goal !== undefined && typeof mode.goal !== "boolean") ||
      (mode.goalId !== undefined && typeof mode.goalId !== "string")
    )
      throw new Notice("请核对目标和权限");
    if (this.warning) throw new Notice(this.warning);
    if (id) this.requireIdle(id);
    if (
      options.compact &&
      (!id || this.lookup(id).connectionId !== connectionId)
    )
      throw new Notice("请使用当前会话连接压缩");
    const images = options.images ?? [];
    if (!Array.isArray(images)) throw new Notice("请选择 PNG 或 JPEG 图片");
    for (const image of images) {
      if (!model.input.includes("image"))
        throw new Notice("当前模型不支持图片，请移除图片或切换模型。");
      if (
        typeof image?.data !== "string" ||
        image.data.length > 4 * Math.ceil((10 * 1024 * 1024) / 3) ||
        !(
          (image.mimeType === "image/png" &&
            image.data.startsWith("iVBORw0KGgo")) ||
          (image.mimeType === "image/jpeg" && image.data.startsWith("/9j/"))
        )
      )
        throw new Notice("请选择 PNG 或 JPEG 图片");
    }
    if (options.executePlan !== undefined) {
      if (
        !id ||
        !options.executePlan ||
        typeof options.executePlan !== "string" ||
        text ||
        options.compact ||
        images.length ||
        options.materials?.length ||
        mode.plan
      )
        throw new Notice("请核对计划和未发送的输入");
      text = "执行刚才确认的计划。";
    }
    if ((!options.compact && !text.trim()) || !key) throw Error("无法开始");
    const materials = options.materials ?? [];
    if (
      !Array.isArray(materials) ||
      materials.some((name) => typeof name !== "string")
    )
      throw new Notice("请核对材料");
    const body = text;
    text = [body, ...materials.map((name) => "材料：" + name)].join("\n");
    const dir = join(this.data, "sessions");
    let item: RecordInfo, manager: SessionManager;
    if (id) {
      item = this.lookup(id);
      if (!connectionId && (item.modelId ?? defaultModel.id) !== model.id)
        throw Error("请恢复此会话的模型连接");
      verify(item);
      if (!existsSync(item.file)) {
        if (!item.empty) throw new Notice("没有可接续的历史，请新建会话。");
        manager = SessionManager.create(item.cwd, dir, { id });
        item.file = manager.getSessionFile()!;
        item.original = undefined;
      } else manager = this.openSession(item);
      if (
        manager.getCwd() !== (item.original ?? item.cwd) ||
        manager.getSessionId() !== id
      )
        throw Error("历史关联不匹配");
    } else {
      const cwd = this.folders.resolve(projectId, expected, preview);
      manager = SessionManager.create(cwd, dir);
      item = {
        modelId: model.id,
        id: manager.getSessionId(),
        cwd,
        identity: identity(cwd),
        title: body.slice(0, 28),
        file: manager.getSessionFile()!,
        interrupted: false,
      };
    }
    const prior = readIntent(manager);
    if (options.executePlan) {
      const last = manager.getBranch().findLast((e) => e.type === "message");
      if (
        !prior.plan ||
        item.interrupted ||
        prior.planId !== options.executePlan ||
        last?.id !== options.executePlan ||
        !!mode.goal !== !!prior.goal
      )
        throw new Notice("计划已变化，请核对最新回复");
      const original = last.message;
      const visible = manager
        .buildSessionProjection()
        .entries.find((e) => e.sourceEntry.id === last.id);
      if (
        !visible?.messages.some((m) => {
          if (
            !("content" in m) ||
            !("content" in original) ||
            !isDeepStrictEqual(m.content, original.content)
          )
            return false;
          if (original.role === "assistant" && m.role === "assistant")
            return original.stopReason === "stop";
          return (
            original.role === "toolResult" &&
            original.toolName === "submit_plan" &&
            !original.isError &&
            (original.details as { submitted?: boolean })?.submitted &&
            m.role === "toolResult" &&
            m.toolName === "submit_plan" &&
            m.toolCallId === original.toolCallId
          );
        })
      )
        throw new Notice("计划已不在当前上下文，请重新规划");
      if (
        (prior.permission === "none" && mode.permission !== "none") ||
        (prior.permission === "read" &&
          (!mode.permission || mode.permission === "standard"))
      )
        throw new Notice("请沿用规划时的工具权限，或退出 Plan 后重新发送");
    }
    if (
      !options.compact &&
      (mode.goalId !== prior.goal?.id ||
        (mode.goalId !== undefined && !mode.goal))
    )
      throw new Notice("目标已变化，请核对当前会话");
    if (
      !options.compact &&
      prior.goal &&
      !originalGoal(manager, prior.goal)?.trim()
    )
      throw new Notice("无法恢复目标，请退出目标后重新设置");
    if (id && connectionId !== item.connectionId) {
      const history = manager.buildSessionContext().messages;
      if (
        !model.input.includes("image") &&
        history.some(
          (m) =>
            "content" in m &&
            Array.isArray(m.content) &&
            m.content.some((c) => c.type === "image"),
        )
      )
        throw new Notice("历史含图片，请切换视觉模型或新建会话");
      if (!allowTools && history.some((m) => m.role === "toolResult"))
        throw new Notice("历史含工具结果，请更换模型或新建会话");
    }
    const snapshot = { ...item };
    item.connectionId = connectionId;
    item.modelId = model.id;
    item.empty = false;

    item.interrupted = true;
    try {
      this.save([item, ...this.entries.filter((e) => e !== item)]);
    } catch (e) {
      Object.assign(item, snapshot, {
        connectionId: snapshot.connectionId,
        modelId: snapshot.modelId,
      });
      throw e;
    }
    const attachments = materials.length || images.length
      ? { length: body.length, names: materials }
      : undefined;
    const run: Run = {
      attachments,
      startedAt: Date.now(),
      body,
      intent: options.compact
        ? prior
        : { goal: prior.goal, plan: mode.plan, permission: mode.permission },
      token: randomUUID(),
      observe: connectionId ? this.link?.observe(connectionId) : undefined,
      compact: options.compact,
      images,
      activity: options.compact ? "正在压缩上下文…" : undefined,
      commands: [],
      stopped: false,
      messages: [
        ...transcript(manager, item.cwd, this.data),
        ...(options.compact ? [] : [userLine(text, item.cwd, images, attachments)]),
      ],
    };
    this.errors.delete(item.id);
    if (!run.compact) this.unsent.delete(item.id);
    this.active.set(item.id, run);
    const config = connectionId
      ? this.link?.find(connectionId)?.config
      : undefined;
    if (id && snapshot.connectionId !== connectionId) this.cancelTitle(id);
    if (!id && config) {
      run.title = new AbortController();
      this.titles.set(item.id, run.title);
    }
    run.done = transport.run(
      {
        origin: new URL(model.baseUrl).origin,
        pin: config?.pin,
        allowHttp: config?.allowHttp,
        custom: !!config?.api,
      },
      () =>
        this.execute(
          item,
          manager,
          run,
          text,
          key,
          model,
          allowTools,
          mode,
          options.compact ? undefined : options.trial,
          connectionId && !options.trial
            ? this.link?.thinkingOverride(connectionId)
            : undefined,
        ),
    );
    this.notify();
    return item.id;
  }
  protected prompt(
    active: ReturnType<typeof tools>,
    mode: ComposerMode,
    context: ProjectContext,
  ) {
    return {
      main: systemPrompt(active, mode, context.files.length > 0),
      append: [] as string[],
    };
  }
  private async execute(
    item: RecordInfo,
    manager: SessionManager,
    run: Run,
    text: string,
    key: string,
    model: Builtin,
    allowTools: boolean,
    mode: ComposerMode,
    trial?: CodingTrial,
    thinking?: ThinkingLevel,
  ) {
    const start = manager.getLeafId();
    let hasProgress = false;
    let submittingPlan = false;
    let submittedId: string | undefined;
    let delivery: Delivery | undefined;
    let runtime: ModelRuntime | undefined;
    try {
      runtime = await ModelRuntime.create({
        modelsPath: null,
        credentials: new InMemoryCredentialStore(),
        refreshOnCreate: false,
      });
      if (model.provider.startsWith("custom-"))
        runtime.registerProvider(model.provider, {
          baseUrl: model.baseUrl,
          api: model.api,
          models: [model],
        });
      await runtime.setRuntimeApiKey(model.provider, key);
      const skills = discover(this.data);
      const selected = skills.skills.find(
        (s) => text.split(" ")[0] === "/skill:" + s.name,
      );
      if (
        allowTools &&
        !run.compact &&
        !mode.plan &&
        (!mode.permission || mode.permission === "standard") &&
        this.folders.projectTrust(item)
      ) {
        run.git = new GitCheck(() =>
          !run.stopped && this.folders.projectTrust(item)
            ? verify(item)
            : undefined,
        );
      }
      const customTools =
        !allowTools || mode.permission === "none"
          ? []
          : tools(
              () => verify(item),
              run.commands,
              skills.skills,
              selected?.baseDir,
              model.input.includes("image"),
              run.git,
            ).filter(
              (tool) =>
                !(mode.plan || mode.permission === "read") ||
                ["read", "ls", "grep", "find", "office_read"].includes(
                  tool.name,
                ),
            );
      const trust =
        !run.compact && customTools.some((t) => t.name === "read")
          ? this.folders.projectTrust(item)
          : undefined;
      const context: ProjectContext = trust
        ? projectContext(verify(item))
        : {
            files: [],
            note:
              trust === false
                ? "项目未确认信任，本轮未自动加载项目约定"
                : undefined,
          };
      run.projectNote = context.note;
      const goal =
        mode.goal && !mode.plan && !run.compact && customTools.length
          ? new Goal(
              manager,
              () => run.stopped,
              run.token,
              item.cwd,
              () => {
                this.discardQueued(item.id, run);
                void run.session?.abort();
              },
            )
          : undefined;
      if (goal) customTools.push(goal.tool());
      submittingPlan = !!mode.plan && !run.compact && customTools.length > 0;
      if (submittingPlan) customTools.push(planTool(manager, run.token));
      const policy = trial
        ? codingPolicy(trial, model, customTools, text)
        : undefined;
      const prompt = this.prompt(customTools, mode, context);
      if (policy) prompt.append = policy.append;
      const { session } = await createAgentSession({
        cwd: verify(item),
        agentDir: this.data,
        model,
        modelRuntime: runtime,
        sessionManager: manager,
        resourceLoader: resources(
          skills,
          context,
          prompt,
          goalExtensions(
            goal,
            !run.compact && mode.goal
              ? () =>
                  run.intent.goal
                    ? originalGoal(manager, run.intent.goal)
                    : undefined
              : undefined,
            manager
              .getBranch()
              .some(
                (e) =>
                  e.type === "custom_message" &&
                  e.customType === "luban.goal-check",
              ),
          ),
        ),
        // Only the user may retry a failed request, including transport errors.
        settingsManager: SettingsManager.inMemory({
          retry: { enabled: false, provider: { maxRetries: 0 } },
        }),
        tools: customTools.map((t) => t.name),
        customTools,
        // Fresh runs use the SDK default. On resume Pi would otherwise restore
        // a stale session entry after reset or a switch to a different model.
        thinkingLevel:
          policy?.thinkingLevel ??
          thinking ??
          (start ? piDefault(model) : undefined),
      });
      run.session = session;
      // Keep the persisted transcript (including review anchors) intact while streaming.
      const current: AgentSession["messages"] = [];
      const previous = run.compact ? run.messages : run.messages.slice(0, -1);
      let settled = false;
      let bind =
        !run.compact && (mode.goal || mode.plan || readIntent(manager).plan);

      let pendingAttachments = run.attachments;
      let rejectedPlans = 0;
      session.subscribe((event) => {
        if (
          submittingPlan &&
          event.type === "message_end" &&
          event.message.role === "toolResult"
        ) {
          const m = event.message;
          if (
            m.toolName === "submit_plan" &&
            (m.isError || !(m.details as { submitted?: boolean })?.submitted)
          ) {
            if (++rejectedPlans === 3) {
              this.errors.set(item.id, "计划提交未成功，请核对后继续。");
              this.discardQueued(item.id, run);
              void session.abort();
            }
          } else if (m.toolName === "submit_plan") rejectedPlans = 0;
        }
        if (goal && event.type === "message_end") {
          goal.observe(event.message);
        }
        // Pi 在 message_end 通知返回后才写入用户条目。下一次事件核对刚写入的用户条目。
        if (pendingAttachments && current.at(-1)?.role === "user") {
          const entry = manager.getLeafEntry();
          if (
            entry?.type === "message" &&
            isDeepStrictEqual(entry.message, current.at(-1))
          ) {
            manager.appendCustomEntry(attachmentKind, {
              message: entry.id,
              ...pendingAttachments,
            });
          }
          pendingAttachments = undefined;
        }
        if (
          bind &&
          event.type === "message_start" &&
          event.message.role === "assistant"
        ) {
          bind = false;
          if (mode.goal)
            run.intent.goal ??= bindGoal(manager, run.token, run.body);
          run.intent.status = "active";
          manager.appendCustomEntry(intentKind, { ...run.intent });
        }
        if (event.type === "tool_execution_start") run.usedTool = true;
        if (event.type === "tool_execution_end") {
          run.activity = "等待模型响应";
          this.notify();
        }
        if (event.type === "agent_settled") settled = true;
        if (event.type === "agent_start") settled = false;
        if (
          event.type === "message_update" ||
          event.type === "message_end" ||
          event.type === "tool_execution_start"
        ) {
          run.activity =
            event.type === "tool_execution_start"
              ? event.toolName === "submit_plan"
                ? "正在整理计划"
                : event.toolName === "finish_goal"
                  ? "正在核对目标"
                  : "正在执行 " +
                    event.toolName +
                    " · " +
                    (skillLabel(event.args?.path, this.data) ??
                      event.args?.path ??
                      event.args?.output ??
                      event.args?.command ??
                      "")
              : event.type === "message_end"
                ? "等待模型响应"
                : "正在生成回复";
          if (event.type === "message_end") {
            if (pendingAttachments && event.message.role === "user") {
              // 技能等可能改写输入，无法核对原文时保留整条消息。
              const content = event.message.content;
              const prompt =
                typeof content === "string"
                  ? content
                  : content[0]?.type === "text" ? content[0].text : "";
              if (!prompt.startsWith(text))
                pendingAttachments = run.attachments = undefined;
            }
            current.push(event.message);
          }
          const projected = project(
            current,
            item.cwd,
            this.data,
            undefined,
            mode.plan,
            run.attachments,
          );
          hasProgress ||=
            !!goal || projected.some((line) => line.commentary || line.tool);
          run.messages = [...previous, ...projected];
          if (event.type === "message_update")
            run.messages.push(
              ...project(
                [event.message],
                item.cwd,
                this.data,
                undefined,
                mode.plan,
              ),
            );
          this.notify();
        }
      });
      if (run.stopped) return;
      if (run.compact) {
        try {
          await session.compact();
        } catch (e) {
          this.errors.set(
            item.id,
            /already compacted|nothing to compact/i.test(String(e))
              ? "内容过少或已经压缩。"
              : "压缩失败，请检查连接。",
          );
        }
        item.interrupted = false;
        return;
      }
      if (run.title && !run.title.signal.aborted) {
        void this.generateTitle(item.id, run.body, model, key, run.title);
        run.title = undefined;
      }
      await session.prompt(text, {
        images: run.images?.map(({ data, mimeType }) => ({
          type: "image",
          data,
          mimeType,
        })),
      });
      await session.waitForIdle();
      const last = session.messages.at(-1);
      if (settled && session.isIdle && last?.role === "toolResult")
        delivery = goal?.delivery();
      if (
        submittingPlan &&
        settled &&
        session.isIdle &&
        !run.stopped &&
        last?.role === "toolResult"
      ) {
        const end = manager.getBranch().findLast((e) => e.type === "message");
        if (
          end?.message.role === "toolResult" &&
          end.message.toolName === "submit_plan" &&
          !end.message.isError
        ) {
          const details = end.message.details as
            { run?: string; submitted?: boolean } | undefined;
          if (details?.run === run.token && details.submitted)
            submittedId = end.id;
        }
      }
      if (delivery || submittedId)
        run.observe?.(undefined, run.usedTool, !!run.images?.length);
      if (!run.stopped && last?.role === "assistant") {
        const error =
          last.stopReason === "error" ? failure(last.errorMessage) : undefined;
        if (error) this.errors.set(item.id, failures[error]);
        if (last.stopReason !== "aborted")
          run.observe?.(error, run.usedTool, !error && !!run.images?.length);
      }
      if (
        goal &&
        !delivery &&
        !run.stopped &&
        !this.errors.has(item.id) &&
        !goal.paused
      )
        this.errors.set(item.id, "目标尚未确认完成，请核对进度。");
      if (goal?.paused && !run.stopped) this.errors.set(item.id, goal.paused);
      item.interrupted =
        !existsSync(item.file) ||
        (!settled && !session.isIdle) ||
        (!run.stopped &&
          !delivery &&
          !submittedId &&
          !goal?.paused &&
          last?.role !== "assistant");
    } catch {
      this.errors.set(item.id, "任务未完成，请检查连接和工作目录。");
    } finally {
      const certificateError = transport.getStore()?.error;
      if (certificateError && !run.stopped)
        this.errors.set(
          item.id,
          certificateError === changedCertificate ||
            certificateError === unknownCertificate
            ? {
                message: certificateError,
                failedPin: transport.getStore()?.pin,
              }
            : certificateError,
        );
      try {
        if (run.session) item.usage = usage(run.session, manager);
      } catch {
        item.usage = undefined;
      }
      try {
        this.discardQueued(item.id, run);
        run.session?.dispose();
        await runtime?.dispose();
      } catch {
        this.errors.set(item.id, "资源释放异常，请检查残留进程。");
      }
      if (!run.compact && run.session) {
        try {
          const snapshot = await run.git?.finish();
          if (delivery && !run.stopped && !item.interrupted)
            manager.appendCustomEntry(deliveryKind, delivery);
          if (
            mode.plan &&
            !item.interrupted &&
            !run.stopped &&
            !this.errors.has(item.id)
          ) {
            if (submittingPlan) run.intent.planId = submittedId;
            else {
              const last = manager
                .getBranch()
                .findLast((e) => e.type === "message");
              if (
                last?.message.role === "assistant" &&
                last.message.stopReason === "stop"
              ) {
                const reply = last.message.content
                  .filter(
                    (c) => c.type === "text" && !commentary(c.textSignature),
                  )
                  .map((c) => (c.type === "text" ? c.text : ""))
                  .join("");
                if (planText(reply)) run.intent.planId = last.id;
              }
            }
          }
          if (run.intent.goal || mode.plan) {
            const status =
              run.stopped || item.interrupted
                ? "paused"
                : (delivery?.status ?? "paused");
            manager.appendCustomEntry(intentKind, {
              ...run.intent,
              status,
              goal: status === "completed" ? undefined : run.intent.goal,
            });
          }
          recordReview(
            manager,
            {
              start,
              elapsedMs: hasProgress ? Date.now() - run.startedAt : undefined,
              note: run.projectNote,
              snapshot,
              partial:
                run.stopped || item.interrupted || this.errors.has(item.id),
            },
            run.commands,
          );
        } catch {
          const prior = this.errors.get(item.id);
          this.errors.set(
            item.id,
            [
              typeof prior === "object" ? prior.message : prior,
              "本轮核对未保存。",
            ]
              .filter(Boolean)
              .join(" "),
          );
        }
      }
      if (run.title) this.cancelTitle(item.id);
      this.active.delete(item.id);
      if (run.stopped) {
        item.interrupted = false;
        this.errors.set(
          item.id,
          "已停止。已写文件保留，外部进程状态请手动核对。",
        );
        item.empty = !existsSync(item.file);
      }
      try {
        this.save();
      } catch {
        this.errors.set(item.id, "未能保存会话状态，请检查数据目录。");
      }
      this.notify();
    }
  }
  private discardQueued(id: string, run: Run) {
    if (!run.session?.pendingMessageCount) return;
    const { steering, followUp } = run.session.clearQueue();
    this.unsent.set(id, { runId: run.token, texts: [...steering, ...followUp] });
  }
  async supplement(
    id: string,
    token: string,
    mode: "steer" | "followUp",
    text: string,
  ) {
    const run = this.active.get(id),
      session = run?.session;
    const late = new Notice(
      "当前运行已结束或正在停止。输入已保留，请按新一轮发送。",
    );
    if (
      !run ||
      run.token !== token ||
      run.stopped ||
      !session?.isStreaming ||
      session.isCompacting
    )
      throw late;
    if (
      !["steer", "followUp"].includes(mode) ||
      typeof text !== "string" ||
      !text.trim()
    )
      throw new Notice("请选择补充时机并输入文字");
    await session[mode](text);
    if (this.active.get(id) !== run || run.stopped || !session.isStreaming) {
      session.clearQueue();
      throw late;
    }
    this.notify();
  }
  async stop(id: string, token?: string) {
    const run = this.active.get(id);
    if (!run || (token !== undefined && run.token !== token)) return;
    this.cancelTitle(id);
    run.stopped = true;
    run.git?.stop();
    this.discardQueued(id, run);
    this.notify();
    run.session?.abortCompaction();
    await run.session?.abort();
    await run.done;
  }
  usesConnection(id: string) {
    return this.entries.some(
      (e) => e.connectionId === id && this.active.has(e.id),
    );
  }
  async stopConnection(id: string) {
    for (const e of this.entries)
      if (e.connectionId === id) this.cancelTitle(e.id);
    await Promise.all(
      this.entries
        .filter((e) => e.connectionId === id)
        .map((e) => this.stop(e.id)),
    );
  }
  async shutdown() {
    for (const id of this.titles.keys()) this.cancelTitle(id);
    await Promise.all([...this.active.keys()].map((id) => this.stop(id)));
  }
}
