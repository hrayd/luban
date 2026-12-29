import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  lstatSync,
  chmodSync,
  mkdirSync,
  unlinkSync,
  existsSync,
} from "node:fs";
import { atomic, Notice } from "./folders.js";
import type { Work } from "./work.js";
import type { Link } from "./connection.js";

// Install only on explicit request. Never replace an existing command or change PATH.
export function installCli(entry: string) {
  const windows = process.platform === "win32";
  const dir = join(homedir(), ".local", "bin");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, windows ? "luban.cmd" : "luban");
  const script = windows
    ? '@echo off\r\n"' + entry.replaceAll("%", "%%") + '" %*\r\n'
    : "#!/bin/sh\nexec '" + entry.replaceAll("'", "'\\''") + '\' "$@"\n';
  try {
    writeFileSync(path, script, { flag: "wx", mode: 0o700 });
  } catch {
    throw new Notice(
      "无法创建命令，可能已存在。原入口未覆盖，可使用随包路径。",
    );
  }
  return path;
}
export async function serveCli(
  data: string,
  work: Work,
  link: Link,
  locked: () => boolean,
) {
  const dir = join(data, "cli");
  mkdirSync(dir, { mode: 0o700, recursive: true });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || (process.getuid && stat.uid !== process.getuid()))
    throw Error();
  const windows = process.platform === "win32";
  if (!windows) chmodSync(dir, 0o700);
  const nonce = () => randomBytes(32).toString("hex");
  const socketPath = windows
    ? "\\\\.\\pipe\\luban-" + nonce()
    : join(dir, "host.sock");
  const file = join(dir, "instance.json");
  const token = nonce();
  if (!windows && existsSync(socketPath) && lstatSync(socketPath).isSocket())
    unlinkSync(socketPath);
  const server = createServer(async (req, res) => {
    res.setHeader("Connection", "close");
    if (
      req.headers.authorization !== "Bearer " + token ||
      req.method !== "POST" ||
      req.headers.origin
    ) {
      res.writeHead(403).end();
      return;
    }
    try {
      let raw = "";
      req.setEncoding("utf8");
      for await (const part of req) {
        raw += part;
        if (raw.length > 100000) throw Error();
      }
      const { op, id, runId, cwd, text } = JSON.parse(raw);
      if (op === "submit") {
        const current = link.find();
        if (!current || locked())
          throw new Notice("请在桌面设置并核对默认模型。");
        if (
          typeof text !== "string" ||
          !text.trim() ||
          text.trim().startsWith("/skill:")
        )
          throw new Notice("请提交文字要求，技能请在图形界面选择。");
        const project = work.folders.choose(cwd);
        const session = work.start(
          text,
          current.key,
          undefined,
          link.current(),
          project.id,
          { connectionId: current.id, allowTools: current.config.tools },
        );
        res.end(JSON.stringify({ id: session }));
      } else if (op === "show") res.end(JSON.stringify(work.view(id)));
      else if (op === "stop" && runId) {
        if (work.view(id).runId !== runId) throw new Notice("原运行已结束。");
        await work.stop(id, runId);
        res.end("{}");
      } else throw Error();
    } catch (e) {
      res
        .writeHead(400)
        .end(
          JSON.stringify({
            error: e instanceof Notice ? e.message : "请核对目录或会话标识。",
          }),
        );
    }
  });
  server.requestTimeout = 10000;
  await new Promise<void>((resolve, reject) =>
    server.once("error", reject).listen(socketPath, () => resolve()),
  );
  if (!windows) chmodSync(socketPath, 0o600);
  atomic(file, { socketPath, token, pid: process.pid });
  return () => {
    server.close();
    server.closeAllConnections();
    try {
      unlinkSync(file);
    } catch {}
  };
}
