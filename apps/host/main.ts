import { setGlobalProxyFromEnv } from "node:http";
import path from "node:path";
import { listen } from "./server.js";
import { Link, noRedirect } from "./connection.js";
// This process only makes model requests. Never forward credentials on redirect.
globalThis.fetch = noRedirect(globalThis.fetch);
const port = process.parentPort;
let service: Awaited<ReturnType<typeof listen>>;
let saved: (result: { persistent: boolean; error?: boolean }) => void;
const choices = new Map<number, (path?: string) => void>();
let next = 0;
port.on("message", async ({ data }) => {
  if (data.type === "picked") {
    choices.get(data.id)?.(data.path);
    choices.delete(data.id);
  }
  if (data.type === "init") {
    if (data.proxy?.HTTPS_PROXY) setGlobalProxyFromEnv(data.proxy);
    const link = new Link(
      data.key,
      (key) =>
        new Promise((resolve, reject) => {
          saved = (result) =>
            result.error ? reject() : resolve(result.persistent);
          port.postMessage({ type: "save", key });
        }),
    );
    service = await listen(path.join(import.meta.dirname, "../web"), link, {
      data: data.data,
      cli: data.cli,
      parent: data.parent,
      activity: (running) => port.postMessage({ type: "activity", running }),
      pick: (title, trustPath) =>
        new Promise((resolve) => {
          const id = ++next;
          choices.set(id, resolve);
          port.postMessage({ type: "pick", title, trustPath, id });
        }),
      open: (dir) => port.postMessage({ type: "open", dir }),
    });
    port.postMessage({ type: "ready" });
  }
  if (data.type === "saved") saved(data);
  if (data.type === "ticket")
    port.postMessage({ ...data, url: service.ticket() });
  if (data.type === "quit") {
    for (const resolve of choices.values()) resolve();
    await service?.close();
    process.exit(0);
  }
});
