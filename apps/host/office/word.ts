import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  Header,
  Footer,
  PageNumber,
  HeadingLevel,
  AlignmentType,
  WidthType,
} from "docx";
import { DOMParser, XMLSerializer, type Element } from "@xmldom/xmldom";
import { zipSync, strFromU8, strToU8 } from "fflate";
import { archive } from "./archive.js";
import type { Job, Result } from "./schema.js";
const ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
function children(e: Element, name: string) {
  return Array.from(e.getElementsByTagNameNS(ns, name));
}
function content(p: Element) {
  return children(p, "t")
    .map((t) => t.textContent)
    .join("");
}
function paragraph(p: Element) {
  const style = children(p, "pStyle")[0]?.getAttributeNS(ns, "val") ?? "";
  return (
    (/heading|title|标题/i.test(style)
      ? "标题 " + style + "："
      : /list|列表/i.test(style) || children(p, "numPr").length
        ? "列表："
        : "段落：") + content(p)
  );
}
function replaceOne(body: Element, find: string, replacement: string) {
  const matches = children(body, "p").filter((p) => content(p).includes(find));
  if (
    matches.length !== 1 ||
    content(matches[0]).indexOf(find) !== content(matches[0]).lastIndexOf(find)
  )
    throw Error("必须在正文单段中唯一匹配，请提供更完整的原文");
  const p = matches[0];
  if (
    ["fldChar", "del", "ins", "drawing", "br", "tab"].some(
      (n) => children(p, n).length,
    ) ||
    /[\r\n]/.test(replacement)
  )
    throw Error("暂不支持修改含域、修订、图片、换行或制表符的段落");
  const start = content(p).indexOf(find),
    end = start + find.length;
  let offset = 0;
  for (const node of children(p, "t")) {
    const text = node.textContent ?? "",
      next = offset + text.length;
    if (next > start && offset < end) {
      node.textContent =
        text.slice(0, Math.max(0, start - offset)) +
        (offset <= start ? replacement : "") +
        text.slice(Math.max(0, end - offset));
      node.setAttributeNS(
        "http://www.w3.org/XML/1998/namespace",
        "xml:space",
        "preserve",
      );
    }
    offset = next;
  }
}
function blocks(markdown: string) {
  const lines = markdown.split(/\r?\n/),
    out: (Paragraph | Table)[] = [];
  const runs = (text: string) =>
    text
      .split("**")
      .map((s, i) => new TextRun({ text: s, bold: i % 2 === 1 || undefined }));
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith("|") && line.endsWith("|")) {
      const rows: TableRow[] = [];
      while (i < lines.length && /^\|.*\|$/.test(lines[i].trim())) {
        const cells = lines[i++]
          .trim()
          .slice(1, -1)
          .split("|")
          .map((s) => s.trim());
        if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
        rows.push(
          new TableRow({
            tableHeader: !rows.length,
            children: cells.map(
              (text) =>
                new TableCell({
                  shading: !rows.length ? { fill: "DBEAF1" } : undefined,
                  children: [new Paragraph({ children: runs(text) })],
                }),
            ),
          }),
        );
      }
      i--;
      if (rows.length)
        out.push(
          new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows }),
        );
      continue;
    }
    const heading = /^(#{1,3})\s+/.exec(line),
      bullet = /^[-*]\s+/.test(line);
    out.push(
      new Paragraph({
        heading: heading
          ? [
              HeadingLevel.HEADING_1,
              HeadingLevel.HEADING_2,
              HeadingLevel.HEADING_3,
            ][heading[1].length - 1]
          : undefined,
        bullet: bullet ? { level: 0 } : undefined,
        spacing: { after: 160, line: 360 },
        children: runs(line.replace(/^(#{1,3}|[-*])\s+/, "")),
      }),
    );
  }
  if (!out.length) throw Error("正文为空");
  return out;
}
export async function word({ args: a, files }: Job): Promise<Result> {
  if (a.path) {
    if (!/\.docx$/i.test(a.path) || a.markdown)
      throw Error("DOCX 局部修改与新建请分开操作");
    const parts = archive(files[a.path]),
      key = "word/document.xml";
    const xml = new DOMParser({
      onError: () => {
        throw Error("XML 损坏");
      },
    }).parseFromString(strFromU8(parts[key]), "application/xml");
    const body = xml.getElementsByTagNameNS(ns, "body")[0];
    if (!body) throw Error("无法识别 DOCX 正文");
    if (!a.output) {
      const text = Array.from(body.childNodes)
        .map((n) => {
          if (n.nodeType !== 1) return "";
          const e = n as Element;
          if (e.localName === "p") return paragraph(e);
          if (e.localName === "tbl")
            return (
              "表格：" +
              JSON.stringify(
                children(e, "tr").map((row) =>
                  children(row, "tc").map(content),
                ),
              )
            );
          return e.localName === "sectPr" ? "" : "[复杂内容省略]";
        })
        .join("\n");
      const margins = Object.entries(parts)
        .filter(([name]) => /^word\/(header|footer)\d*\.xml$/.test(name))
        .map(([name, part]) => {
          const xml = strFromU8(part);
          const root = new DOMParser().parseFromString(
            xml,
            "application/xml",
          ).documentElement!;
          return (
            (name.includes("header") ? "页眉" : "页脚") +
            "：" +
            content(root) +
            (/\bPAGE\b/.test(xml) ? "（含页码域）" : "")
          );
        });
      return {
        text: [...margins, "正文结构（复杂版式及浮动对象请另核对）", text].join(
          "\n",
        ),
      };
    }
    if (!a.find || a.replace === undefined)
      throw Error("另存局部修改需要 find 和 replace");
    replaceOne(body, a.find, a.replace);
    parts[key] = strToU8(new XMLSerializer().serializeToString(xml));
    return {
      text:
        a.output + "：仅替换正文一处，沿用起始文字样式。复杂版式请打开核对。",
      bytes: zipSync(parts),
    };
  }
  if (!a.markdown || !a.output) throw Error("请提供 Markdown 正文与新文件名");
  const doc = new Document({
    styles: {
      default: {
        document: {
          run: { font: { ascii: "Calibri", eastAsia: "宋体" }, size: 22 },
        },
      },
    },
    sections: [
      {
        headers: a.header
          ? { default: new Header({ children: [new Paragraph(a.header)] }) }
          : undefined,
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    children: [
                      (a.footer ?? "")
                        .replace(/第?\s*\{+PAGE\}+\s*页?/gi, "")
                        .trim(),
                      "  第 ",
                      PageNumber.CURRENT,
                      " 页",
                    ],
                  }),
                ],
              }),
            ],
          }),
        },
        children: blocks(a.markdown),
      },
    ],
  });
  return {
    text: a.output + " 已生成，含页码。请核对分页和字体替换。",
    bytes: await Packer.toBuffer(doc),
  };
}
