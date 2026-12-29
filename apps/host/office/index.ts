import { Worker } from "node:worker_threads";
import {
  lstatSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
  linkSync,
} from "node:fs";
import { relative, dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { read, write, type Job, type Result } from "./schema.js";
import { target, type Review } from "../tools.js";
const limit = 12 * 1024 * 1024;
function processJob(job: Job, signal?: AbortSignal) {
  return new Promise<Result>((resolve, reject) => {
    const worker = new Worker(new URL("./worker.js", import.meta.url), {
      workerData: job,
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    });
    const stop = () => {
      reject(Error("办公任务已停止或超时，请缩小范围"));
      void worker.terminate();
    };
    const timer = setTimeout(stop, 30000);
    signal?.addEventListener("abort", stop, { once: true });
    worker.once("error", () =>
      reject(Error("办公组件不可用或文件过大，请检查安装和文件。")),
    );
    worker.once("message", (r: Result & { error?: string }) => {
      if (r.error) reject(Error(r.error));
      else resolve(r);
      void worker.terminate();
    });
    worker.once("exit", () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      reject(Error("办公处理意外中断"));
    });
  });
}
export function officeTools(
  check: () => string,
  review: Review,
  vision: boolean,
) {
  async function run(args: Job["args"], signal?: AbortSignal) {
    signal?.throwIfAborted();
    const root = check(),
      files: Job["files"] = Object.create(null);
    let total = 0;
    for (const name of [
      args.path,
      args.join?.path,
      ...(args.sources ?? []).map((s) => s.path),
    ]) {
      if (!name || files[name]) continue;
      if (!/\.(xlsx|csv|docx|pdf)$/i.test(name))
        throw Error("仅支持 XLSX、UTF-8 CSV、DOCX、PDF");
      const file = target(root, name),
        stat = lstatSync(file);
      if (
        !stat.isFile() ||
        stat.size > limit ||
        (total += stat.size) > limit * 2
      )
        throw Error("输入限单文件 12 MB、合计 24 MB");
      files[name] = readFileSync(file);
    }
    const { output } = args;
    if (output && /\.(md|txt|markdown)$/i.test(output))
      throw Error(
        "文本和 Markdown 请使用原生 write 写入指定文件，再用 read 核对，不要改动文件格式。",
      );
    function destination() {
      const file = target(check(), output!, true);
      if (
        !/\.(xlsx|docx|pdf)$/i.test(file) ||
        /(^|[\\/])\./.test(relative(root, file))
      )
        throw Error("请另存到普通目录，使用 XLSX、DOCX 或 PDF");
      review.checkMutation([file]);
      if (lstatSync(file, { throwIfNoEntry: false }))
        throw Error("同名文件已存在，请换名另存");
      return file;
    }
    if (output) destination();
    if (args.render && !vision)
      throw Error("当前模型不支持图片，请切换视觉模型");
    const result = await processJob({ args, files }, signal);
    signal?.throwIfAborted();
    check();
    if (output) {
      if (!result.bytes?.length || result.bytes.length > limit)
        throw Error("成果为空或超过 12 MB，请拆分");
      const file = destination(),
        temp = join(dirname(file), ".luban-" + randomUUID());
      try {
        writeFileSync(temp, result.bytes, { flag: "wx", mode: 0o600 });
        linkSync(temp, file);
      } finally {
        try {
          unlinkSync(temp);
        } catch {}
      }
      if (lstatSync(target(root, file)).size !== result.bytes.length)
        throw Error("成果大小不符，请检查磁盘");
    }
    const text =
      result.text.length > 32000
        ? result.text.slice(0, 32000) + "\n[已截断，请缩小范围后再核对]"
        : result.text;
    return {
      content: [
        { type: "text" as const, text },
        ...(result.image
          ? [
              {
                type: "image" as const,
                data: Buffer.from(result.image).toString("base64"),
                mimeType: "image/png",
              },
            ]
          : []),
      ],
      details: {
        output: output && relative(root, target(root, output)),
        truncated: result.text.length > 32000,
      },
    };
  }
  const reader: ToolDefinition<typeof read> = {
    name: "office_read",
    label: "读取办公文件",
    description:
      "按 xlsx、docx、pdf 技能读取，表格可整理，PDF pages 从1开始，render 单页图片。",
    parameters: read,
    execute: (_, args, signal) => run({ ...args, output: undefined }, signal),
  };
  const writer: ToolDefinition<typeof write> = {
    name: "office_write",
    label: "另存办公文件",
    description:
      "按对应技能另存新文件。xlsx 用 rows（含表头）或 path 查询，docx 用 markdown 或 path+find+replace，pdf 用 sources。",
    parameters: write,
    execute: (_, args, signal) => run(args, signal),
  };
  return [reader, writer];
}
