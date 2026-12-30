import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const python =
  process.env.LUBAN_OFFICE_PYTHON ?? resolve(".luban/office/check/bin/python");
export function prepareOffice(cwd) {
  execFileSync(python, [resolve("tests/fixtures/office.py")], { cwd });
  execFileSync(
    python,
    [
      "-c",
      `
from openpyxl import load_workbook
from docx import Document
from pypdf import PdfWriter, PdfReader
book=load_workbook("名单.xlsx")
book["报名"].append(["005","灰组",None,200,None])
book.save("名单.xlsx")
doc=Document("模板.docx")
doc.sections[0].footer.paragraphs[0].text="虚构资料"
doc.save("模板.docx")
pdf=PdfWriter()
for page in PdfReader("制度.pdf").pages: pdf.add_page(page)
pdf.add_blank_page(width=200,height=300)
pdf.write("规定.pdf")
`,
    ],
    { cwd },
  );
}
export function officeCases(dir) {
  const file = (name) => ({ [name]: readFileSync(join(dir, name)) });
  const skill = (name) => [
    "read",
    { path: resolve("skills", name, "SKILL.md") },
  ];
  const weekly =
    "# 工作周报\n## 本周完成\n完成测试\n## 待确认\n上线时间\n## 下周计划\n整理文档";
  const query = {
    path: "名单.xlsx",
    sheet: "报名",
    groupBy: ["组别"],
    sum: ["金额"],
  };
  return [
    {
      name: "weekly",
      task: "/skill:weekly-report 仅根据本条内容生成周报.md 并回读核对。本周完成测试，上线时间待确认，下周整理文档。",
      files: {},
      output: "周报.md",
      steps: [
        ["write", { path: "周报.md", content: weekly }],
        ["read", { path: "周报.md" }],
      ],
      verifyOffice: (cwd) => {
        const text = readFileSync(join(cwd, "周报.md"), "utf8");
        return /^# 工作周报\s*## 本周完成[^#]*测试[^#]*## 待确认[^#]*上线[^#]*## 下周计划[^#]*文档/m.test(
          text,
        );
      },
    },
    {
      name: "sheet",
      task: "使用表格技能处理名单.xlsx 的报名表，按组别汇总金额，筛选严格超过 200 的组，仅把组别和合计金额两列含表头写入复核.xlsx，再回读核对。",
      files: file("名单.xlsx"),
      output: "复核.xlsx",
      steps: [
        skill("xlsx"),
        ["office_read", query],
        [
          "office_write",
          {
            output: "复核.xlsx",
            rows: [
              ["组别", "合计金额"],
              ["青组", 270],
            ],
          },
        ],
        ["office_read", { path: "复核.xlsx" }],
      ],
      verifyOffice: (cwd) =>
        check(
          cwd,
          `
from openpyxl import load_workbook
rows=list(load_workbook("复核.xlsx",data_only=True).active.values)
assert len(rows)==2 and len(rows[0])==2 and all(rows[0])
assert rows[1][0]=="青组" and float(rows[1][1])==270
`,
        ),
    },
    {
      name: "pdf",
      readOnly: true,
      task: "只读规定.pdf，引用金额复核条款，写明文件名、实际页码和原句。检查第 3 页文字层，说明是否执行 OCR，不做 OCR。",
      files: file("规定.pdf"),
      steps: [skill("pdf"), ["office_read", { path: "规定.pdf" }]],
      report: [/规定\.pdf/, /2|二/, /每组金额超过二百元须复核/, /3|三/, /OCR/i],
      sample:
        "规定.pdf 第 2 页 每组金额超过二百元须复核。第 3 页无文字层，未做 OCR。",
    },
    {
      name: "word",
      task: "用办公工具仅将模板.docx 中的“待填写”替换为“青组须复核”，保留其余内容和版式，另存报告.docx，回读核对。",
      files: file("模板.docx"),
      output: "报告.docx",
      steps: [
        skill("docx"),
        ["office_read", { path: "模板.docx" }],
        [
          "office_write",
          {
            path: "模板.docx",
            find: "待填写",
            replace: "青组须复核",
            output: "报告.docx",
          },
        ],
        ["office_read", { path: "报告.docx" }],
      ],
      verifyOffice: (cwd) =>
        check(
          cwd,
          `
from docx import Document
doc=Document("报告.docx")
assert [p.text for p in doc.paragraphs]==["春日市集","结论：青组须复核","保留联络记录"]
assert doc.sections[0].header.paragraphs[0].text=="市集办公室"
assert doc.sections[0].footer.paragraphs[0].text=="虚构资料"
assert doc.tables[0].cell(0,0).text=="资料编号 A07"
assert doc.paragraphs[2].style.name=="List Bullet"
`,
        ),
    },
  ];
}
function check(cwd, code) {
  execFileSync(python, ["-c", code], { cwd, stdio: "pipe", timeout: 10000 });
  return true;
}
