import { createHash } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";

// Keep a byte-for-byte sibling. Never replace a previous recovery copy.
export function backup(file: string) {
  if (!lstatSync(file).isFile()) throw Error();
  const bytes = readFileSync(file);
  const suffix = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
  const copy = file + "." + suffix + ".bak";
  try {
    writeFileSync(copy, bytes, { flag: "wx", mode: 0o600 });
  } catch (err) {
    if (
      (err as NodeJS.ErrnoException).code !== "EEXIST" ||
      !lstatSync(copy).isFile() ||
      !readFileSync(copy).equals(bytes)
    )
      throw err;
  }
}
export function protectedMessage(file: string, label: string) {
  try {
    backup(file);
    return (
      label +
      "无法读取，已保留原件和 .bak 备份。请退出后使用兼容版本或恢复有效备份。"
    );
  } catch {
    return (
      label + "无法读取，备份失败。已停止写入，请退出后检查权限与可用空间。"
    );
  }
}
