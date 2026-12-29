import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { answer } from "./response.mjs";
const [base, dir] = process.argv.slice(2);
const before = "蓝组 场地 周三\n绿组 道具 待确认\n橙组 彩排 周五";
const after = "蓝组 场地 周三\n橙组 彩排 周五\n绿组 道具 待确认";
const path = "会议纪要.md";
try {
  const { Work } = await import(
    pathToFileURL(join(base, "dist/host/work.js")).href
  );
  const work = new Work(dir, join(dir, "Luban 工作区"), () => {});
  const original = work.history()[0];
  const responses = original
    ? [
        answer(
          "",
          { path, edits: [{ oldText: before, newText: after }] },
          "edit",
        ),
        answer("已调整"),
      ]
    : [answer("", { path, content: before }), answer("已写入")];
  globalThis.fetch = async () => responses.shift();
  const id = work.start(
    original ? "待确认移到最后" : "整理会议",
    "dummy-key",
    original?.id,
  );
  const view = work.view(id);
  while (work.view(id).running) await new Promise((r) => setTimeout(r, 25));
  const result = work.view(id);
  process.parentPort.postMessage({
    id,
    cwd: view.cwd,
    last: result.messages.at(-1)?.text,
    error: result.error,
  });
} catch (e) {
  process.parentPort.postMessage({ error: String(e) });
}
