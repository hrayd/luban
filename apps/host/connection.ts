import { inspectCertificate, transport } from "./trust.js";
import { discover, validModelId } from "./discovery.js";
import { Notice } from "./folders.js";
import { randomUUID } from "node:crypto";
import {
  clampThinkingLevel,
  getSupportedThinkingLevels,
  getModel,
  getModels,
  getProviders,
} from "@earendil-works/pi-ai/compat";
import type { Model, Api } from "@earendil-works/pi-ai";
import type {
  Connection,
  Config,
  ModelOption,
  Preset,
  ThinkingLevel,
} from "../../packages/protocol/index.js";
export function noRedirect(fetcher: typeof fetch): typeof fetch {
  return (url, init) => fetcher(url, { ...init, redirect: "error" });
}
export type Builtin = Model<Api>;
// Pi 1.12 exports the clamp but not the SDK default from its package root.
// Read the same constant as createAgentSession, without loading user settings.
const { DEFAULT_THINKING_LEVEL }: { DEFAULT_THINKING_LEVEL: ThinkingLevel } =
  await import(
    new URL(
      "./core/defaults.js",
      import.meta.resolve("@earendil-works/pi-coding-agent"),
    ).href
  );
export function piDefault(model: Builtin) {
  return clampThinkingLevel(model, DEFAULT_THINKING_LEVEL);
}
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
function template(provider: string) {
  const all = catalog.filter((m) => m.provider === provider);
  return all.find((m) => m.api === "openai-completions") ?? all[0];
}
export const providers = [...new Set(catalog.map((m) => m.provider))].map(
  (source) => {
    const { provider, host } = describe(template(source)!);
    return { source, provider, host };
  },
);
type Destination = Partial<Config>;
type BoundConfig = Config & {
  thinking?: ThinkingLevel;
  dynamic?: boolean;
  context?: number;
  output?: number;
};
type Saved = { id: string; group: string; key: string; config: BoundConfig };
type Account = {
  id: string;
  key: string;
  models: Pick<Saved, "id" | "config">[];
};
function resolve(c: BoundConfig): Builtin | undefined {
  if (!c.api) {
    const known = catalog.find(
      (m) =>
        m.provider === c.provider &&
        m.id === c.model &&
        m.baseUrl === c.baseUrl,
    );
    if (known)
      return {
        ...known,
        input:
          c.vision === undefined
            ? known.input
            : c.vision
              ? ["text", "image"]
              : ["text"],
        contextWindow: c.context ?? known.contextWindow,
        maxTokens: c.output ?? known.maxTokens,
      };
    const base = template(c.provider);
    if (
      !c.dynamic ||
      !base ||
      base.baseUrl !== c.baseUrl ||
      !validModelId(c.model)
    )
      return;
    return {
      provider: c.provider,
      api: base.api,
      baseUrl: c.baseUrl,
      id: c.model,
      name: c.model,
      reasoning: false,
      input: c.vision ? ["text", "image"] : ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: c.context ?? 128000,
      maxTokens: c.output ?? 8192,
    };
  }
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
    (c.pin !== undefined &&
      (url.protocol !== "https:" ||
        typeof c.pin !== "string" ||
        !/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(c.pin))) ||
    url.username ||
    url.password ||
    /[?#{}]/.test(c.baseUrl) ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        (c.allowHttp === true ||
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
    )
  )
    return;
  const baseUrl = url.href.replace(/\/$/, "");
  return {
    provider: c.provider,
    id: c.model,
    name: c.name,
    baseUrl,
    // OpenAI Responses otherwise normalizes optional parameters into required ones.
    // Pi sends explicit strict:false when the endpoint accepts the strict field.
    ...(c.api === "openai-responses" && baseUrl === "https://api.openai.com/v1"
      ? { compat: { supportsStrictMode: true } }
      : {}),
    api: c.api,
    input: c.vision === false ? ["text"] : ["text", "image"],
    reasoning: false,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: c.context ?? 128000,
    maxTokens: c.output ?? 8192,
  };
}
import { failures, type Failure } from "./outcome.js";
export class Link {
  private results = new Map<
    Saved,
    { error?: Failure; tools: boolean; image: boolean }
  >();
  get lastRequest() {
    const last = [...this.results.values()].at(-1);
    return last?.error ? failures[last.error] : last ? "成功" : undefined;
  }
  observe(id: string) {
    const saved = this.find(id);
    return (error?: Failure, tools = false, image = false) => {
      if (!saved || !this.list.includes(saved)) return;
      const prev = this.results.get(saved);
      this.results.delete(saved);
      this.results.set(saved, {
        error,
        tools: tools || !!prev?.tools,
        image: image || !!prev?.image,
      });
    };
  }
  private list: Saved[] = [];
  private selected = "";
  private persistent = false;
  warning = "";
  constructor(
    raw: string,
    private save: (key: string) => Promise<boolean>,
  ) {
    if (!raw) return;
    try {
      this.restore(raw);
    } catch {
      this.list = [];
      this.selected = "";
      this.warning =
        "模型配置不兼容，已停止保存。请退出后使用兼容版本或恢复有效备份。";
    }
  }
  private restore(raw: string) {
    const parsed =
      raw.trimStart().startsWith("{") || raw.trimStart().startsWith("[")
        ? JSON.parse(raw)
        : {
            key: raw,
            model: model.id,
            provider: model.provider,
            baseUrl: model.baseUrl,
          };
    if (
      Array.isArray(parsed) ||
      "version" in parsed ||
      "schemaVersion" in parsed
    )
      throw Error();
    const { key, ...legacy } = parsed;
    const saved: Saved[] = parsed.accounts
      ? parsed.accounts.flatMap((account: Account) =>
          account.models.map((m) => ({
            ...m,
            group: account.id,
            key: account.key,
          })),
        )
      : (parsed.connections ?? [{ id: "original", key, config: legacy }]).map(
          (s: Saved) => {
            const { key: ignored, ...config } = s.config as BoundConfig & {
              key?: string;
            };
            return { ...s, config, group: s.id };
          },
        );
    if (
      !saved.every(
        (s) =>
          typeof s.id === "string" &&
          s.id &&
          typeof s.group === "string" &&
          s.group &&
          typeof s.key === "string" &&
          s.key &&
          resolve(s.config),
      ) ||
      new Set(saved.map((s) => s.id)).size !== saved.length ||
      (parsed.selected && !saved.some((s) => s.id === parsed.selected))
    )
      throw Error();
    this.list = saved;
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
  thinkingOverride(id: string) {
    const level = this.find(id)?.config.thinking;
    return level && getSupportedThinkingLevels(this.current(id)).includes(level)
      ? level
      : undefined;
  }
  async setThinking(id: string, level?: ThinkingLevel | null) {
    const saved = id && this.find(id);
    if (!saved) return "连接已移除";
    const levels = getSupportedThinkingLevels(this.current(id));
    if (
      levels.length < 2 ||
      (level !== null && (!level || !levels.includes(level)))
    )
      return "该模型不支持所选推理等级";
    return this.commit(this.list, this.selected, {
      saved,
      level: level ?? undefined,
    });
  }
  credential(id = this.selected) {
    return this.find(id)?.key ?? "";
  }
  status(): Connection {
    const choices = this.list.map((saved) => {
      const { id, group, config: c } = saved,
        last = this.results.get(saved),
        selected = resolve(c)!,
        preset = describe(selected),
        levels = getSupportedThinkingLevels(selected),
        override =
          c.thinking && levels.includes(c.thinking) ? c.thinking : undefined;
      return {
        lastRequest: last?.error
          ? failures[last.error]
          : last
            ? "成功"
            : undefined,
        usedTools: last?.tools,
        usedImage: last?.image,
        ...preset,
        levels,
        thinking: override ?? piDefault(selected),
        thinkingOverridden: override !== undefined,
        id,
        group,
        provider: c.name || preset.provider,
        tools: c.tools,
        api: c.api,
        ...(c.api
          ? {
              pin: c.pin,
              allowHttp: c.allowHttp,
              secure: selected.baseUrl.startsWith("https:"),
            }
          : {}),
        vision: c.api ? c.vision : preset.vision,
      };
    });
    return {
      ...(choices.find((s) => s.id === this.selected) ?? describe(model)),
      choices,
      configured: !!this.credential(),
      persistent: this.persistent,
    };
  }
  private async commit(
    list: Saved[],
    selected: string,
    change?: { saved: Saved; level?: ThinkingLevel },
  ) {
    if (this.warning) return this.warning;
    try {
      const accounts = new Map<string, Account>();
      for (const { id, group, key, config } of list) {
        if (!accounts.has(group))
          accounts.set(group, { id: group, key, models: [] });
        accounts.get(group)!.models.push({
          id,
          config:
            change?.saved.id === id
              ? { ...config, thinking: change.level }
              : config,
        });
      }
      const persistent = await this.save(
        JSON.stringify({ accounts: [...accounts.values()], selected }),
      );
      if (!persistent && this.persistent && list.length <= this.list.length)
        return "系统凭据保护不可用，原连接未更改";
      // Keep in-flight observers bound to this account. Runs already captured their level.
      if (change) change.saved.config.thinking = change.level;
      this.persistent = persistent;
      for (const saved of this.results.keys())
        if (!list.includes(saved)) this.results.delete(saved);
      this.list = list;
      this.selected = selected;
      return "";
    } catch {
      return "无法保存，请检查系统凭据保护和目录权限";
    }
  }
  members(id: string) {
    const group = this.find(id)?.group;
    return this.list.filter((s) => s.group === group);
  }
  async updatePin(id: string, pin: string, inUse: (id: string) => boolean) {
    const saved = this.find(id);
    if (
      !saved?.config.api ||
      !saved.config.baseUrl.trim().toLowerCase().startsWith("https:") ||
      typeof pin !== "string" ||
      !pin
    )
      return "证书信任配置无效，请重新确认。";
    if (this.members(id).some((m) => inUse(m.id)))
      return "请先停止此连接正在执行的任务，再更改证书信任";
    const list = this.list.map((m) =>
      m.group === saved.group
        ? { ...m, config: this.destination({ pin }, m, m.group) }
        : m,
    );
    return this.commit(list, this.selected);
  }
  async manage(id: string, remove: boolean) {
    const account = this.find(id);
    if (!account) return "连接已移除";
    const list = this.list.filter((s) => !remove || s.group !== account.group);
    return this.commit(
      list,
      !remove
        ? id
        : list.some((s) => s.id === this.selected)
          ? this.selected
          : "",
    );
  }
  private destination(
    input: Destination | undefined,
    existing: Saved | undefined,
    group: string,
  ) {
    if (existing) {
      if (!existing.config.api || input?.pin === undefined)
        return existing.config;
      const edited = {
        ...existing.config,
        pin: input.pin === "" ? undefined : input.pin,
      };
      if (!resolve(edited)) throw new Notice("证书信任配置无效，请重新确认。");
      return edited;
    }
    if (input?.api) {
      const { api, name, baseUrl, vision, tools } = input;
      if (!name || typeof baseUrl !== "string" || !baseUrl)
        throw new Notice("请检查名称、协议和地址");
      const c = {
        provider: "custom-" + group,
        pin: input.pin,
        allowHttp:
          (input.allowHttp === true && /^http:/i.test(baseUrl.trim())) ||
          undefined,
        api,
        name,
        baseUrl,
        vision,
        tools,
        model: "probe",
      };
      try {
        if (resolve(c)) return c;
      } catch {}
      throw new Notice("请检查名称、协议和地址，使用 HTTP 需显式允许");
    }
    const base = input?.provider && template(input.provider);
    if (!base) throw new Notice("服务商不可用");
    return { provider: base.provider, model: base.id, baseUrl: base.baseUrl };
  }
  private secret(key: string, existing?: Saved) {
    const value = existing?.key ?? key;
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.length > 4096 ||
      /[\r\n]/.test(value)
    )
      throw new Notice("请输入 API Key");
    return value.trim();
  }
  async certificate(config?: Destination, edit?: string) {
    const existing = edit ? this.find(edit) : undefined;
    if (edit && !existing) throw new Notice("连接已移除");
    const base = this.destination(config, existing, "probe");
    if (!base.api || new URL(base.baseUrl).protocol !== "https:")
      throw new Notice("请检查 HTTPS 地址");
    return inspectCertificate(new URL(base.baseUrl));
  }
  async models(key: string, config?: Destination, edit?: string) {
    const existing = edit ? this.find(edit) : undefined;
    if (edit && !existing) throw new Notice("连接已移除");
    const base = this.destination(config, existing, "probe");
    const target = base.api ? resolve(base)! : template(base.provider)!;
    const scope = {
      origin: new URL(target.baseUrl).origin,
      pin: base.pin,
      allowHttp: base.allowHttp,
      custom: !!base.api,
      error: undefined as string | undefined,
    };
    const rows = await transport
      .run(scope, () => discover(target, this.secret(key, existing)))
      .catch((e) => {
        if (scope.error) throw new Notice(scope.error);
        throw e;
      });
    return rows.map((m) => {
      const known =
        !base.api &&
        catalog.find((c) => c.provider === base.provider && c.id === m.id);
      return {
        ...m,
        vision: m.vision ?? (known ? known.input.includes("image") : undefined),
      };
    });
  }
  async configureOne(
    key: string,
    id: string = this.current().id,
    input?: Config,
  ) {
    const provider = catalog.find((m) => m.id === id)?.provider;
    if (!input && !provider) return "模型不可用";
    return this.configure(key, id, input ?? { provider }, [{ id }]);
  }
  async configure(
    key: string,
    id: string,
    input: Destination | undefined,
    models: ModelOption[],
    edit?: string,
    inUse?: (id: string) => boolean,
  ) {
    const existing = edit ? this.find(edit) : undefined;
    if (edit && !existing) return "连接已移除";
    if (
      !Array.isArray(models) ||
      !models.length ||
      models.some((m) => !validModelId(m?.id)) ||
      new Set(models.map((m) => m.id)).size !== models.length ||
      !models.some((m) => m.id === id)
    )
      return "请选择模型和默认模型";
    const group = existing?.group ?? randomUUID();
    let base: BoundConfig;
    try {
      key = this.secret(key, existing);
      base = this.destination(input, existing, group);
    } catch (e) {
      return e instanceof Notice ? e.message : "请检查连接配置";
    }
    const previous = existing ? this.members(existing.id) : [];
    if (
      existing &&
      existing.config.pin !== base.pin &&
      previous.some((s) => inUse?.(s.id))
    )
      return "请先停止此连接正在执行的任务，再更改证书信任";
    const unchanged = new Map(previous.map((s) => [s.config.model, s]));
    if (
      previous.some(
        (s) => !models.some((m) => m.id === s.config.model) && inUse?.(s.id),
      )
    )
      return "模型正在使用，请先停止对应任务";
    const next: Saved[] = [];
    for (const m of models) {
      const old = unchanged.get(m.id);
      const known =
        !base.api &&
        catalog.find((c) => c.provider === base.provider && c.id === m.id);
      const limit = (n?: number) =>
        n && Number.isSafeInteger(n) && n > 0 && n <= 100000000 ? n : undefined;
      const config: BoundConfig = {
        ...(old?.config ??
          (known
            ? { provider: known.provider, model: m.id, baseUrl: known.baseUrl }
            : { ...base, model: m.id, dynamic: !base.api })),
        pin: base.pin,
        vision: base.api
          ? base.vision
          : typeof m.vision === "boolean"
            ? m.vision
            : old?.config.vision,
        context: limit(m.context) ?? old?.config.context,
        output: limit(m.output) ?? old?.config.output,
      };
      if (!resolve(config)) return "模型不可用";
      next.push({ id: old?.id ?? randomUUID(), group, key, config });
    }
    return this.commit(
      [...this.list.filter((s) => s.group !== group), ...next],
      next.find((s) => s.config.model === id)!.id,
    );
  }
}
