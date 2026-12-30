import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
} from "node:fs";
import { join } from "node:path";
import { target } from "./tools.js";

export type ProjectContext = {
  note?: string;
  files: { path: string; content: string }[];
};

// Keep the original note in session receipts, including those from older builds.
export function projectWarning(note?: string) {
  return note?.startsWith("项目约定未加载") ? note : undefined;
}

// Pi's default discovery also visits ancestors and the global agent directory.
export function projectContext(cwd: string): ProjectContext {
  const path = "AGENTS.md";
  const skip = (reason: string): ProjectContext => ({
    files: [],
    note: "项目约定未加载 · " + reason,
  });
  try {
    const before = lstatSync(join(cwd, path), { throwIfNoEntry: false });
    if (!before) return { files: [] };
    if (!before.isFile() || before.nlink !== 1) return skip("仅支持普通文件");
    const fd = openSync(
      target(cwd, path),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const file = fstatSync(fd);
      if (
        !file.isFile() ||
        file.nlink !== 1 ||
        file.dev !== before.dev ||
        file.ino !== before.ino
      )
        return skip("文件已变化");
      const limit = 32 * 1024;
      if (file.size > limit) return skip("超过 32 KiB");
      const bytes = Buffer.alloc(limit + 1);
      let length = 0;
      while (length < bytes.length) {
        const n = readSync(fd, bytes, length, bytes.length - length, null);
        if (!n) break;
        length += n;
      }
      if (length !== file.size || fstatSync(fd).mtimeMs !== file.mtimeMs)
        return skip("文件已变化");
      const content = new TextDecoder("utf-8", { fatal: true }).decode(
        bytes.subarray(0, length),
      );
      if (content.includes("\0")) return skip("需要 UTF-8 文本");
      return { note: "项目约定 · AGENTS.md", files: [{ path, content }] };
    } finally {
      closeSync(fd);
    }
  } catch {
    return skip("请检查文件权限和 UTF-8 编码");
  }
}
