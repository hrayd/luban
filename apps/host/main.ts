import { setGlobalProxyFromEnv } from "node:http";
import path from "node:path";
import { listen } from "./server.js";
import { Link } from "./connection.js";
const port = process.parentPort;
let service: Awaited<ReturnType<typeof listen>>;
let saved: (result: { persistent: boolean; error?: boolean }) => void;
port.on("message", async ({ data }) => {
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
      parent: data.parent,
      open: (dir) => port.postMessage({ type: "open", dir }),
    });
    port.postMessage({ type: "ready" });
  }
  if (data.type === "saved") saved(data);
  if (data.type === "ticket")
    port.postMessage({ ...data, url: service.ticket() });
  if (data.type === "quit") {
    await service?.close();
    process.exit(0);
  }
});
