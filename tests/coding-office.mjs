// Run after pnpm build. Uses the Python readers from the existing A6 acceptance environment.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  mkdirSync,
  rmSync,
  realpathSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { Work } from "../dist/host/work.js";
import { answer } from "./fixtures/response.mjs";
const python =
  process.env.LUBAN_OFFICE_PYTHON ?? resolve(".luban/office/check/bin/python");
const root = realpathSync(mkdtempSync(join(tmpdir(), "luban-office-policy-")));
const cwd = join(root, "fiction");
const read = (name) => readFileSync(join(cwd, name));
const originalFetch = globalThis.fetch;
try {
  mkdirSync(cwd);
  execFileSync(python, [resolve("tests/fixtures/office.py")], { cwd });
  execFileSync(
    python,
    [
      "-c",
      `
from openpyxl import load_workbook
from docx import Document
from pypdf import PdfWriter
book=load_workbook("名单.xlsx")
book["报名"].append(["005","灰组",None,200,None])
book["联络"].append(["灰组","小月"])
book.save("名单.xlsx")
doc=Document("模板.docx")
doc.sections[0].footer.paragraphs[0].text="虚构资料"
doc.save("模板.docx")
pdf=PdfWriter()
pdf.add_blank_page(width=200,height=300)
pdf.write("无文字.pdf")
`,
    ],
    { cwd },
  );
  const originals = ["名单.xlsx", "模板.docx", "制度.pdf", "无文字.pdf"].map(
    (n) => [n, read(n)],
  );
  writeFileSync(join(cwd, "AGENTS.md"), "fictional-project");
  const w = new Work(join(root, "private"), join(root, "plain"), () => {});
  const p = await w.folders.openProject({ path: cwd }, async () => true);
  let id;
  const skill = (name) => [
    "read",
    { path: resolve("skills", name, "SKILL.md") },
  ];
  const query = {
    path: "名单.xlsx",
    sheet: "报名",
    join: { path: "名单.xlsx", sheet: "联络", key: "组别" },
    groupBy: ["组别", "负责人"],
    sum: ["金额"],
  };
  async function run(text, trial, steps, expected, marker) {
    const bodies = [];
    globalThis.fetch = async (_, options) => {
      const step = steps[bodies.length];
      bodies.push(JSON.parse(options.body));
      return step ? answer("", step[1], step[0]) : answer("done");
    };
    id = w.start(text, "test-only", id, undefined, p.id, { trial });
    for (let i = 0; i < 1000 && w.running; i++) await sleep(20);
    const view = w.view(id);
    assert(!view.running && !view.error, view.error);
    assert.equal(bodies.length, steps.length + 1);
    for (const body of bodies) assert.equal(body.thinking.type, expected);
    const latest = bodies[0].messages
      .filter((m) => m.role === "system")
      .at(-1).content;
    if (marker) assert.match(latest, marker);
    const tools = view.messages.filter((m) => m.tool).slice(-steps.length);
    assert.deepEqual(
      tools.map((m) => m.tool),
      steps.map((s) => s[0]),
    );
    for (const t of tools)
      assert.equal(t.role, "工具结果", t.text.slice(0, 200));
    return tools;
  }
  await run(
    "开发与表格混合",
    "D",
    [
      [
        "write",
        { path: "example.ts", content: "export const threshold = 200;" },
      ],
      skill("xlsx"),
      ["office_write", { ...query, output: "汇总.xlsx" }],
    ],
    "enabled",
    /oldText/,
  );
  const office = await run(
    "按制度核对表格并另存报告",
    undefined,
    [
      skill("xlsx"),
      [
        "office_read",
        { path: "汇总.xlsx", filter: { column: "金额", op: "gt", value: 200 } },
      ],
      skill("pdf"),
      ["office_read", { path: "制度.pdf", pages: [2] }],
      ["office_read", { path: "无文字.pdf" }],
      skill("docx"),
      [
        "office_write",
        {
          path: "模板.docx",
          output: "报告.docx",
          find: "待填写",
          replace:
            "青组 270 元须复核，依据制度.pdf 第 2 页：每组金额超过二百元须复核。",
        },
      ],
    ],
    "disabled",
    /Removed.*addendum/,
  );
  assert.match(office[1].text, /命中 1 行/);
  assert.match(office[1].text, /青组/);
  assert.doesNotMatch(office[1].text, /灰组|蓝组/);
  assert.match(office[3].text, /第 2 页.*超过二百元/);
  assert.match(office[4].text, /未执行 OCR/);
  await run(
    "/skill:weekly-report 写周报",
    "D",
    [
      [
        "write",
        { path: "周报.md", content: "# 工作周报\n## 待确认\n青组待复核" },
      ],
      ["read", { path: "周报.md" }],
    ],
    "disabled",
  );
  assert.match(read("周报.md").toString(), /待确认\n青组待复核/);
  await run(
    "回到代码",
    "D",
    [["read", { path: "example.ts" }]],
    "enabled",
    /oldText/,
  );
  for (const [name, bytes] of originals) assert(read(name).equals(bytes));
  execFileSync(
    python,
    [
      "-c",
      `
from openpyxl import load_workbook
from docx import Document
from pypdf import PdfReader
rows=list(load_workbook("汇总.xlsx").active.values)
assert set(rows[1:])=={("青组","小桥",2,270),("蓝组","小雨",2,180),("灰组","小月",1,200)}, rows
assert load_workbook("名单.xlsx").active["A2"].value=="001"
doc=Document("报告.docx")
assert doc.sections[0].header.paragraphs[0].text=="市集办公室"
assert doc.sections[0].footer.paragraphs[0].text=="虚构资料"
assert doc.tables[0].cell(0,0).text=="资料编号 A07"
assert doc.paragraphs[2].text=="保留联络记录"
quote=PdfReader("制度.pdf").pages[1].extract_text().split()[-1]
assert quote in doc.paragraphs[1].text and "青组 270 元须复核" in doc.paragraphs[1].text
`,
    ],
    { cwd },
  );
  console.log(
    "Controlled mixed run → office → weekly report → coding, XLSX, DOCX, PDF and originals verified",
  );
} finally {
  globalThis.fetch = originalFetch;
  rmSync(root, { recursive: true, force: true });
}
