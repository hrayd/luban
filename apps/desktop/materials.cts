import type {
  MaterialRequest,
  MaterialResult,
} from "../../packages/protocol/index.js";
import { app, dialog, nativeImage, shell } from "electron";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { lstat, readFile, writeFile, mkdtemp } from "node:fs/promises";
import { rmSync } from "node:fs";
import { join, basename, extname } from "node:path";

const extensions =
  "png jpg jpeg xlsx docx pdf txt md markdown csv ts tsx js jsx json py css html log yaml yml xml sql java go rs c h cpp sh".split(
    " ",
  );
const selections = new Map<string, string>();
const originals = new Map<string, { path: string; dev: number; ino: number }>();
const temporary = new Set<string>();
app.on("will-quit", () => {
  for (const dir of temporary) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
});

async function copy(name: string, bytes: Buffer) {
  const dir = await mkdtemp(join(app.getPath("temp"), "luban-preview-"));
  temporary.add(dir);
  const path = join(dir, name);
  await writeFile(path, bytes, { mode: 0o600, flag: "wx" });
  return path;
}

// The renderer can return a selection token, never a path for shell.openPath.
export async function material(
  input: MaterialRequest,
): Promise<MaterialResult> {
  if (input.action === "preview") {
    const { data, mimeType } = input.picture;
    const png = mimeType === "image/png";
    if (
      typeof data !== "string" ||
      !(png
        ? data.startsWith("iVBORw0KGgo")
        : mimeType === "image/jpeg" && data.startsWith("/9j/"))
    )
      return { error: "无法读取图片。" };
    const path = await copy(
      png ? "截图.png" : "截图.jpg",
      Buffer.from(data, "base64"),
    );
    return open(path);
  }
  if (input.action === "open") {
    const original = originals.get(input.token);
    if (!original) return { error: "原件不可用，请重新添加。" };
    const { path, dev, ino } = original;
    const stat = await lstat(path);
    if (!stat.isFile() || stat.dev !== dev || stat.ino !== ino)
      return { error: "原件已更换，请重新添加。" };
    // Script associations can execute files on some systems.
    if (/\.(png|jpe?g|xlsx|docx|pdf|txt|md|markdown|csv|log|json)$/i.test(path))
      return open(path);
    if (process.platform === "darwin") {
      await promisify(execFile)("/usr/bin/open", ["-t", path]);
      return {};
    }
    return open(await copy(basename(path) + ".txt", await readFile(path)));
  }
  if (input.action === "choose") {
    const result = await dialog.showOpenDialog({
      title: "添加材料",
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "图片与文件", extensions }],
    });
    // Consume one selection at a time so a batch never crosses IPC as one large buffer.
    return {
      selections: result.filePaths.filter(Boolean).map((path) => {
        const id = randomUUID();
        selections.set(id, path);
        return id;
      }),
    };
  }
  let path: string;
  if (input.action === "paste") {
    const { name, data } = input;
    if (
      typeof name !== "string" ||
      /[\\/:*?"<>|\x00-\x1f]/.test(name) ||
      typeof data !== "string" ||
      !extensions.includes(extname(name).slice(1).toLowerCase())
    )
      return { error: "无法添加此文件。" };
    path = await copy(name, Buffer.from(data, "base64"));
  } else {
    const selected = selections.get(input.selection);
    selections.delete(input.selection);
    if (!selected) return { error: "请重新选择文件。" };
    path = selected;
  }
  const name = basename(path);
  const ext = extname(name).slice(1).toLowerCase();
  const image = /^(png|jpe?g)$/.test(ext);
  const office = /^(xlsx|docx|pdf)$/.test(ext);
  const stat = await lstat(path);
  if (!stat.isFile() || !extensions.includes(ext))
    return { error: "请选择支持的图片或文件。" };
  const limit = image ? 10 : office ? 12 : 1;
  if (stat.size > limit * 1024 * 1024)
    return { error: `请使用 ${limit} MB 以内的文件。` };
  const bytes = await readFile(path);
  const token = randomUUID();
  originals.set(token, { path, dev: stat.dev, ino: stat.ino });
  if (image) {
    if (
      !(ext === "png"
        ? bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
        : bytes.subarray(0, 3).toString("hex") === "ffd8ff") ||
      nativeImage.createFromBuffer(bytes).isEmpty()
    )
      return { error: "无法读取图片。" };
    return {
      token,
      name,
      picture: {
        mimeType: ext === "png" ? "image/png" : "image/jpeg",
        data: bytes.toString("base64"),
      },
    };
  }
  if (office) {
    const thumbnail =
      process.platform === "linux"
        ? undefined
        : await nativeImage
            .createThumbnailFromPath(path, { width: 240, height: 240 })
            .then((img) => (img.isEmpty() ? undefined : img.toDataURL()))
            .catch(() => undefined);
    return { token, name, thumbnail, binary: bytes.toString("base64") };
  }
  try {
    const text = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes);
    return { token, name, text };
  } catch {
    return { error: "请添加 UTF-8 文本文件，或粘贴文字。" };
  }
}

async function open(path: string) {
  return {
    error: (await shell.openPath(path)) ? "无法打开文件，请检查默认应用。" : "",
  };
}
