import { test, expect } from "vitest";
import { sheet } from "../apps/host/office/sheet.js";
import { archive } from "../apps/host/office/archive.js";
import { zipSync, strToU8 } from "fflate";
test("Chinese CSV range, join, filter, distinct, aggregate and sort", async () => {
  const files = {
    "表.csv": strToU8(
      "编号,组,金额\n001,乙,5\n001,乙,5\n002,甲,6\n003,乙,7\n004,甲,1",
    ),
    "组.csv": strToU8("组,姓名\n乙,小林\n甲,小何"),
  };
  const args = {
    path: "表.csv",
    range: "A1:C5",
    join: { path: "组.csv", key: "组" },
    filter: { column: "金额", op: "gt", value: 2 },
    uniqueBy: ["编号"],
    groupBy: ["姓名"],
    sum: ["金额"],
    sort: "金额",
    descending: true,
  };
  expect((await sheet({ args, files })).text).toContain(
    '[["姓名","行数","金额"],["小林",2,12],["小何",1,6]]',
  );
  await expect(
    sheet({ args: { ...args, sum: ["组"] }, files }),
  ).rejects.toThrow("非数值");
});
test("xlsx types, formulas, cache and protection", async () => {
  const output = "结果.xlsx",
    rows = [
      ["编号", "日期", "金额"],
      ["001", { date: "2026-04-01" }, 120],
      [null, null, { formula: "SUM(C2:C2)" }],
    ];
  const result = await sheet({ args: { output, rows }, files: {} });
  const { text } = await sheet({
    args: { path: output },
    files: { [output]: result.bytes! },
  });
  expect(text).toContain("缓存值 缺失");
  expect(text).toContain('["001","2026-04-01T00:00:00.000Z",120]');
  await expect(
    sheet({
      args: { output, rows: [[{ formula: 'WEBSERVICE("x")' }]] },
      files: {},
    }),
  ).rejects.toThrow("仅支持");
  expect(() =>
    archive(zipSync({ "xl/vbaProject.bin": new Uint8Array() })),
  ).toThrow("宏");
});
import { word } from "../apps/host/office/word.js";
test("DOCX structure, unique edit across runs, untouched header and page field", async () => {
  const path = "模板.docx",
    generated = await word({
      args: {
        output: path,
        header: "办公室",
        footer: "资料",
        markdown: "# 中文标题\n- 注意\n待**填写**\n|甲|乙|\n|---|---|\n|A|B|",
      },
      files: {},
    });
  const files = { [path]: generated.bytes! };
  const { text } = await word({ args: { path }, files });
  for (const part of [
    "标题",
    "列表",
    "待填写",
    "表格",
    "页眉：办公室",
    "含页码域",
  ])
    expect(text).toContain(part);
  const changed = await word({
    args: { path, output: "另存.docx", find: "待填写", replace: "通过 & 复核" },
    files,
  });
  const after = archive(changed.bytes!),
    before = archive(generated.bytes!);
  for (const k in before)
    if (k !== "word/document.xml") expect(after[k]).toEqual(before[k]);
  expect(Buffer.from(after["word/footer1.xml"]).toString()).toContain("PAGE");
  expect(
    (await word({ args: { path }, files: { [path]: changed.bytes! } })).text,
  ).toContain("通过 & 复核");
  await expect(
    word({
      args: { path, output: "另存.docx", find: "不存在", replace: "无" },
      files,
    }),
  ).rejects.toThrow("唯一");
});
import { pdf } from "../apps/host/office/pdf.js";
import { PDFDocument } from "pdf-lib";
import { PNG } from "pngjs";
test("PDF page selection, image-only page, render, split, merge, invalid pages and damaged input", async () => {
  const doc = await PDFDocument.create();
  doc.addPage().drawText("First");
  doc.addPage().drawText("Second");
  const png = new PNG({ width: 2, height: 2 });
  png.data.fill(120);
  doc.addPage().drawImage(await doc.embedPng(PNG.sync.write(png)));
  const path = "demo.pdf",
    files = { [path]: await doc.save() };
  const render = await pdf({ files, args: { path, pages: [3], render: true } });
  expect(render.text).toContain("第 3 页：未提取");
  expect(PNG.sync.read(Buffer.from(render.image!)).width).toBeGreaterThan(500);
  const split = await pdf({
    files,
    args: { output: "a.pdf", sources: [{ path, pages: [2] }] },
  });
  const merged = await pdf({
    files: { ...files, "a.pdf": split.bytes! },
    args: {
      output: "b.pdf",
      sources: [{ path: "a.pdf" }, { path, pages: [1] }],
    },
  });
  const result = await pdf({
    args: { path },
    files: { [path]: merged.bytes! },
  });
  expect(result.text).toMatch(/第 1 页：Second\s+第 2 页：First/);
  await expect(pdf({ files, args: { path, pages: [4] } })).rejects.toThrow(
    "有效页码",
  );
  await expect(
    pdf({ files: { [path]: new Uint8Array(20) }, args: { path } }),
  ).rejects.toThrow("损坏");
});
test("policy threshold excludes equality and lower amounts", async () => {
  const path = "金额.csv";
  const result = await sheet({
    files: { [path]: strToU8("组别,金额\n甲,180\n乙,200\n丙,270") },
    args: { path, filter: { column: "金额", op: "gt", value: 200 } },
  });
  expect(result.text).toContain("命中 1 行，未命中 2 行");
  expect(result.text).toContain('[["组别","金额"],["丙","270"]]');
});
test("Excel cached numeric result, padded numeric ID and empty amount", async () => {
  const Excel = (await import("exceljs")).default;
  const book = new Excel.Workbook(),
    ws = book.addWorksheet("中文");
  ws.addRow(["工号", "金额"]);
  ws.addRow([7, { formula: "SUM(C2:D2)", result: 42 }, 18, 24]);
  ws.getCell("A2").numFmt = "0000";
  ws.addRow([8, null]);
  const path = "缓存.xlsx",
    files = { [path]: new Uint8Array(await book.xlsx.writeBuffer()) };
  const { text } = await sheet({ args: { path, range: "A1:B3" }, files });
  expect(text).toContain("缓存值 42，未重算");
  expect(text).toContain('["0007",42]');
  await expect(
    sheet({ args: { path, range: "A1:B3", sum: ["金额"] }, files }),
  ).rejects.toThrow("为空");
});
