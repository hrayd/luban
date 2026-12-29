import type { WebTarget } from "../../packages/protocol/index.js";
const ticket = location.hash.slice(1);
history.replaceState(null, "", "/");
export async function connect(): Promise<
  (WebTarget & { cwd?: string }) | undefined
> {
  if (ticket) {
    const res = await fetch("/api/pair", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticket }),
    });
    if (!res.ok) throw Error("配对已失效，请从应用菜单重新打开。");
    const { token, target } = await res.json();
    sessionStorage.token = token;
    return target;
  }
  await request("/state");
}
export async function request(
  url: string,
  body?: unknown,
  signal?: AbortSignal,
) {
  const response = await fetch("/api" + url, {
    headers: {
      Authorization: "Bearer " + sessionStorage.token,
      "Content-Type": "application/json",
    },
    signal,
    method: body ? "POST" : "GET",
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
  const response = await fetch("/api/events", {
    headers: { Authorization: "Bearer " + sessionStorage.token },
  });
  if (!response.ok || !response.body)
    throw Object.assign(Error(), { status: response.status });
  const reader = response.body.getReader();
  while (!(await reader.read()).done) update();
  throw Error();
}
