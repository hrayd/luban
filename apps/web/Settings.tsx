import { useEffect, useState } from "react";
import { request } from "./client.js";
import type { Connection, Preset } from "../../packages/protocol/index.js";
const protocols = [
  ["openai-completions", "OpenAI Chat Completions", "https://example.org/v1"],
  ["openai-responses", "OpenAI Responses", "https://api.openai.com/v1"],
  ["anthropic-messages", "Anthropic Messages", "https://api.anthropic.com"],
  [
    "google-generative-ai",
    "Google Gemini API",
    "https://generativelanguage.googleapis.com/v1beta",
  ],
];
export function Settings({
  add = false,
  info,
  close,
  select,
  running,
}: {
  add?: boolean;
  info: Connection;
  close: () => void;
  select: (id: string) => void;
  running: boolean;
}) {
  const [catalog, load] = useState<Preset[]>([]),
    [search, filter] = useState(""),
    [choice, choose] = useState("deepseek-flash"),
    [key, set] = useState(""),
    [error, warn] = useState(""),
    [busy, wait] = useState(false),
    [custom, toggle] = useState(false),
    [api, protocol] = useState(protocols[0][0]),
    [address, url] = useState("");
  useEffect(() => {
    request("/catalog")
      .then(load)
      .catch(() => warn("目录读取失败"));
  }, []);
  const value = (m: Preset) =>
    ["deepseek", "openai"].includes(m.source)
      ? m.model
      : m.source + ":" + m.model;
  const matches = catalog.filter((m) =>
    (m.provider + " " + m.model).toLowerCase().includes(search.toLowerCase()),
  );
  const preset = matches.find((m) => value(m) === choice) ?? matches[0];
  async function save(body: object) {
    wait(true);
    warn("");
    try {
      const result: Connection = await request("/model", body);
      set("");
      if (!("action" in body) && !running) select(result.id!);
      close();
    } catch (e) {
      warn("验证失败 · " + String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const capability = (name: string) =>
          form.get(name) === "unknown" ? undefined : form.get(name) === "yes";
        void save({
          key,
          model: custom ? form.get("model") : preset.model,
          config: custom
            ? {
                name: form.get("name"),
                baseUrl: address,
                api,
                vision: capability("vision"),
                tools: capability("tools"),
              }
            : { provider: preset.source },
        });
      }}
    >
      <h2>设置模型</h2>
      {!add &&
        info.choices.map((c) => (
          <div className="linkRow" key={c.id}>
            <b>
              {c.provider} · {c.model} · {c.host}
            </b>
            <p>
              文本已验证 · {c.id === info.id ? "默认" : "已配置"} ·{" "}
              {c.id?.slice(0, 8)} · 工具
              {c.tools === false ? "不支持" : c.tools ? "支持" : "待验证"} ·
              图片
              {c.vision === false ? "不支持" : c.vision ? "支持" : "待验证"}
            </p>
            <button
              type="button"
              disabled={busy || running}
              onClick={() => {
                select(c.id!);
                close();
              }}
            >
              本次使用
            </button>
            {c.id !== info.id && (
              <button
                type="button"
                disabled={busy}
                onClick={() => save({ action: "default", id: c.id })}
              >
                设为默认
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (
                  confirm(
                    "清除此凭据并停止使用它的所有活动任务？历史和文件将保留。",
                  )
                )
                  void save({ action: "remove", id: c.id });
              }}
            >
              清除连接
            </button>
          </div>
        ))}
      <h3>添加服务商</h3>
      <fieldset disabled={busy}>
        <button
          type="button"
          className={!custom ? "active" : ""}
          onClick={() => {
            toggle(false);
            set("");
          }}
        >
          Pi 目录
        </button>
        <button
          type="button"
          className={custom ? "active" : ""}
          onClick={() => {
            toggle(true);
            set("");
          }}
        >
          自定义 API
        </button>
        {custom ? (
          <>
            <label>
              显示名
              <input name="name" required maxLength={64} />
            </label>
            <label>
              协议
              <select
                value={api}
                onChange={(e) => {
                  protocol(e.target.value);
                  set("");
                }}
              >
                {protocols.map(([id, title]) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Base URL
              <input
                type="url"
                required
                value={address}
                placeholder={protocols.find((p) => p[0] === api)![2]}
                onChange={(e) => {
                  url(e.target.value);
                  set("");
                }}
              />
            </label>
            <label>
              模型 ID
              <input required name="model" />
            </label>
            {["tools", "vision"].map((k) => (
              <label key={k}>
                {k === "tools" ? "工具调用" : "图片输入"}
                <select name={k}>
                  <option value="unknown">未知，允许尝试</option>
                  <option value="yes">支持</option>
                  <option value="no">不支持</option>
                </select>
              </label>
            ))}
          </>
        ) : (
          <>
            <input
              type="search"
              placeholder="搜索服务商或模型"
              value={search}
              onChange={(e) => {
                filter(e.target.value);
                set("");
              }}
            />
            <label>
              服务商与模型
              <select
                value={preset ? value(preset) : ""}
                onChange={(e) => {
                  choose(e.target.value);
                  set("");
                }}
              >
                {matches.map((m) => (
                  <option key={value(m)} value={value(m)}>
                    {m.provider} · {m.model}
                  </option>
                ))}
              </select>
            </label>
            <p>{preset ? "发送至 " + preset.host + "。" : "没有匹配的模型"}</p>
          </>
        )}
        <p>
          测试会发送简短文本，可能产生少量费用。保存为新默认连接，旧凭据可单独清除。系统保护不可用时仅本次有效。
        </p>
        <label>
          API Key
          <input
            type="password"
            autoComplete="off"
            value={key}
            placeholder="粘贴密钥"
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <p role="alert">{error}</p>
        <button type="submit" disabled={!key.trim() || (!custom && !preset)}>
          {busy ? "正在验证…" : "测试并保存"}
        </button>
        <button type="button" onClick={close}>
          返回
        </button>
      </fieldset>
    </form>
  );
}
