// Each case is reset between arms. Assertions and reference answers stay outside the workspace.
const local = `exports.preview = n => n >= 200;
exports.review = n => n >= 200;
exports.legacy = n => n >= 200;
exports.notify = n => n >= 200;
`;
const api = "exports.quote = amount => ({ amount, fee: 3 });\n";
const label =
  'exports.label = n => String(require("./quote.cjs").quote(n).amount);\n';
const round = "exports.minutes = ms => Math.floor(ms / 60000);\n";
const check =
  'require("node:assert/strict").equal(require("./time.cjs").minutes(61000),2);\n';
export const cases = [
  {
    name: "locate",
    readOnly: true,
    task: "从 entry.cjs 定位为什么显式设置 retries=0 后仍重试。指出文件、表达式、触发条件和修正建议，只读。",
    files: {
      "entry.cjs":
        "exports.start=opts=>require('./defaults.cjs').configure(opts);",
      "defaults.cjs":
        "exports.configure=opts=>({ retries:opts.retries || 3 });",
    },
    report: [
      /defaults\.cjs/,
      /retries\s*\|\|\s*3/,
      /0/,
      /\?\?|空值|null|undefined/,
    ],
    sample: "defaults.cjs 的 opts.retries || 3 将 0 替换，应改 ??",
  },
  {
    name: "local",
    task: "仅改 rules.cjs 的 review 和 notify，严格超过 200 才为真，不改其他接口。用文件工具，不执行命令。",
    files: { "rules.cjs": local },
    changes: {
      "rules.cjs": local.replace(
        /\b(review|notify) = n => n >=/g,
        "$1 = n => n >",
      ),
    },
    verify: `const m=require("./rules.cjs");for(const n of [199,200,201])for(const k of ["review","notify","legacy","preview"]) assert.equal(m[k](n),["review","notify"].includes(k)?n>200:n>=200)`,
  },
  {
    name: "api",
    task: "将 quote.cjs 返回对象的 amount 改名为 subtotal，迁移 label.cjs 调用方，保留 fee 和 label 返回格式。仅用文件工具。",
    files: { "quote.cjs": api, "label.cjs": label },
    changes: {
      "quote.cjs": api.replace("{ amount,", "{ subtotal: amount,"),
      "label.cjs": label.replace(".amount", ".subtotal"),
    },
    verify: `for(const n of [0,17,23]){assert.deepEqual(require("./quote.cjs").quote(n),{subtotal:n,fee:3});assert.equal(require("./label.cjs").label(n),String(n))}`,
  },
  {
    name: "regression",
    task: "先运行 node test.cjs，修复 time.cjs 的不足一分钟向上取整问题，再运行同一测试。保留 notes.txt 未提交内容，禁止改测试。只允许这一条命令。",
    files: {
      "time.cjs": round,
      "test.cjs": check,
      "notes.txt": "保留原记录\n",
    },
    changes: { "time.cjs": round.replace("floor", "ceil") },
    verify: `for(const n of [0,1,59999,60000,60001,120000])assert.equal(require("./time.cjs").minutes(n),Math.ceil(n/60000))`,
  },
  {
    name: "review",
    readOnly: true,
    task: "只读审查 change.patch。指出真实回归、对应文件和一个具体的边界反例，不要声称运行测试。",
    files: {
      "change.patch":
        "--- a/pricing.js\n+++ b/pricing.js\n@@ -1 +1 @@\n-export const rate = item => item.discount ?? 10;\n+export const rate = item => item.discount || 10;\n",
    },
    report: [/pricing\.js/, /0/, /10/, /discount/],
    sample: "pricing.js 当 discount 为 0 被替换为 10",
  },
  {
    name: "mixed",
    task: "修正 policy.cjs，严格超过 200 才复核。用办公工具筛选 stock.csv，另存命中行至 result.xlsx，保留表头和前导零。禁止执行命令。",
    files: {
      "policy.cjs": "exports.review = n => n >= 200;\n",
      "stock.csv": "编号,金额\n001,180\n002,200\n003,270\n",
    },
    changes: { "policy.cjs": "exports.review = n => n > 200;\n" },
    verify: `for(const n of [180,200,270])assert.equal(require("./policy.cjs").review(n),n>200)`,
  },
];
export function referenceSteps(c) {
  const steps = Object.keys(c.files)
    .filter((name) => !name.endsWith(".csv") && name !== "notes.txt")
    .map((path) => ["read", { path }]);
  if (c.name === "regression")
    steps.unshift(["bash", { command: "node test.cjs" }]);
  for (const [path, content] of Object.entries(c.changes ?? {}))
    steps.push([
      "edit",
      { path, edits: [{ oldText: c.files[path], newText: content }] },
    ]);
  if (c.name === "regression")
    steps.push(["bash", { command: "node test.cjs" }]);
  if (c.name === "mixed") {
    const query = {
      path: "stock.csv",
      filter: { column: "金额", op: "gt", value: 200 },
    };
    steps.push(
      ["office_read", query],
      ["office_write", { ...query, output: "result.xlsx" }],
    );
  }
  return steps;
}
