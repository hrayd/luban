import { useState } from "react";
import { request } from "./client.js";
import type { Connection } from "../../packages/protocol/index.js";
export function Settings({
  info,
  close,
}: {
  info: Connection;
  close: () => void;
}) {
  const [key, set] = useState(""),
    [error, warn] = useState(""),
    [busy, wait] = useState(false);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        wait(true);
        try {
          await request("/model", { key });
          set("");
          close();
        } catch (e) {
          warn(String(e));
        } finally {
          wait(false);
        }
      }}
    >
      <h2>设置模型</h2>
      <p>
        DeepSeek · {info.model} · {info.host}
      </p>
      <p>
        测试会发送一条简短请求，可能产生少量费用。系统保护不可用时，密钥仅本次有效。
      </p>
      <label>
        API Key
        <input
          type="password"
          autoComplete="off"
          value={key}
          placeholder={
            info.configured ? "已配置，输入新密钥以替换" : "粘贴密钥"
          }
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <p role="alert">{error}</p>
      <button disabled={busy || !key.trim()}>
        {busy ? "正在验证…" : "测试并保存"}
      </button>{" "}
      <button type="button" disabled={busy} onClick={close}>
        返回
      </button>
    </form>
  );
}
