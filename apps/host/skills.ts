import { loadSkills } from "@earendil-works/pi-coding-agent";
import { join, basename } from "node:path";
import { readdirSync, lstatSync, mkdirSync } from "node:fs";
import { target } from "./tools.js";
export function userSkills(data: string) {
  const dir = join(data, "skills");
  mkdirSync(dir, { recursive: true });
  if (!lstatSync(dir).isDirectory()) throw Error();
  return dir;
}
export const bundled = join(
  import.meta.dirname,
  "../../skills",
  "weekly-report",
  "SKILL.md",
);
const builtins = [
  bundled,
  ...["xlsx", "docx", "pdf"].map((name) =>
    join(import.meta.dirname, "../../skills", name, "SKILL.md"),
  ),
];
export function skillLabel(file: string | undefined, data: string) {
  if (file === bundled) return "内置技能 weekly-report · 整理周报";
  if (!file || basename(file) !== "SKILL.md") return;
  const name = basename(join(file, ".."));
  if (builtins.includes(file)) return "内置技能 " + name;
  if (file === join(data, "skills", name, "SKILL.md"))
    return "用户技能 " + name;
}
export function discover(data: string) {
  const warnings: string[] = [];
  const paths = builtins.filter((file) => {
    try {
      if (lstatSync(file).isFile()) return true;
    } catch {}
    warnings.push(skillLabel(file, data) + " 缺失，请修复安装。");
    return false;
  });
  try {
    const dir = userSkills(data);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      try {
        if (!entry.isDirectory()) throw Error();
        const file = target(dir, join(entry.name, "SKILL.md"));
        if (!lstatSync(file).isFile()) throw Error();
        paths.push(file);
      } catch {
        warnings.push(
          "用户技能 " + entry.name + " 无法读取，请检查 SKILL.md 和链接。",
        );
      }
    }
  } catch {
    warnings.push("用户技能目录不可用。");
  }
  const result = loadSkills({
    cwd: data,
    agentDir: data,
    includeDefaults: false,
    skillPaths: paths,
  });
  for (const d of result.diagnostics)
    warnings.push(
      (d.path && builtins.includes(d.path) ? "随包" : "用户") +
        "技能 " +
        (d.path ? basename(join(d.path, "..")) : "") +
        (d.collision
          ? " 重名，沿用先加载的版本。"
          : " 说明异常，请检查名称和描述。"),
    );
  return { ...result, warnings };
}
