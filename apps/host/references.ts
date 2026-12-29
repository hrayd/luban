import { opendir } from "node:fs/promises";
import { target } from "./tools.js";
import { Notice } from "./folders.js";
import type { ProjectItem } from "../../packages/protocol/index.js";

const sort = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });

// Prefixes are project-relative, with a trailing slash for non-root directories.
export async function references(
  root: string,
  prefix = "",
  keyword = "",
  cancelled = () => false,
) {
  if (
    typeof prefix !== "string" ||
    typeof keyword !== "string" ||
    (prefix &&
      (!prefix.endsWith("/") ||
        prefix
          .slice(0, -1)
          .split("/")
          .some(
            (part) =>
              !part || part === "." || part === ".." || /[\\:\0]/.test(part),
          )))
  )
    throw new Notice("请选择项目内的目录。");
  const items: ProjectItem[] = [];
  const queue = [prefix];
  const needle = keyword.normalize().toLowerCase();
  for (const dir of queue) {
    if (cancelled()) break;
    try {
      const entries = await opendir(target(root, dir || "."));
      for await (const entry of entries) {
        if (cancelled()) return [];
        if (!entry.isDirectory() && !entry.isFile()) continue;
        const directory = entry.isDirectory(),
          path = dir + entry.name;
        if (directory && needle) queue.push(path + "/");
        // The first request already lists immediate children.
        if (
          needle &&
          (dir === prefix ||
            !entry.name.normalize().toLowerCase().startsWith(needle))
        )
          continue;
        try {
          target(root, path);
        } catch {
          continue;
        }
        items.push({ path, directory });
      }
    } catch {
      if (dir === prefix) throw new Notice("目录不存在或无法读取。");
    }
  }
  return items.sort(
    (a, b) =>
      Number(b.directory) - Number(a.directory) || sort.compare(a.path, b.path),
  );
}
