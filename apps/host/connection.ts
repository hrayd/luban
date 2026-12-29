import { completeSimple, getModel } from "@earendil-works/pi-ai/compat";
import type { Connection } from "../../packages/protocol/index.js";
export const model = getModel("deepseek", "deepseek-flash")!;
const choices = [model, getModel("openai", "gpt-6-luna")!];
export type Builtin = (typeof choices)[number];
function describe(m: (typeof choices)[number]) {
  return {
    provider: m.provider === "openai" ? "OpenAI" : "DeepSeek",
    model: m.id,
    host: new URL(m.baseUrl).host,
  };
}
export class Link {
  private selected: (typeof choices)[number] = model;
  current() {
    return this.selected;
  }
  private persistent: boolean;
  constructor(
    private key: string,
    private save: (key: string) => Promise<boolean>,
  ) {
    if (key.startsWith("{")) {
      const saved = JSON.parse(key);
      const found = choices.find(
        (m) =>
          m.id === saved.model &&
          m.baseUrl === saved.baseUrl &&
          m.provider === saved.provider,
      );
      this.key = found ? saved.key : "";
      if (found) this.selected = found;
    }
    this.persistent = !!this.key;
  }
  status(): Connection {
    return {
      configured: !!this.key,
      persistent: this.persistent,
      ...describe(this.selected),
      choices: choices.map(describe),
    };
  }
  credential() {
    return this.key;
  }
  async test(key: string, id: string = this.selected.id) {
    const model = choices.find((m) => m.id === id);
    if (!model) return "模型不可用";
    if (typeof key !== "string" || !key.trim() || key.length > 4096)
      return "请输入 API Key";
    key = key.trim();
    try {
      const answer = await completeSimple(
        model,
        {
          messages: [
            { role: "user", content: "Reply OK", timestamp: Date.now() },
          ],
        },
        { apiKey: key, signal: AbortSignal.timeout(30000) },
      );
      if (
        answer.stopReason === "error" ||
        !answer.content.some((c) => c.type === "text" && c.text.trim())
      ) {
        const error = answer.errorMessage || "";
        if (/401|403|authentication|api key/i.test(error))
          return "鉴权失败，请检查 API Key";
        if (/429|rate limit/i.test(error)) return "请求过多，请稍后重试";
        if (/404|model not found/i.test(error)) return "模型不可用";
        return "验证失败，请检查网络和服务状态";
      }
    } catch {
      return "连接失败，请检查网络";
    }
    try {
      this.persistent = await this.save(
        JSON.stringify({
          provider: model.provider,
          model: model.id,
          baseUrl: model.baseUrl,
          key,
        }),
      );
    } catch {
      return "无法保存，请检查系统凭据保护和目录权限";
    }
    this.selected = model;
    this.key = key;
    return "";
  }
}
