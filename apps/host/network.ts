import { certificateFailure, transport, guardedOptions } from "./trust.js";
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
    const scope = transport.getStore();
    if (
      (scope?.pin || scope?.probe || scope?.allowHttp) &&
      scope.origin !== url.origin
    )
      throw Error("连接地址已改变");
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    const route = local
      ? ""
      : settings.HTTPS_PROXY || systemRoute(await resolve(url.origin));
    if (scope && (scope.pin || scope.probe)) {
      if (url.protocol !== "https:") throw Error("需要 HTTPS");
      // A fresh TLS handshake per request costs connection reuse but checks
      // rotation immediately. Graceful close drains the streaming body.
      const agent = new EnvHttpProxyAgent({
        httpProxy: "",
        httpsProxy: route,
        noProxy: settings.NO_PROXY ?? "",
        ...guardedOptions(url, scope),
      });
      try {
        return await base(input, { ...init, dispatcher: agent } as RequestInit);
      } finally {
        void agent.close().catch(() => {});
      }
    }
    const send = async (options?: RequestInit) => {
      try {
        return await base(input, options);
      } catch (e) {
        if (
          scope?.custom &&
          scope.origin === url.origin &&
          url.protocol === "https:"
        ) {
          const issue = certificateFailure(e);
          if (issue) scope.error = issue;
        }
        throw e;
      }
    };
    if (!route) return send(init);
    const routeKey = url.protocol + route;
    let dispatcher = agents.get(routeKey);
    if (!dispatcher) {
      try {
        dispatcher = new EnvHttpProxyAgent({
          httpProxy: url.protocol === "http:" ? route : "",
          httpsProxy: route,
          noProxy: settings.NO_PROXY ?? "",
        });
      } catch {
        throw Error("不支持当前系统代理配置");
      }
      agents.set(routeKey, dispatcher);
      if (agents.size > 16) {
        const [key, old] = agents.entries().next().value!;
        agents.delete(key);
        void old.close().catch(() => {});
      }
    }
    return send({ ...init, dispatcher } as RequestInit);
  });
}
