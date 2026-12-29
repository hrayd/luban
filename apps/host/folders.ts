import { randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, parse, relative, isAbsolute, sep } from "node:path";

export class Notice extends Error {}
export function atomic(path: string, value: unknown) {
  const tmp = path + "." + randomUUID() + ".tmp";
  writeFileSync(tmp, JSON.stringify(value), {
    flag: "wx",
    mode: 0o600,
    flush: true,
  });
  renameSync(tmp, path);
}
export function contains(a: string, b: string) {
  const r = relative(a, b);
  return r !== ".." && !r.startsWith(".." + sep) && !isAbsolute(r);
}
export function identity(cwd: string) {
  const s = statSync(cwd, { bigint: true });
  if (!s.isDirectory() || realpathSync(cwd) !== cwd)
    throw new Notice("目录不可用");
  return [s.dev, s.ino, s.birthtimeNs].join("/");
}
type Binding = { cwd: string; identity: string };
export function verify(item: Binding) {
  try {
    if (identity(item.cwd) === item.identity) return item.cwd;
  } catch {}
  throw new Notice("原目录不可用或已被替换，请重新定位原目录。");
}
type Folder = Binding & { id: string };
type Preferences = {
  theme?: "light" | "dark";
  parent?: Folder;
  recent: Folder[];
};
export class Folders {
  private path: string;
  private prefs: Preferences = { recent: [] };
  private drafts = new Map<string, Folder>();
  warning = "";
  constructor(
    private data: string,
    private base: string,
  ) {
    this.path = join(data, "folders.json");
    if (existsSync(this.path)) {
      try {
        const v = JSON.parse(readFileSync(this.path, "utf8"));
        if (
          !Array.isArray(v.recent) ||
          (v.theme !== undefined && !["light", "dark"].includes(v.theme)) ||
          ![...v.recent, ...(v.parent === undefined ? [] : [v.parent])].every(
            (f) =>
              f &&
              typeof f.id === "string" &&
              typeof f.identity === "string" &&
              isAbsolute(f.cwd),
          )
        )
          throw Error();
        this.prefs = v;
      } catch {
        this.warning = "目录配置损坏。原件已保留，请退出后恢复 folders.json。";
      }
    }
  }
  get theme() {
    return this.prefs.theme;
  }
  setTheme(theme: string) {
    if (theme !== "light" && theme !== "dark") throw new Notice("主题不可用");
    this.save({ ...this.prefs, theme });
  }
  get parent() {
    return this.prefs.parent?.cwd ?? this.base;
  }
  list() {
    return this.prefs.recent.map(({ id, cwd }) => ({ id, cwd }));
  }
  private save(next: Preferences) {
    if (this.warning) throw new Notice(this.warning);
    atomic(this.path, next);
    this.prefs = next;
  }
  bind(path: string): Folder {
    const cwd = realpathSync(path),
      data = realpathSync(this.data);
    if (
      cwd === parse(cwd).root ||
      cwd === realpathSync(homedir()) ||
      contains(data, cwd) ||
      contains(cwd, data) ||
      /^\/(?:System|bin|sbin|usr|etc|private\/etc|Library)(?:\/|$)/.test(cwd) ||
      (process.platform === "win32" &&
        [process.env.SystemRoot, process.env.ProgramFiles].some(
          (d) => d && contains(d, cwd),
        ))
    )
      throw new Notice(
        "请选择独立项目文件夹，不能使用主目录、系统或应用目录。",
      );
    return { id: randomUUID(), cwd, identity: identity(cwd) };
  }
  choose(path: string, parent = false) {
    const folder = this.bind(path);
    if (parent) this.save({ ...this.prefs, parent: folder });
    else {
      const same = this.prefs.recent.find((r) => r.cwd === folder.cwd);
      if (same && same.identity !== folder.identity)
        throw new Notice("同名目录已变化，请先移除旧快捷入口。");
      if (same) folder.id = same.id;
      this.save({
        ...this.prefs,
        recent: [
          folder,
          ...this.prefs.recent.filter((r) => r.id !== folder.id),
        ],
      });
    }
    return { id: folder.id, cwd: folder.cwd };
  }
  remove(id: string) {
    this.save({
      ...this.prefs,
      recent: this.prefs.recent.filter((r) => r.id !== id),
    });
  }
  draft(cwd: string) {
    const item = { id: randomUUID(), identity: identity(cwd), cwd };
    this.drafts.set(item.id, item);
    return { id: item.id, cwd };
  }
  resolve(project?: string, expected?: string, preview?: string) {
    if (project) {
      const item =
        this.prefs.recent.find((r) => r.id === project) ??
        this.drafts.get(project);
      if (!item) throw new Notice("项目入口已移除，请重新选择。");
      return verify(item);
    }
    if (this.warning) throw new Notice(this.warning);
    if (expected && expected !== this.parent)
      throw new Notice("默认位置已变化，请核对后再试。");
    if (this.prefs.parent) verify(this.prefs.parent);
    if (
      preview !== undefined &&
      (typeof preview !== "string" ||
        !/^\d{4}-\d{2}-\d{2}-[a-f0-9]{8}$/.test(preview))
    )
      throw new Notice("请刷新后重新确认工作目录。");
    mkdirSync(this.parent, { recursive: true });
    if (lstatSync(this.parent).isSymbolicLink())
      throw new Notice("工作区父目录不能为链接");
    const sub = join(
      this.parent,
      preview ??
        new Date().toISOString().slice(0, 10) + "-" + randomUUID().slice(0, 8),
    );
    mkdirSync(sub);
    return realpathSync(sub);
  }
}
