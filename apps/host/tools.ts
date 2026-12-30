import { officeTools } from "./office/index.js";
import { constants, accessSync, lstatSync, realpathSync } from "node:fs";
import { resolve, join, relative, isAbsolute, sep } from "node:path";
import { randomUUID } from "node:crypto";
import {
  createReadToolDefinition,
  createWriteToolDefinition,
  createEditToolDefinition,
  createLsToolDefinition,
  createFindToolDefinition,
  createGrepToolDefinition,
  createBashToolDefinition,
  createPowerShellToolDefinition,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { Pending } from "../../packages/protocol/index.js";

export function target(root: string, input: string, create = false) {
  if (/^~|^file:|\0/i.test(input) || input.split(/[\\/]/).includes(".."))
    throw Error("请导入文件或打开对应目录");
  if (process.platform === "win32" && input.startsWith("\\\\"))
    throw Error("不支持网络路径");
  const path = resolve(root, input),
    rel = relative(root, path);
  if (
    rel === ".." ||
    rel.startsWith(".." + sep) ||
    isAbsolute(rel) ||
    rel.includes(":")
  )
    throw Error("文件在工作区外");
  let current = root;
  for (const part of rel.split(sep)) {
    current = join(current, part);
    const s = lstatSync(current, { throwIfNoEntry: false });
    if (!s && create) break;
    if (
      !s ||
      s.isSymbolicLink() ||
      (!s.isDirectory() && (!s.isFile() || s.nlink > 1))
    )
      throw Error("文件不存在或链接不可用");
  }
  return create ? path : realpathSync(path);
}
function risk(command: string) {
  if (
    /\b(rm|rmdir|del|erase|remove-item|unlink|truncate|format-volume|git\s+(clean|reset|restore|checkout)|find\b.*-delete)\b/i.test(
      command,
    )
  )
    return "可能删除文件或丢失已有修改，无法保证恢复。";
  if (
    /\b(sudo|runas|chmod|chown|reg|set-executionpolicy|launchctl|shutdown|mkfs|diskpart)\b/i.test(
      command,
    )
  )
    return "可能修改系统设置或权限。";
  if (
    /\b(curl|wget|scp|ssh|rsync|invoke-webrequest|invoke-restmethod|send-mailmessage|publish|push|upload|deploy)\b/i.test(
      command,
    )
  )
    return "可能向外部发送资料或发布变更。";
  if (
    /\b(install|npx|eval|iex|bash|sh|pwsh|powershell|osascript)\b|(?:^|\s)(?:\.\.\/|\.\/|~[\\/]|[a-z]:[\\/]|\/(?!dev\/null))|(?:node|python\d*)\s+-[ec]|>\s*[^>\s]/i.test(
      command,
    )
  )
    return "可能执行额外脚本、覆盖文件或访问工作区外的资料。";
}
// Only a complete, literal request for named regular files can pre-authorize
// deletion. Paths from tools, tool output and quoted instructions never add grants.
function stamp(path: string) {
  const s = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return s ? [s.dev, s.ino, s.ctimeNs, s.size].join("/") : "absent";
}
function deletion(command: string) {
  const match = /^(?:rm|Remove-Item)\s+(?:(?:-f|-Force|--)\s+)*([^\n]+)$/i.exec(
    command.trim(),
  );
  if (!match) return;
  const names = match[1].split(/\s+/);
  if (names.every((n) => /^[\p{L}\p{N}_.][\p{L}\p{N}_.\/-]*$/u.test(n)))
    return names;
}
function commandTargets(cwd: string, command: string) {
  return [...command.matchAll(/"([^"]+)"|'([^']+)'|[^\s;&|<>]+/g)].map((m) =>
    resolve(cwd, m[1] ?? m[2] ?? m[0]),
  );
}
type Decision = "allowed" | "refused" | "timeout" | "cancelled" | "stopped";
type CommandAttempt = { id: string; started: boolean; reason?: string };
export class Review {
  refusal?: string;
  pending?: Pending;
  private settle?: (decision: Decision) => void;
  private denied = new Set<string>();
  private protectedFiles = new Set<string>();
  checkMutation(files: string[]) {
    if (files.some((f) => this.protectedFiles.has(f)))
      throw Error("已拒绝，未执行。不能改用其他方式修改同一目标。");
  }
  private grants = new Map<string, string>();
  private closed = false;
  // Execution boundary, independent of any untrusted output printed by a process.
  readonly commands: CommandAttempt[] = [];
  constructor(
    private notify: () => void,
    cwd?: string,
    instruction = "",
  ) {
    const list =
      /^(?:请)?(?:确认)?(?:永久)?删除\s*(?:以下文件[：:])?\s*([^\n]+?)。?$/u.exec(
        instruction.trim(),
      );
    if (!cwd || !list) return;
    const selected = list[1].split(/[、,，]/).map((n) => n.trim());
    if (
      selected.some(
        (n) =>
          !/^([\p{L}\p{N}_][\p{L}\p{N}_.-]*)(\/[\p{L}\p{N}_][\p{L}\p{N}_.-]*)*$/u.test(
            n,
          ),
      )
    )
      return;
    for (const name of selected) {
      try {
        const file = target(cwd, name);
        if (lstatSync(file).isFile()) this.grants.set(file, stamp(file));
      } catch {}
    }
  }
  authorized(cwd: string, command: string) {
    const names = deletion(command);
    if (
      !names?.length ||
      this.closed ||
      names.some((n) => n.split("/").includes(".."))
    )
      return false;
    const files = names.map((n) => resolve(cwd, n));
    if (
      !files.every(
        (f) =>
          this.grants.has(f) &&
          target(cwd, f) === f &&
          this.grants.get(f) === stamp(f),
      )
    )
      return false;
    files.forEach((f) => this.grants.delete(f));
    return true;
  }
  close() {
    this.closed = true;
    this.settle?.("stopped");
  }

  decide(id: string, yes: boolean) {
    if (!this.pending || id !== this.pending.id) return false;
    this.settle?.(yes ? "allowed" : "refused");
    return true;
  }
  cancel() {
    this.settle?.("cancelled");
  }
  async ask(
    command: string,
    reason: string,
    signal?: AbortSignal,
    paths: string[] = [],
    key = command,
    displayTarget?: string,
    mutationTargets: string[] = [],
  ) {
    const versions = paths.map(stamp);
    if (this.closed) throw Error("已停止，未执行");
    if (this.denied.has(key) || this.pending || signal?.aborted)
      throw Error("操作未获允许");
    const decision = await new Promise<Decision>((resolve) => {
      const timer = setTimeout(() => this.settle?.("timeout"), 120000);
      const cancel = () => this.cancel();
      this.settle = (result) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        this.pending = undefined;
        this.settle = undefined;
        if (result !== "allowed") this.denied.add(key);
        if (result === "refused")
          for (const f of mutationTargets) this.protectedFiles.add(f);
        resolve(result);
        this.notify();
      };
      this.pending = {
        id: randomUUID(),
        command,
        reason,
        target: displayTarget,
      };
      signal?.addEventListener("abort", cancel, { once: true });
      this.notify();
    });
    if (
      decision === "allowed" &&
      paths.some((path, i) => stamp(path) !== versions[i])
    )
      throw Error("目标已变化，未执行，请重新核对。");
    if (decision !== "allowed") {
      const reason = {
        refused: "已拒绝",
        timeout: "确认超时",
        cancelled: "已取消",
        stopped: "已停止",
      }[decision];
      if (decision !== "stopped") this.refusal = reason;
      throw Error(reason + "，未执行。禁止重试同一操作。");
    }
    if (this.closed || signal?.aborted) throw Error("已停止，未执行");
  }
}
export function tools(
  check: () => string,
  review: Review,
  skills: { baseDir: string; filePath: string }[] = [],
  selected?: string,
  vision = false,
  git?: import("./git-status.js").GitCheck,
) {
  const opened = new Set(selected ? [selected] : []);
  function readPath(path: string) {
    if (isAbsolute(path)) {
      for (const skill of skills) {
        if (path !== skill.filePath && !opened.has(skill.baseDir)) continue;
        if (
          !lstatSync(skill.baseDir).isDirectory() ||
          realpathSync(skill.baseDir) !== skill.baseDir
        )
          continue;
        const rel = relative(skill.baseDir, path);
        if (isAbsolute(rel) || rel.startsWith("..")) continue;
        const file = target(skill.baseDir, path);
        if (path === skill.filePath) opened.add(skill.baseDir);
        return file;
      }
    }
    return target(cwd, path);
  }
  const cwd = check();
  // Pi's heterogeneous tool schemas validate input before this shared execute hook.
  const definitions = [
    createReadToolDefinition(cwd),
    createWriteToolDefinition(cwd),
    createEditToolDefinition(cwd),
    createLsToolDefinition(cwd),
    createFindToolDefinition(cwd),
    createGrepToolDefinition(cwd),
    process.platform === "win32"
      ? createPowerShellToolDefinition(cwd, { exposeSessionEnvironment: false })
      : createBashToolDefinition(cwd, {
          exposeSessionEnvironment: false,
          shellPath: "/bin/bash",
        }),
  ];
  const native = (definitions as unknown as ToolDefinition[]).map(
    (tool): ToolDefinition => ({
      ...tool,
      async execute(id, input, signal, update, ctx) {
        check();
        let approved = false;
        const params = input as { command?: string; path?: string };
        const attempt: CommandAttempt | undefined =
          tool.name === "bash" || tool.name === "powershell"
            ? { id, started: false }
            : undefined;
        if (attempt) {
          review.commands.push(attempt);
          const command = params.command!,
            reason = risk(command);
          if (reason) review.checkMutation(commandTargets(cwd, command));
          if (reason && !review.authorized(cwd, command)) {
            const paths = commandTargets(cwd, command);
            // Use quoted literals for display and denial matching only, never for pre-approval.
            const literal =
              /^(?:rm|Remove-Item|unlink)\s+(?:(?:-[firv]+|-Force|-LiteralPath|--)\s+)*(?:"([^"\n$`]+)"|'([^'\n]+)'|([\p{L}\p{N}_.\/-]+))$/iu.exec(
                command.trim(),
              );
            const names = literal
              ? [literal[1] ?? literal[2] ?? literal[3]]
              : deletion(command);
            const key = names
              ? "delete:" +
                JSON.stringify(names.map((n) => resolve(cwd, n)).sort())
              : command;
            await review
              .ask(
                command,
                reason,
                signal,
                paths,
                key,
                names?.map((n) => relative(cwd, resolve(cwd, n))).join("、"),
                names?.map((n) => resolve(cwd, n)),
              )
              .catch((error) => {
                attempt.reason = String(error.message).split("，")[0];
                throw error;
              });
            approved = true;
          }
        } else {
          const path =
            tool.name === "read"
              ? readPath(params.path ?? ".")
              : target(cwd, params.path ?? ".", tool.name === "write");
          if (["write", "edit"].includes(tool.name))
            review.checkMutation([path]);
          const instructions =
            relative(cwd, path).toLowerCase() === "agents.md";
          if (
            ["write", "edit"].includes(tool.name) &&
            (instructions ||
              /(^|[\\/])(\.git|\.github|\.vscode|\.env|package\.json|\.bashrc|\.zshrc)([\\/]|$)/i.test(
                path,
              ))
          ) {
            await review.ask(
              tool.name + " " + path + " " + JSON.stringify(input),
              instructions
                ? "可能改变后续发送给模型的项目约定。"
                : "可能改变项目启动配置或后续脚本行为。",
              signal,
              [path],
              undefined,
              relative(cwd, path),
              [path],
            );
            approved = true;
            target(cwd, path, tool.name === "write");
          }
          const bin =
            tool.name === "grep" ? "rg" : tool.name === "find" ? "fd" : "";
          if (bin) {
            try {
              accessSync(
                join(
                  process.env.PI_CODING_AGENT_DIR!,
                  "bin",
                  bin + (process.platform === "win32" ? ".exe" : ""),
                ),
                constants.X_OK,
              );
            } catch {
              throw Error(bin + " 缺失或不可执行，请修复安装。");
            }
          }
          input = { ...params, path };
        }
        signal?.throwIfAborted();
        if (
          git &&
          ["bash", "powershell", "edit", "write"].includes(tool.name)
        ) {
          const file = tool.name === "write" || tool.name === "edit";
          const watched = file
            ? [(input as { path: string }).path]
            : risk(params.command!)
              ? commandTargets(cwd, params.command!)
              : [];
          const versions = watched.map(stamp);
          await git.before(
            file ? relative(cwd, (input as { path: string }).path) : undefined,
          );
          signal?.throwIfAborted();
          if (watched.some((p, i) => stamp(p) !== versions[i]))
            throw Error("目标已变化，未执行，请重新核对。");
          if (file)
            target(
              cwd,
              (input as { path: string }).path,
              tool.name === "write",
            );
        }
        check();
        if (attempt) attempt.started = true;
        const result = await tool.execute(id, input, signal, update, ctx);
        if (approved)
          result.details = { ...(result.details as object), approved: true };
        const meta = result.structuredContent as
          { exit_code?: number; truncated?: boolean } | undefined;
        if (meta && typeof meta.exit_code === "number")
          result.details = {
            ...(result.details as object),
            exit: meta.exit_code,
            truncated: meta.truncated,
          };
        return result;
      },
    }),
  );
  return [...native, ...officeTools(check, review, vision)] as ToolDefinition[];
}
