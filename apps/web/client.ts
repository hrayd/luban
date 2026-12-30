import { devWebPort, webPort } from "../web-port.js";
import { browserKey, base64 } from "./browser-key.js";
import type { WebTarget } from "../../packages/protocol/index.js";
// Some privacy settings disable both sessionStorage and IndexedDB.
export const tab: Record<string, string> = (() => {
  try {
    sessionStorage.setItem("luban-probe", "1");
    sessionStorage.removeItem("luban-probe");
    return sessionStorage;
  } catch {
    return Object.create(null);
  }
})();
const ticket = location.hash.slice(1);
export const hasTicket = !!ticket;
history.replaceState(null, "", "/");
const trustedOrigin =
  !window.lubanWeb && [webPort, devWebPort].includes(Number(location.port));
if (location.port === String(devWebPort)) document.title = "Luban 开发版";
export const unauthorized = "当前浏览器尚未授权，请从 Luban 桌面端打开 Web。";
async function auth(path: string, body: object) {
  const res = await fetch("/api/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw Object.assign(Error(), { status: res.status });
  return res.json();
}
async function resume() {
  const pair = await browserKey(false).catch(() => undefined);
  if (!pair) throw Object.assign(Error(unauthorized), { status: 401 });
  const { challenge } = await auth("challenge", { key: pair.key });
  const signature = base64(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      pair.privateKey,
      new TextEncoder().encode(challenge),
    ),
  );
  tab.token = (await auth("resume", { challenge, signature })).token;
}
let renewing: Promise<void> | undefined;
async function read(url: string, signal?: AbortSignal) {
  const get = () =>
    fetch(url, {
      signal,
      headers: { Authorization: "Bearer " + tab.token },
    });
  const token = tab.token;
  const res = token ? await get() : undefined;
  if (res && res.status !== 401) return res;
  if (!trustedOrigin) return res ?? get();
  if (token === tab.token)
    await (renewing ??= resume().finally(() => {
      renewing = undefined;
    }));
  return get();
}
export async function connect(): Promise<{
  target?: WebTarget & { cwd?: string };
  warning?: string;
}> {
  if (ticket) {
    const pair = trustedOrigin
      ? await browserKey(true).catch(() => undefined)
      : undefined;
    const { token, target, warning } = await auth("pair", {
      ticket,
      key: pair?.key,
    });
    tab.token = token;
    return { target, warning };
  }
  await request("/state");
  return {};
}
export async function request(
  url: string,
  body?: unknown,
  signal?: AbortSignal,
) {
  const response = !body
    ? await read("/api" + url, signal)
    : await fetch("/api" + url, {
        headers: {
          Authorization: "Bearer " + tab.token,
          "Content-Type": "application/json",
        },
        signal,
        method: "POST",
        body: JSON.stringify(body),
      });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw Object.assign(
      Error(
        response.status === 401
          ? "请从应用菜单重新打开。"
          : data.message || "请求失败",
      ),
      { owner: data.owner, status: response.status },
    );
  }
  return response.json();
}
export async function subscribe(update: () => void) {
  const response = await read("/api/events");
  if (!response.ok || !response.body)
    throw Object.assign(Error(), { status: response.status });
  const reader = response.body.getReader();
  while (!(await reader.read()).done) update();
  throw Error();
}
