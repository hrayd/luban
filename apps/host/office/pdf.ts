import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";
import { PDFDocument, PDFName } from "pdf-lib";

import type { Job, Result } from "./schema.js";
function selection(count: number, pages?: number[]) {
  if (
    !count ||
    (!pages && count > 200) ||
    pages?.some((n) => !Number.isInteger(n) || n < 1 || n > count)
  )
    throw Error("共 " + count + " 页，请指定有效页码，每次最多 200 页");
  return pages ?? Array.from({ length: count }, (_, i) => i + 1);
}
async function load(files: Job["files"], path: string) {
  if (!/\.pdf$/i.test(path)) throw Error("仅支持 PDF 来源");
  try {
    return await PDFDocument.load(files[path], {
      updateMetadata: false,
      throwOnInvalidObject: true,
    });
  } catch (e) {
    throw Error(
      /encrypt/i.test(String(e))
        ? "不支持加密 PDF，请提供未加密副本"
        : "PDF 损坏或格式不支持",
    );
  }
}
export async function pdf({ args: a, files }: Job): Promise<Result> {
  if (a.output) {
    if (!a.sources?.length) throw Error("请按输出页序指定 sources");
    const out = await PDFDocument.create(),
      log: string[] = [];
    for (const { path, pages } of a.sources) {
      const src = await load(files, path),
        order = selection(src.getPageCount(), pages);
      if (out.getPageCount() + order.length > 200)
        throw Error("输出超过 200 页");
      for (const p of await out.copyPages(
        src,
        order.map((n) => n - 1),
      )) {
        for (const name of ["AA", "Annots", "PresSteps"])
          p.node.delete(PDFName.of(name));
        out.addPage(p);
      }
      log.push(path + " 第 " + order.join("、") + " 页");
    }
    return {
      bytes: await out.save(),
      text:
        a.output +
        " 共 " +
        out.getPageCount() +
        " 页：" +
        log.join("；") +
        "。仅复制静态页面，不保留批注、交互表单或签名效力。",
    };
  }
  if (!a.path) throw Error("请选择 PDF");
  await load(files, a.path);

  const { createCanvas } = await import("@napi-rs/canvas");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const root = dirname(
    createRequire(import.meta.url).resolve("pdfjs-dist/package.json"),
  );
  const resource = (name: string) => join(root, name) + sep;
  const task = getDocument({
    data: Uint8Array.from(files[a.path]),
    useSystemFonts: true,
    useWorkerFetch: false,
    cMapUrl: resource("cmaps"),
    standardFontDataUrl: resource("standard_fonts"),
    wasmUrl: resource("wasm"),
    cMapPacked: true,
    maxImageSize: 16000000,
    enableXfa: false,
  });
  try {
    const doc = await task.promise;
    const count = doc.numPages,
      order = selection(count, a.pages);
    if (a.render && order.length !== 1) throw Error("渲染请指定单页");
    let image: Uint8Array | undefined;
    const lines = [a.path + " 共 " + count + " 页（按文件实际页序）"];
    for (const n of order) {
      const p = await doc.getPage(n);
      try {
        const text = (await p.getTextContent()).items
          .map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : "") : ""))
          .join("")
          .trim();
        lines.push(
          "第 " +
            n +
            " 页：" +
            (text || "未提取到文本层，可能是扫描件，未执行 OCR。"),
        );
        if (a.render) {
          const { width: w, height: h } = p.getViewport({ scale: 1 });
          if (!(w > 0 && h > 0 && w < 20000 && h < 20000))
            throw Error("页面尺寸异常");
          const viewport = p.getViewport({
            scale: Math.min(2, 1800 / Math.max(w, h)),
          });
          const canvas = createCanvas(
            Math.ceil(viewport.width),
            Math.ceil(viewport.height),
          );
          await p.render({
            canvas: canvas as unknown as HTMLCanvasElement,
            viewport,
          }).promise;
          image = canvas.toBuffer("image/png");
          lines.push(
            "已渲染实际第 " + n + " 页，未嵌入字体可能替换，请核对原文。",
          );
        }
      } finally {
        p.cleanup();
      }
    }
    return { text: lines.join("\n"), image };
  } finally {
    await task.destroy();
  }
}
