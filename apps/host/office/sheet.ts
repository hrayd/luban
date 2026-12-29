import Excel from "exceljs";
import { parse } from "csv-parse/sync";
import { zipSync } from "fflate";
import { archive } from "./archive.js";
import type { Job, Result } from "./schema.js";
type Value = string | number | boolean | null | Date;
type Table = Value[][];
function column(s: string) {
  return [...s].reduce((a, c) => 26 * a + c.charCodeAt(0) - 64, 0);
}
function numeric(x: Value) {
  if (typeof x === "number") return x;
  if (
    typeof x === "string" &&
    /^-?\d+(\.\d+)?$/.test(x) &&
    Number.isFinite(Number(x))
  )
    return Number(x);
  throw Error("金额为空或非数值，请先核对异常行");
}
function index(row: Value[], name: string) {
  const i = row.indexOf(name);
  if (i < 0 || row.lastIndexOf(name) !== i)
    throw Error("列名缺失或重复：" + name);
  return i;
}
function key(row: Value[], cols: number[]) {
  return JSON.stringify(cols.map((i) => row[i]));
}
export async function sheet({ args: a, files }: Job): Promise<Result> {
  const notes: string[] = [];
  async function load(
    path: string,
    sheet?: string,
    range?: string,
  ): Promise<Table> {
    if (!/\.(csv|xlsx)$/i.test(path)) throw Error("请输入 XLSX 或 CSV");
    const bytes = files[path];
    let csv: Table | undefined, ws: Excel.Worksheet | undefined;
    if (/\.csv$/i.test(path)) {
      csv = parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes), {
        bom: true,
        max_record_size: 1000000,
      }) as Table;
    } else {
      const book = new Excel.Workbook();
      await book.xlsx.load(
        Uint8Array.from(zipSync(archive(bytes), { level: 0 })).buffer,
      );
      ws = sheet ? book.getWorksheet(sheet) : book.worksheets[0];
      if (!ws)
        throw Error("工作表不存在：" + book.worksheets.map((w) => w.name));
      notes.push(
        path +
          " 工作表：" +
          book.worksheets.map((w) => w.name) +
          "，选取 " +
          ws.name +
          "，总行数含表头 " +
          ws.rowCount,
      );
    }
    const m = range
      ?.toUpperCase()
      .match(/^([A-Z]{1,3})([1-9]\d*):([A-Z]{1,3})([1-9]\d*)$/);
    if (range && !m) throw Error("范围示例 A1:D20");
    const left = m ? column(m[1]) : 1,
      top = m ? +m[2] : 1,
      right = m ? column(m[3]) : (ws?.columnCount ?? csv?.[0]?.length ?? 0),
      bottom = m ? +m[4] : (ws?.rowCount ?? csv?.length ?? 0);
    if (
      right < left ||
      bottom < top ||
      right > 16384 ||
      bottom > 1048576 ||
      (bottom - top + 1) * (right - left + 1) > 100000
    )
      throw Error("空表或范围无效，请指定十万格以内的范围");
    const table: Table = [];
    for (let r = top; r <= bottom; r++) {
      const row: Value[] = [];
      for (let c = left; c <= right; c++) {
        const cell = ws?.findRow(r)?.findCell(c);
        if (!cell) {
          row.push(csv?.[r - 1]?.[c - 1] ?? null);
          continue;
        }
        let value = cell.value;
        if (cell.type === Excel.ValueType.Formula) {
          notes.push(
            cell.address +
              " 公式 " +
              cell.formula +
              " 缓存值 " +
              (cell.result ?? "缺失") +
              "，未重算",
          );
          value = cell.result;
        }
        if (value && typeof value === "object" && "error" in value) {
          notes.push(cell.address + " 异常 " + value.error);
          row.push(null);
        } else if (typeof value === "number" && /^0{2,}$/.test(cell.numFmt))
          row.push(cell.text.padStart(cell.numFmt.length, "0"));
        else
          row.push(
            value == null
              ? null
              : typeof value === "object" && !(value instanceof Date)
                ? cell.text
                : value,
          );
      }
      table.push(row);
    }
    return table;
  }
  let data: Table = [];
  if (a.path) {
    let [head, ...rows] = await load(a.path, a.sheet, a.range);
    const empty = (v: Value) => v === null || v === "";
    const blanks = head.map((h, i) => [
      h,
      rows.filter((r) => empty(r[i])).length,
    ]);
    notes.push(
      "原始数据行 " + rows.length + "，各列空值数 " + JSON.stringify(blanks),
    );
    if (a.join) {
      const [h, ...other] = await load(a.join.path, a.join.sheet);
      const i = index(head, a.join.key),
        j = index(h, a.join.key);
      if ((head.length + h.length - 1) * (rows.length + 1) > 100000)
        throw Error("关联结果超过十万格，请缩小范围");
      const lookup = new Map(
        other.map((r) => [r[j], r.filter((_, k) => k !== j)]),
      );
      if (lookup.size !== other.length || other.some((r) => empty(r[j])))
        throw Error("关联表键重复或为空");
      let missing = 0;
      rows = rows.map((r) => {
        const found = lookup.get(r[i]);
        if (!found) missing++;
        return [...r, ...(found ?? Array(h.length - 1).fill(null))];
      });
      head.push(...h.filter((_, k) => k !== j));
      notes.push("未匹配 " + missing);
    }
    const f = a.filter;
    if (f) {
      if (f.op !== "empty" && f.value === undefined)
        throw Error("筛选缺少比较值");
      const i = index(head, f.column);
      const before = rows.length;
      rows = rows.filter((r) =>
        f.op === "empty"
          ? empty(r[i])
          : f.op === "eq"
            ? String(r[i]) === String(f.value)
            : !empty(r[i]) &&
              (f.op === "gt"
                ? numeric(r[i]) > numeric(f.value ?? null)
                : numeric(r[i]) < numeric(f.value ?? null)),
      );
      notes.push(
        "程序筛选 " +
          f.column +
          " " +
          f.op +
          " " +
          (f.value ?? "") +
          "，命中 " +
          rows.length +
          " 行，未命中 " +
          (before - rows.length) +
          " 行",
      );
    }
    const cols = (names: string[]) => names.map((n) => index(head, n));
    if (a.uniqueBy) {
      const seen = new Set<string>(),
        indices = cols(a.uniqueBy);
      rows = rows.filter((r) => {
        const k = key(r, indices);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    }
    if (a.groupBy || a.sum) {
      const by = cols(a.groupBy ?? []),
        sum = cols(a.sum ?? []),
        groups = new Map<string, Value[]>();
      for (const r of rows) {
        const k = key(r, by),
          v = groups.get(k) ?? [...by.map((i) => r[i]), 0, ...sum.map(() => 0)];
        for (const [j, i] of sum.entries())
          v[by.length + 1 + j] = Number(v[by.length + 1 + j]) + numeric(r[i]);
        v[by.length] = Number(v[by.length]) + 1;
        groups.set(k, v);
      }
      notes.push(
        "汇总行数 " +
          rows.length +
          "，合计 " +
          JSON.stringify(
            sum.map((i) => [
              head[i],
              rows.reduce((total, row) => total + numeric(row[i]), 0),
            ]),
          ),
      );
      head = [...(a.groupBy ?? []), "行数", ...(a.sum ?? [])];
      rows = [...groups.values()];
    }
    if (a.sort) {
      const i = index(head, a.sort),
        collator = new Intl.Collator("zh", { numeric: true });
      rows.sort(
        (x, y) =>
          (a.descending ? -1 : 1) *
          (typeof x[i] === "number" && typeof y[i] === "number"
            ? Number(x[i]) - Number(y[i])
            : collator.compare(String(x[i]), String(y[i]))),
      );
    }
    data = [head, ...rows];
  }
  const rows = a.rows ?? data;
  if (
    !rows.length ||
    !rows[0].length ||
    rows.some((r) => r.length !== rows[0].length) ||
    rows.length * rows[0].length > 100000
  )
    throw Error("需要等宽行，最多十万格");
  const summary =
    "数据行 " +
    (rows.length - 1) +
    "，含表头 " +
    rows.length +
    " 行。" +
    notes.join("；");
  if (!a.output) return { text: summary + "\n" + JSON.stringify(rows) };
  if (a.rows && a.path) throw Error("rows 和来源查询二选一");
  const book = new Excel.Workbook(),
    ws = book.addWorksheet(a.path ? "整理结果" : (a.sheet ?? "明细"), {
      views: [{ state: "frozen", ySplit: 1 }],
    });
  book.calcProperties.fullCalcOnLoad = true;
  rows.forEach((row, r) =>
    row.forEach((v, c) => {
      const cell = ws.getCell(r + 1, c + 1);
      if (v && typeof v === "object" && "formula" in v) {
        const formula = v.formula.replace(/^=/, "").toUpperCase();
        if (
          !/^(SUM|COUNT|AVERAGE|MIN|MAX)\([A-Z]{1,3}[1-9]\d*:[A-Z]{1,3}[1-9]\d*\)$/.test(
            formula,
          )
        )
          throw Error("仅支持 SUM/COUNT/AVERAGE/MIN/MAX 单范围公式");
        cell.value = { formula };
      } else if (v && typeof v === "object" && "date" in v) {
        const d = new Date(v.date + "T00:00:00Z");
        if (d.toISOString().slice(0, 10) !== v.date)
          throw Error("日期格式应为 YYYY-MM-DD");
        cell.value = d;
      } else cell.value = v;
      if (r === 0) {
        cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FF21536B" },
        };
      } else
        cell.numFmt =
          a.formats?.[c] ||
          (cell.value instanceof Date
            ? "yyyy-mm-dd"
            : typeof cell.value === "number"
              ? "#,##0.00"
              : "General");
    }),
  );
  ws.columns.forEach((c, i) => {
    c.width =
      a.widths?.[i] ??
      Math.min(
        52,
        Math.max(
          14,
          ...rows
            .slice(0, 300)
            .map(
              (r) =>
                String(r[i] ?? "").replace(/[^\x00-\xff]/g, "xx").length + 3,
            ),
        ),
      );
  });
  ws.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: rows[0].length },
  };
  return {
    text:
      a.output +
      " " +
      summary +
      "。新公式无缓存，打开后需重算；来源公式仅使用缓存值。",
    bytes: new Uint8Array(await book.xlsx.writeBuffer()),
  };
}
