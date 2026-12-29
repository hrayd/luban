import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import child from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
const [base, cwd] = process.argv.slice(2);
const commands = [];
const spawn = child.spawn;
child.spawn = (file, ...args) => {
  commands.push(file);
  return spawn(file, ...args);
};
syncBuiltinESMExports();
try {
  const { Review, tools } = await import(
    pathToFileURL(join(base, "dist/host/tools.js")).href
  );
  const { model } = await import(
    pathToFileURL(join(base, "dist/host/connection.js")).href
  );
  const native = tools(() => cwd, new Review(() => {}));
  writeFileSync(join(cwd, "会议纪要.md"), "cloud-demo");
  const result = [];
  for (const [name, args] of [
    ["grep", { pattern: "cloud-demo" }],
    ["find", { pattern: "*.md" }],
    [
      process.platform === "win32" ? "powershell" : "bash",
      { command: "echo done" },
    ],
  ]) {
    const r = await native.find((t) => t.name === name).execute("probe", args);
    result.push(r.content[0].text);
  }
  process.parentPort.postMessage({
    commands,
    result,
    node: process.versions.node,
    model: model.id,
  });
} catch (e) {
  process.parentPort.postMessage({ error: String(e) });
}
