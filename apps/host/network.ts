import { EnvHttpProxyAgent } from "undici";
import { noRedirect } from "./connection.js";

type ProxySettings = { HTTPS_PROXY?: string; NO_PROXY?: string };
export function systemRoute(value: string) {
  // Respect the first PAC decision. Do not silently retry on another route.
  const first = value.split(";")[0].trim();
  if (first === "DIRECT") return "";
  const match = /^(PROXY|HTTPS) (\[[\da-f:]+\]|[\w.-]+):(\d+)$/i.exec(first);
  if (!match) throw Error("不支持当前系统代理配置");
  return (
    (match[1].toUpperCase() === "HTTPS" ? "https://" : "http://") +
    match[2] +
    ":" +
    match[3]
  );
}

export function modelFetch(
  base: typeof fetch,
  settings: ProxySettings,
  resolve: (origin: string) => Promise<string>,
): typeof fetch {
  const agents = new Map<string, EnvHttpProxyAgent>();
  return noRedirect(async (input, init) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
    );
    if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      return base(input, init);
    const route =
      settings.HTTPS_PROXY || systemRoute(await resolve(url.origin));
    if (!route) return base(input, init);
    let dispatcher = agents.get(route);
    if (!dispatcher) {
      try {
        dispatcher = new EnvHttpProxyAgent({
          httpProxy: "",
          httpsProxy: route,
          noProxy: settings.NO_PROXY ?? "",
        });
      } catch {
        throw Error("不支持当前系统代理配置");
      }
      agents.set(route, dispatcher);
      if (agents.size > 16) {
        const [key, old] = agents.entries().next().value!;
        agents.delete(key);
        void old.close().catch(() => {});
      }
    }
    return base(input, { ...init, dispatcher } as RequestInit);
  });
}
