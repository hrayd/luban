import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// Only for single-session fixtures. Never log model text, arguments or paths.
export function goalTrace(root) {
  const dir = join(root, "sessions");
  const rows = readFileSync(join(dir, readdirSync(dir)[0]), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const steps = [];
  for (const { message: m, customType } of rows) {
    if (customType === "luban.goal-check") steps.push("reminder");
    if (m?.role !== "toolResult") continue;
    if (m.isError) steps.push(m.toolName + ":error");
    else if (m.toolName === "finish_goal")
      steps.push("finish_goal:" + (m.details.reason ?? m.details.status));
    else steps.push(m.toolName);
  }
  return steps;
}
