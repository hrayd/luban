import { parentPort, workerData } from "node:worker_threads";
import type { Job, Result } from "./schema.js";
async function run(job: Job): Promise<Result> {
  const name = job.args.output ?? job.args.path ?? "";
  if (/\.(xlsx|csv)$/i.test(name))
    return (await import("./sheet.js")).sheet(job);
  if (/\.docx$/i.test(name)) return (await import("./word.js")).word(job);
  if (/\.pdf$/i.test(name)) return (await import("./pdf.js")).pdf(job);
  throw Error("不支持此格式");
}
run(workerData)
  .then((result) => parentPort!.postMessage(result))
  .catch((e) =>
    parentPort!.postMessage({
      error:
        e.code === "ERR_MODULE_NOT_FOUND"
          ? "办公依赖缺失，请修复安装"
          : "处理失败，请检查格式、内容或文件是否损坏。" +
            String(e.message).slice(0, 220),
    }),
  );
