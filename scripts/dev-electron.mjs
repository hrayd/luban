import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const electron = require("electron");

// On macOS safeStorage uses the app bundle name for its Keychain entry.
// Keep Electron's default app loader so edits still run directly from dist/.
function macRuntime() {
  const version = require("electron/package.json").version;
  const root = resolve(".luban", "dev-electron", version + "-" + process.arch);
  const bundle = join(root, "Luban.app");
  const binary = join(bundle, "Contents/MacOS/Electron");
  if (existsSync(binary)) return binary;
  mkdirSync(root, { recursive: true });
  const tmp = mkdtempSync(join(root, "prepare-"));
  try {
    const copy = join(tmp, "Luban.app");
    execFileSync("/usr/bin/ditto", [resolve(electron, "../../.."), copy]);
    const plist = join(copy, "Contents/Info.plist");
    const { productName, appId } = require("../package.json").build;
    for (const [key, value] of Object.entries({
      CFBundleName: productName,
      CFBundleDisplayName: productName,
      CFBundleIdentifier: appId + ".dev",
    })) {
      execFileSync("/usr/bin/plutil", [
        "-replace",
        key,
        "-string",
        value,
        plist,
      ]);
    }
    renameSync(copy, bundle);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return binary;
}

const child = spawn(
  process.platform === "darwin" ? macRuntime() : electron,
  [".", ...process.argv.slice(2)],
  { stdio: "inherit" },
);
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
