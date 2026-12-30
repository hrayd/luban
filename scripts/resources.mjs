import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  copyFileSync,
  chmodSync,
  rmSync,
} from "node:fs";
import { dirname, resolve, join } from "node:path";
const windows = process.platform === "win32";
const platform = process.platform + "-" + process.arch;
const targets = {
  "darwin-arm64": [
    "aarch64-apple-darwin",
    "378e973289176ca0c6054054ee7f631a065874a352bf43f0fa60ef079b6ba715",
    "0570263812089120bc2a5d84f9e65cd0c25e4a4d724c80075c357239c74ae904",
  ],
  "win32-x64": [
    "x86_64-pc-windows-msvc",
    "124510b94b6baa3380d051fdf4650eaa80a302c876d611e9dba0b2e18d87493a",
    "318aa2a6fa664325933e81fda60d523fff29444129e91ebf0726b5b3bcd8b059",
  ],
};
if (!Object.hasOwn(targets, platform)) throw Error("不支持的构建平台：" + platform);
const [target, rg, fd] = targets[platform];
const out = ".luban/resources";
rmSync(out, { recursive: true, force: true });
mkdirSync(out + "/bin", { recursive: true });
let notices = readFileSync("licenses/Pi.txt", "utf8");
for (const [bin, repo, tag, hash] of [
  ["rg", "BurntSushi/ripgrep", "15.1.0", rg],
  ["fd", "sharkdp/fd", "v10.3.0", fd],
]) {
  const dir = repo.split("/")[1] + "-" + tag + "-" + target;
  const name = dir + (windows ? ".zip" : ".tar.gz");
  const file = join(".luban", name);
  if (!existsSync(file))
    execFileSync("curl", [
      "-fsSL",
      "--retry",
      "2",
      "https://github.com/" + repo + "/releases/download/" + tag + "/" + name,
      "-o",
      file,
    ]);
  if (createHash("sha256").update(readFileSync(file)).digest("hex") !== hash) {
    rmSync(file);
    throw Error("Invalid archive: " + name);
  }
  execFileSync("tar", ["xf", file, "-C", ".luban"]);
  const src = join(".luban", dir),
    exe = bin + (windows ? ".exe" : ""),
    dest = join(out, "bin", exe);
  copyFileSync(join(src, exe), dest);
  chmodSync(dest, 0o755);
  console.log(
    dest,
    execFileSync(dest, ["--version"], { encoding: "utf8" }).split("\n")[0],
  );
  notices += "\n" + name + " SHA256 " + hash + "\n";
  for (const f of readdirSync(src).filter((f) => /license/i.test(f)))
    notices += readFileSync(join(src, f), "utf8") + "\n";
}
const seen = new Set();
function collect(dependencies, root) {
  for (const name of Object.keys(dependencies || {})) {
    let base = root;
    while (
      !existsSync(join(base, "node_modules", name, "package.json")) &&
      base !== dirname(base)
    )
      base = dirname(base);
    if (base === dirname(base)) continue;
    const dir = join(base, "node_modules", name);
    if (seen.has(dir)) continue;
    seen.add(dir);
    const manifest = JSON.parse(readFileSync(join(dir, "package.json")));
    notices +=
      "\n" +
      manifest.name +
      " " +
      manifest.version +
      " " +
      JSON.stringify(manifest.license ?? manifest.licenses ?? "NOASSERTION") +
      "\n";
    const files = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
    const licenses = files.filter((f) =>
      /^(licen[cs]e|notice|copying)([-_][\w-]+)?(\.(md|markdown|txt))?$/i.test(f),
    );
    for (const f of licenses) notices += readFileSync(join(dir, f), "utf8") + "\n";
    if (!licenses.length) {
      const readme = files.find((f) => /^readme\.(md|markdown)$/i.test(f));
      if (readme) {
        const text = readFileSync(join(dir, readme), "utf8");
        const start = text.search(/^(?:#+ +)?licen[cs]e\s*$/im);
        if (start >= 0) notices += text.slice(start) + "\n";
      }
    }
    collect(
      {
        ...manifest.dependencies,
        ...manifest.optionalDependencies,
        ...manifest.peerDependencies,
      },
      dir,
    );
  }
}
const { dependencies, devDependencies } = JSON.parse(readFileSync("package.json"));
// These build dependencies also ship in the compiled Web assets.
collect({
  ...dependencies,
  "react-markdown": devDependencies["react-markdown"],
  "remark-gfm": devDependencies["remark-gfm"],
  tailwindcss: devDependencies.tailwindcss,
}, resolve("."));
notices += "\nSkia\n" + readFileSync("licenses/Skia.txt", "utf8");
for (const name of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
  const dir = join("node_modules/pdfjs-dist", name);
  for (const file of readdirSync(dir).filter((f) => f.startsWith("LICENSE")))
    notices +=
      "\npdfjs-dist/" +
      name +
      "/" +
      file +
      "\n" +
      readFileSync(join(dir, file), "utf8");
}
writeFileSync(join(out, "THIRD-PARTY.txt"), notices);
