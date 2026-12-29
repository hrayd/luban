import { execFile } from "node:child_process";
import { existsSync, lstatSync } from "node:fs";
import { isAbsolute, join, normalize } from "node:path";

type Status = Map<string, string>;
export type Change = { path: string; before?: string; after?: string };
export type Snapshot = { changes: Change[]; prior: string[] };

function executable() {
  if (process.platform === "win32") {
    const base = process.env.ProgramFiles;
    return base && isAbsolute(base)
      ? join(base, "Git", "cmd", "git.exe")
      : undefined;
  }
  if (process.platform === "darwin") {
    // Avoid triggering the Command Line Tools installer via the /usr/bin/git shim.
    return [
      "/opt/homebrew/bin/git",
      "/usr/local/bin/git",
      "/Library/Developer/CommandLineTools/usr/bin/git",
      "/Applications/Xcode.app/Contents/Developer/usr/bin/git",
    ].find((p) => existsSync(p));
  }
  return "/usr/bin/git";
}
export function parseStatus(bytes: Buffer): Status | undefined {
  const raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    bytes,
  );
  const rows = raw.split("\0");
  if (rows.pop() !== "" || rows.length > 500) return;
  const result: Status = new Map();
  for (const row of rows) {
    const path = row.slice(3);
    if (
      !/^[ MADTUC?]{2} /.test(row) ||
      !path ||
      isAbsolute(path) ||
      path.split(/[\\/]/).includes("..") ||
      result.has(path)
    )
      return;
    result.set(normalize(path), row.slice(0, 2));
  }
  return result;
}
async function status(
  cwd: string,
  signal: AbortSignal,
): Promise<Status | undefined> {
  const git = executable();
  if (
    !git ||
    signal.aborted ||
    !lstatSync(join(cwd, ".git"), { throwIfNoEntry: false })?.isDirectory()
  )
    return;
  const { SystemRoot, WINDIR, TEMP, TMP, HOME, USERPROFILE, PATH } =
    process.env;
  const bytes = await new Promise<Buffer>((resolve, reject) => {
    execFile(
      git,
      [
        "--no-optional-locks",
        "-c",
        "core.fsmonitor=false",
        "status",
        "--porcelain=v1",
        "-z",
        "--untracked-files=all",
        "--ignore-submodules=all",
        "--no-renames",
        "--",
        ".",
      ],
      {
        cwd,
        windowsHide: true,
        signal,
        timeout: 2000,
        killSignal: "SIGKILL",
        maxBuffer: 1024 * 1024,
        encoding: "buffer",
        env: {
          SystemRoot,
          WINDIR,
          TEMP,
          TMP,
          HOME,
          USERPROFILE,
          PATH,
          GIT_TERMINAL_PROMPT: "0",
          GIT_NO_LAZY_FETCH: "1",
          GIT_CEILING_DIRECTORIES: cwd,
        },
      },
      (err, out) => (err ? reject(err) : resolve(out)),
    ).stdin?.end();
  });
  return parseStatus(bytes);
}

// One lazy baseline for all approved mutations in a Run. Failure only limits coverage.
export class GitCheck {
  private baseline?: Promise<Status | undefined>;
  private controller = new AbortController();
  private touched = new Set<string>();
  constructor(
    private allowed: () => string | undefined,
    private query = status,
  ) {}
  private async sample() {
    try {
      const cwd = this.allowed();
      if (cwd && !this.controller.signal.aborted) {
        const snapshot = await this.query(cwd, this.controller.signal);
        if (!this.controller.signal.aborted && this.allowed() === cwd)
          return snapshot;
      }
    } catch {
      /* Missing Git, inaccessible repo or incomplete output. */
    }
  }
  async before(path?: string) {
    if (path) this.touched.add(path);
    await (this.baseline ??= this.sample());
  }
  stop() {
    this.controller.abort();
  }
  async finish(): Promise<Snapshot | undefined> {
    const before = await this.baseline;
    if (!before) return;
    const after = await this.sample();
    if (!after) return;
    const changes: Change[] = [];
    for (const path of new Set([...before.keys(), ...after.keys()])) {
      if (before.get(path) !== after.get(path))
        changes.push({
          path,
          before: before.get(path),
          after: after.get(path),
        });
    }
    return { changes, prior: [...this.touched].filter((p) => before.has(p)) };
  }
}
