import type { MaterialResult } from "../../packages/protocol/index.js";
import { webPort } from "../web-port.js";
import { modelFetch } from "./network.js";
import { writeFileSync, unlinkSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { listen } from "./server.js";
import { Link } from "./connection.js";
// This process only makes model requests. Never forward credentials on redirect.
const routes = new Map<number, (route: string) => void>();
const port = process.parentPort;
let service: Awaited<ReturnType<typeof listen>>;
let saved: (result: { persistent: boolean; error?: boolean }) => void;
const choices = new Map<number, (path?: string) => void>();
const materials = new Map<number, (result: MaterialResult) => void>();
let next = 0;
let protectedResult: (warning: string) => void;
port.on("message", async ({ data }) => {
  if (data.type === "route") routes.get(data.id)?.(data.route);
  if (data.type === "material") {
    materials.get(data.id)?.(data.result);
    materials.delete(data.id);
  }
  if (data.type === "picked") {
    choices.get(data.id)?.(data.path);
    choices.delete(data.id);
  }
  if (data.type === "protected") protectedResult(data.warning);
  if (data.type === "init") {
    const fail = (reason: string) => {
      port.postMessage({ type: "startupFailure", reason });
      setImmediate(() => process.exit(1));
    };
    if (!data.version || data.runtime !== process.versions.electron)
      return fail("组件版本不匹配");
    try {
      const probe = path.join(data.data, ".write-" + randomUUID());
      writeFileSync(probe, "", { flag: "wx", mode: 0o600 });
      unlinkSync(probe);
    } catch {
      return fail("数据目录不可写");
    }
    globalThis.fetch = modelFetch(
      globalThis.fetch,
      data.proxy ?? {},
      (origin) =>
        new Promise<string>((resolve, reject) => {
          const id = ++next;
          const timer = setTimeout(() => {
            routes.delete(id);
            reject(Error("系统代理解析超时"));
          }, 10000);
          routes.set(id, (route) => {
            clearTimeout(timer);
            routes.delete(id);
            resolve(route);
          });
          port.postMessage({ type: "route", id, origin });
        }),
    );
    const link = new Link(
      data.key,
      (key) =>
        new Promise((resolve, reject) => {
          saved = (result) =>
            result.error ? reject() : resolve(result.persistent);
          port.postMessage({ type: "save", key });
        }),
    );
    if (data.locked)
      link.warning = "无法解锁模型配置。请检查系统凭据保护后重启，原件已保留。";
    else if (link.warning)
      link.warning = await new Promise<string>((resolve) => {
        protectedResult = resolve;
        port.postMessage({ type: "protect" });
      });
    service = await listen(path.join(import.meta.dirname, "../web"), link, {
      data: data.data,
      webPort,
      version: data.version,
      system: data.system,
      cli: data.cli,
      parent: data.parent,
      activity: (running) => port.postMessage({ type: "activity", running }),
      material: (input) =>
        new Promise((resolve) => {
          const id = ++next;
          materials.set(id, resolve);
          port.postMessage({ type: "material", id, input });
        }),
      pick: (title, trustPath) =>
        new Promise((resolve) => {
          const id = ++next;
          choices.set(id, resolve);
          port.postMessage({ type: "pick", title, trustPath, id });
        }),
      open: (dir) => port.postMessage({ type: "open", dir }),
    });
    port.postMessage({ type: "ready", origin: service.origin });
  }
  if (data.type === "saved") saved(data);
  if (data.type === "ticket")
    port.postMessage({
      ...data,
      url: service.ticket(data.target, data.browser),
    });
  if (data.type === "quit") {
    for (const resolve of choices.values()) resolve();
    await service?.close();
    process.exit(0);
  }
});
