import { randomUUID } from "node:crypto";
import {
  completeSimple,
  getModel,
  getModels,
  getProviders,
} from "@earendil-works/pi-ai/compat";
import type { Model, Api } from "@earendil-works/pi-ai";
import type {
  Connection,
  Config,
  Preset,
} from "../../packages/protocol/index.js";
export function noRedirect(fetcher: typeof fetch): typeof fetch {
  return (url, init) => fetcher(url, { ...init, redirect: "error" });
}
export type Builtin = Model<Api>;
export const model: Builtin = getModel("deepseek", "deepseek-flash")!;
const protocols = [
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generative-ai",
];
const catalog: Builtin[] = getProviders()
  .flatMap((p) => getModels(p))
  .filter(
    (m) =>
      m.baseUrl.startsWith("https://") &&
      !m.baseUrl.includes("{") &&
      ![
        "github-copilot",
        "openai-codex",
        "google-ai-ultra",
        "amazon-bedrock",
      ].includes(m.provider),
  );
const names: Record<string, string> = {
  deepseek: "DeepSeek",
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google Gemini",
};
function describe(m: Builtin): Preset {
  return {
    provider: names[m.provider] ?? m.provider,
    model: m.id,
    host: new URL(m.baseUrl).host,
    source: m.provider,
    vision: m.input.includes("image"),
  };
}
export const presets = catalog.map(describe);
type Saved = { id: string; key: string; config: Config };
function resolve(c: Config): Builtin | undefined {
  if (!c.api)
    return catalog.find(
      (m) =>
        m.provider === c.provider &&
        m.id === c.model &&
        m.baseUrl === c.baseUrl,
    );
  if (
    !protocols.includes(c.api) ||
    !c.name?.trim() ||
    !c.model?.trim() ||
    c.model.length > 180 ||
    c.name.length > 64 ||
    /[?#\\\s]/.test(c.model)
  )
    return;
  const url = new URL(c.baseUrl);
  if (
    url.username ||
    url.password ||
    /[?#{}]/.test(c.baseUrl) ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    )
  )
    return;
  return {
    provider: c.provider,
    id: c.model,
    name: c.name,
    baseUrl: url.href.replace(/\/$/, ""),
    api: c.api,
    input: c.vision === false ? ["text"] : ["text", "image"],
    reasoning: false,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128000,
    maxTokens: 8192,
  };
}
export class Link {
  private list: Saved[] = [];
  private selected = "";
  private persistent = false;
  constructor(
    raw: string,
    private save: (key: string) => Promise<boolean>,
  ) {
    if (!raw) return;
    const parsed = raw.startsWith("{")
      ? JSON.parse(raw)
      : {
          key: raw,
          model: model.id,
          provider: model.provider,
          baseUrl: model.baseUrl,
        };
    const saved: Saved[] = parsed.connections ?? [
      { id: "original", key: parsed.key, config: parsed },
    ];
    this.list = saved.filter((s) => s.key && resolve(s.config));
    this.selected = parsed.selected ?? this.list[0]?.id ?? "";
    this.persistent = true;
  }
  find(id = this.selected) {
    return this.list.find((s) => s.id === id);
  }
  current(id = this.selected) {
    const s = this.find(id);
    return s ? resolve(s.config)! : model;
  }
  credential(id = this.selected) {
    return this.find(id)?.key ?? "";
  }
  status(): Connection {
    const choices = this.list.map(({ id, config: c }) => ({
      ...describe(this.current(id)),
      id,
      provider: c.name || describe(this.current(id)).provider,
      tools: c.tools,
      api: c.api,
      vision: c.api ? c.vision : this.current(id).input.includes("image"),
    }));
    return {
      ...(choices.find((s) => s.id === this.selected) ?? describe(model)),
      choices,
      configured: !!this.credential(),
      persistent: this.persistent,
    };
  }
  private async commit(list: Saved[], selected: string) {
    try {
      const persistent = await this.save(
        JSON.stringify({ connections: list, selected }),
      );
      if (!persistent && this.persistent && list.length <= this.list.length)
        return "系统凭据保护不可用，原连接未更改";
      this.persistent = persistent;
      this.list = list;
      this.selected = selected;
      return "";
    } catch {
      return "无法保存，请检查系统凭据保护和目录权限";
    }
  }
  async manage(id: string, remove: boolean) {
    if (!this.find(id)) return "连接已移除";
    const list = this.list.filter((s) => !remove || s.id !== id);
    return this.commit(
      list,
      !remove ? id : this.selected === id ? "" : this.selected,
    );
  }
  async test(key: string, id: string = this.current().id, input?: Config) {
    if (
      typeof key !== "string" ||
      !key.trim() ||
      key.length > 4096 ||
      /[\r\n]/.test(key)
    )
      return "请输入 API Key";
    const uid = randomUUID();
    const found = catalog.find(
      (m) => m.id === id && (!input?.provider || input.provider === m.provider),
    );
    let config: Config;
    if (input?.api) {
      const { api, name, baseUrl, vision, tools } = input;
      config = {
        provider: "custom-" + uid,
        api,
        name,
        baseUrl,
        model: id,
        vision,
        tools,
      };
    } else if (found)
      config = { provider: found.provider, model: id, baseUrl: found.baseUrl };
    else return "模型不可用";
    let target;
    try {
      target = resolve(config);
    } catch {}
    if (!target)
      return "请检查名称、协议、模型 ID 和地址，非本机地址须使用 HTTPS";
    key = key.trim();
    try {
      const answer = await completeSimple(
        target,
        {
          messages: [
            { role: "user", content: "Reply OK", timestamp: Date.now() },
          ],
        },
        { apiKey: key, signal: AbortSignal.timeout(30000), maxRetries: 0 },
      );
      if (
        answer.stopReason === "error" ||
        !answer.content.some((c) => c.type === "text" && c.text.trim())
      ) {
        const error = answer.errorMessage || "";
        if (/401|403|authentication|api.key/i.test(error))
          return "鉴权失败，请检查 API Key";
        if (/429|rate limit/i.test(error)) return "请求过多，请稍后重试";
        if (/model.*(not found|exist|available)/i.test(error))
          return "模型不可用";
        if (/40[045]|protocol|JSON/i.test(error) || !error)
          return "请检查地址、协议和模型 ID";
        return "验证失败，请检查网络和服务状态";
      }
    } catch {
      return "连接失败，请检查网络";
    }
    return this.commit([...this.list, { id: uid, key, config }], uid);
  }
}
