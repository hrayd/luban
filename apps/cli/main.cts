import { Command } from "commander";
import { request } from "node:http";
import { spawn } from "node:child_process";
import { readFileSync, lstatSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import type { View } from "../../packages/protocol/index.js";
const windows = process.platform === "win32";
const data =
  process.env.LUBAN_DATA ||
  join(
    windows
      ? process.env.APPDATA!
      : join(homedir(), "Library/Application Support"),
    "Luban",
  );
const file = join(data, "cli", "instance.json");
class Failure extends Error {}
function exchange(body: object) {
  const stat = lstatSync(file);
  if (
    !stat.isFile() ||
    (process.getuid && (stat.uid !== process.getuid() || stat.mode & 0o077))
  )
    throw new Failure("本机授权文件权限异常。");
  const { socketPath, token } = JSON.parse(readFileSync(file, "utf8"));
  if (!windows && socketPath !== join(realpathSync(data), "cli", "host.sock"))
    throw new Failure("本机通道异常。");
  return new Promise<View>((resolve, reject) => {
    const req = request(
      {
        socketPath,
        method: "POST",
        agent: false,
        headers: { authorization: "Bearer " + token },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => {
          try {
            const result = JSON.parse(text);
            if (res.statusCode === 200) resolve(result);
            else reject(new Failure(result.error || "本机未授权"));
          } catch {
            reject(new Failure("响应异常，请核对会话。"));
          }
        });
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.setTimeout(15000, () =>
      req.destroy(new Failure("响应超时，请核对会话。")),
    );
    req.end(JSON.stringify(body));
  });
}
async function call(body: object) {
  let launched = false;
  for (let i = 0; i < 120; i++) {
    try {
      return await exchange(body);
    } catch (e) {
      if (
        !["ENOENT", "ECONNREFUSED"].includes(
          (e as NodeJS.ErrnoException).code ?? "",
        )
      )
        throw e;
      if (!launched) {
        const env = { ...process.env };
        delete env.ELECTRON_RUN_AS_NODE;
        const child = spawn(
          process.execPath,
          ["--luban-background", "--user-data-dir=" + data],
          { detached: true, stdio: "ignore", env, cwd: homedir() },
        );
        child.unref();
        launched = true;
      }
      await sleep(250);
    }
  }
  throw new Failure("启动超时，请从桌面检查 Luban。");
}
const safe = (text: string) =>
  text.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, "");
async function show(id: string, follow: boolean) {
  let last = "";
  do {
    const v = await call({ op: "show", id });
    const lines = [
      v.title,
      v.cwd,
      ...v.messages.map((m) =>
        [
          m.role,
          m.input,
          m.text,
          ...(m.attachments ?? []).flatMap((a) =>
            a.kind === "file" ? ["材料：" + a.name] : [],
          ),
          m.exit === undefined ? "" : "退出码 " + m.exit,
          m.review &&
            [
              m.review.note,
              m.review.summary,
              ...m.review.warnings,
              ...m.review.files.map((f) =>
                [f.path, ...f.actions, f.status].filter(Boolean).join(" · "),
              ),
              ...m.review.commands.map((c) => c.command + " · " + c.result),
            ]
              .filter(Boolean)
              .join("\n"),
        ]
          .filter(Boolean)
          .join(" "),
      ),
      v.projectNote,
      v.activity,
      v.error || (v.running ? "运行中" : v.status) || "已结束",
    ]
      .filter(Boolean)
      .join("\n");
    if (lines !== last)
      console.log(
        safe(lines.startsWith(last) ? lines.slice(last.length) : lines),
      );
    last = lines;
    if (!v.running || !follow) return;
    await sleep(700);
  } while (true);
}
const cli = new Command()
  .name("luban")
  .description("使用本机 Luban 默认模型。");
cli
  .command("submit <text>")
  .option("-C, --cwd <path>", "工作目录", process.cwd())
  .option("-f, --follow", "跟随会话")
  .action(async (text, opts) => {
    const { id } = await call({ op: "submit", text, cwd: resolve(opts.cwd) });
    console.log(id);
    if (opts.follow) await show(id, true);
  });
cli
  .command("show <id>")
  .option("-f, --follow", "跟随会话")
  .action(async (id, opts) => show(id, opts.follow));
cli.command("stop <id>").action(async (id) => {
  const { runId } = await call({ op: "show", id });
  if (!runId) throw new Failure("没有运行中的任务。");
  await call({ op: "stop", id, runId });
  console.log("已停止，已写文件保留。");
});
cli.parseAsync(process.argv, { from: "node" }).catch((e) => {
  console.error(
    e instanceof Failure
      ? e.message
      : "本机连接中断，请在桌面核对结果。不会自动重发。",
  );
  process.exitCode = 1;
});
