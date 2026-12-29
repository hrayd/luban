import { protectedMessage } from "../backup.js";
import { defaultFolder } from "../default-folder.js";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  opendirSync,
  unlinkSync,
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
type Folder = Binding & { id: string; trusted?: boolean };
type Preferences = {
  webTipDismissed?: boolean;
  desktopTipDismissed?: boolean;
  theme?: "light" | "dark";
  parent?: Folder;
  recent: Folder[];
  defaults?: Folder[];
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
          "version" in v ||
          "schemaVersion" in v ||
          !Array.isArray(v.recent) ||
          (v.defaults !== undefined && !Array.isArray(v.defaults)) ||
          (v.theme !== undefined && !["light", "dark"].includes(v.theme)) ||
          ![
            ...v.recent,
            ...(v.defaults ?? []),
            ...(v.parent === undefined ? [] : [v.parent]),
          ].every(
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
        this.warning = protectedMessage(this.path, "目录配置");
      }
    }
  }
  get webTipDismissed() {
    return this.prefs.webTipDismissed === true;
  }
  get desktopTipDismissed() {
    return this.prefs.desktopTipDismissed === true;
  }
  dismissWebTip(desktop = false) {
    const key = desktop ? "desktopTipDismissed" : "webTipDismissed";
    this.save({ ...this.prefs, [key]: true });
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
  projectTrust(item: Binding) {
    if (this.warning || this.prefs.defaults?.some((d) => d.cwd === item.cwd))
      return;
    const folder = this.prefs.recent.find(
      (f) => f.cwd === item.cwd && f.identity === item.identity,
    );
    if (folder) return folder.trusted === true && verify(folder) === item.cwd;
  }
  list() {
    return this.prefs.recent.map(({ id, cwd, trusted }) => ({
      id,
      cwd,
      trusted: trusted && !this.prefs.defaults?.some((d) => d.cwd === cwd),
    }));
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
  async openProject(
    source: { path: string } | { id: string },
    confirm: (cwd: string) => Promise<boolean>,
  ) {
    const recent = this.prefs.recent;
    const previous =
      "id" in source ? recent.find((f) => f.id === source.id) : undefined;
    if ("id" in source && !previous)
      throw new Notice("项目入口已移除，请重新选择。");
    let folder: Folder;
    try {
      folder = this.bind("path" in source ? source.path : verify(previous!));
    } catch (e) {
      if (e instanceof Notice) throw e;
      throw new Notice("无法访问项目文件夹，请检查目录位置和系统访问权限。");
    }
    const same = recent.find((f) => f.cwd === folder.cwd);
    if (same && same.identity !== folder.identity)
      throw new Notice("同名目录已变化，请先移除旧快捷入口。");
    if (same?.trusted !== true && !(await confirm(folder.cwd))) return;
    if (same && !this.prefs.recent.includes(same))
      throw new Notice("项目入口已变化，请重新选择。");
    verify(folder);
    const probe = join(folder.cwd, ".luban-check-" + randomUUID());
    try {
      opendirSync(folder.cwd).closeSync();
      writeFileSync(probe, "", { flag: "wx", mode: 0o600 });
    } catch {
      throw new Notice(
        "无法读写项目文件夹。请检查文件夹的读写权限和系统隐私设置，或选择其他文件夹。",
      );
    }
    try {
      unlinkSync(probe);
    } catch {
      throw new Notice("无法删除权限检查文件，请检查删除权限并清理 " + probe);
    }
    verify(folder);
    if (same?.trusted === true) return { id: same.id, cwd: same.cwd };
    return this.register({ ...folder, trusted: true }, false);
  }
  choose(path: string, parent = false) {
    return this.register(this.bind(path), parent);
  }
  private register(folder: Folder, parent: boolean) {
    if (parent) this.save({ ...this.prefs, parent: folder });
    else {
      const same = this.prefs.recent.find((r) => r.cwd === folder.cwd);
      if (same && same.identity !== folder.identity)
        throw new Notice("同名目录已变化，请先移除旧快捷入口。");
      if (same) {
        folder.id = same.id;
        folder.trusted ??= same.trusted;
      }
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
  existingDefault(expected?: string) {
    if (this.warning || expected !== this.parent)
      throw new Notice("请核对默认工作区位置");
    if (this.prefs.parent) verify(this.prefs.parent);
    if (!existsSync(this.parent)) return;
    const cwd = join(realpathSync(this.parent), defaultFolder);
    const saved = this.prefs.defaults?.find((item) => item.cwd === cwd);
    if (saved) return verify(saved);
    if (existsSync(cwd))
      return this.resolve(undefined, expected, defaultFolder);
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
    if (preview !== undefined && preview !== defaultFolder)
      throw new Notice("请刷新后重新确认工作目录。");
    mkdirSync(this.parent, { recursive: true });
    if (lstatSync(this.parent).isSymbolicLink())
      throw new Notice("工作区父目录不能为链接");
    const sub = join(realpathSync(this.parent), defaultFolder);
    const defaults = this.prefs.defaults ?? [];
    const saved = defaults.find((item) => item.cwd === sub);
    if (saved) return verify(saved);
    if (!existsSync(sub)) mkdirSync(sub);
    const folder = { id: randomUUID(), cwd: sub, identity: identity(sub) };
    this.save({ ...this.prefs, defaults: [...defaults, folder] });
    return sub;
  }
}
