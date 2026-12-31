import { officeTools } from "./office/index.js";
import { constants, accessSync, lstatSync, realpathSync } from "node:fs";
import { resolve, join, relative, isAbsolute, sep } from "node:path";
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
function stamp(path: string) {
  const s = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return s ? [s.dev, s.ino, s.ctimeNs, s.size].join("/") : "absent";
}
export type CommandAttempt = { id: string; started: boolean };
export function tools(
  check: () => string,
  commands: CommandAttempt[] = [],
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
        const params = input as { path?: string };
        const attempt: CommandAttempt | undefined =
          tool.name === "bash" || tool.name === "powershell"
            ? { id, started: false }
            : undefined;
        if (attempt) commands.push(attempt);
        else {
          const path =
            tool.name === "read"
              ? readPath(params.path ?? ".")
              : target(cwd, params.path ?? ".", tool.name === "write");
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
          if (attempt) {
            await git.before();
          } else {
            const { path } = input as { path: string };
            const version = stamp(path);
            await git.before(relative(cwd, path));
            if (stamp(path) !== version)
              throw Error("目标已变化，未执行，请重新核对。");
            target(cwd, path, tool.name === "write");
          }
          signal?.throwIfAborted();
        }
        check();
        if (attempt) attempt.started = true;
        const result = await tool.execute(id, input, signal, update, ctx);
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
  return [...native, ...officeTools(check, vision)] as ToolDefinition[];
}
