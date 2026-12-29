import type { ModelOption } from "../../packages/protocol/index.js";
import { Notice } from "./folders.js";

export function validModelId(id: unknown): id is string {
  return (
    typeof id === "string" &&
    id.length > 0 &&
    id.length <= 180 &&
    !/[?#\\\s\x00-\x1f]/.test(id) &&
    !id.split("/").some((part) => !part || part === "." || part === "..")
  );
}

function option(raw: unknown, google: boolean): ModelOption | undefined {
  if (!raw || typeof raw !== "object") return;
  const m = raw as Record<string, unknown>;
  const id =
    google && typeof m.name === "string"
      ? m.name.replace(/^models\//, "")
      : m.id;
  if (!validModelId(id) || m.active === false || m.deprecated === true) return;
  if (
    Array.isArray(m.supportedGenerationMethods) &&
    !m.supportedGenerationMethods.includes("generateContent")
  )
    return;
  const arch = m.architecture as Record<string, unknown> | undefined;
  const out = m.output_modalities ?? arch?.output_modalities;
  const input = m.input_modalities ?? arch?.input_modalities;
  if (Array.isArray(out) && !out.includes("text")) return;
  if (Array.isArray(input) && !input.includes("text")) return;
  if (
    /(?:^|[-_/.])(?:embeddings?|embeddinggemma|rerank(?:er)?|moderation|whisper|tts|transcribe|dall-e|imagen|veo|sora|realtime|audio|image|speech|asr)(?:[-_/.]|$)/i.test(
      id,
    )
  )
    return;
  const limit = (n: unknown) =>
    typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= 100000000
      ? n
      : undefined;
  return {
    id,
    vision: Array.isArray(input) ? input.includes("image") : undefined,
    context: limit(m.context_window ?? m.context_length ?? m.inputTokenLimit),
    output: limit(m.max_output_tokens ?? m.outputTokenLimit),
  };
}

export async function discover(
  target: { api: string; baseUrl: string },
  key: string,
) {
  const google = target.api === "google-generative-ai";
  const anthropic = target.api === "anthropic-messages";
  const root = target.baseUrl.replace(/\/$/, "");
  const version =
    (anthropic || target.api === "mistral-conversations") &&
    !root.endsWith("/v1")
      ? "/v1"
      : "";
  const url = new URL(root + version + "/models");
  const headers = new Headers({ Accept: "application/json" });
  if (google) headers.set("x-goog-api-key", key);
  else if (anthropic) {
    headers.set("x-api-key", key);
    headers.set("anthropic-version", "2023-06-01");
  } else headers.set("Authorization", "Bearer " + key);
  const result = new Map<string, ModelOption>();
  const signal = AbortSignal.timeout(20000);
  const seen = new Set<string>();
  try {
    for (let page = 0; page < 50; page++) {
      const res = await fetch(url.href, { headers, signal, redirect: "error" });
      if ([401, 403].includes(res.status))
        throw new Notice("鉴权失败，请检查 API Key 和模型列表权限。");
      if (res.status === 429) throw new Notice("请求过多，请稍后重试。");
      if (!res.ok)
        throw new Notice("无法获取模型列表，请检查地址或手动添加模型 ID。");
      const data = await res.json();
      const rows = Array.isArray(data) ? data : (data.data ?? data.models);
      if (!Array.isArray(rows))
        throw new Notice("服务商未返回模型列表，请手动添加模型 ID。");
      for (const raw of rows) {
        const m = option(raw, google);
        if (
          m &&
          !result.has(m.id) &&
          m.id !== key &&
          (key.length < 8 || !m.id.includes(key))
        )
          result.set(m.id, m);
      }
      const cursor = google
        ? data.nextPageToken
        : data.has_more
          ? (data.last_id ?? rows.at(-1)?.id)
          : undefined;
      if (!cursor && !data.has_more) return [...result.values()];
      if (typeof cursor !== "string" || !cursor || seen.has(cursor)) break;
      seen.add(cursor);
      url.searchParams.set(
        google ? "pageToken" : anthropic ? "after_id" : "after",
        cursor,
      );
    }
    throw new Notice("模型列表分页异常，请重试或手动添加模型 ID。");
  } catch (e) {
    if (e instanceof Notice) throw e;
    throw new Notice("无法获取模型列表，请检查网络或手动添加模型 ID。");
  }
}
