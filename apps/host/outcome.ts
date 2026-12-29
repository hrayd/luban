// Keep upstream text out of state, diagnostics and persisted metadata.
export const failures = {
  proxy: "系统代理配置不可用，请检查代理类型和连接。",
  network: "网络连接失败，请检查网络或系统代理后重试。",
  auth: "认证或权限不足，请检查密钥和模型访问权限。",
  quota: "服务额度不足，请检查可用额度。",
  rate: "请求受限，请稍后重试或检查服务限制。",
  service: "模型服务暂时异常，请稍后重试。",
  capability: "模型或输入能力不可用，请核对模型与材料类型。",
  unknown: "模型请求失败，原因未知。请核对服务状态后手动重试。",
};
export type Failure = keyof typeof failures;
export function failure(message = ""): Failure {
  if (/系统代理|proxy authentication|\b407\b/i.test(message)) return "proxy";
  if (
    /insufficient_quota|exceeded your current quota|insufficient balance|余额不足/i.test(
      message,
    )
  )
    return "quota";
  if (
    /\b40[13]\b|invalid.api.key|unauthorized|permission.denied/i.test(message)
  )
    return "auth";
  if (/\b429\b|rate.limit/i.test(message)) return "rate";
  if (
    /model.not.found|does not support|unsupported.{0,20}(image|tool|model)|model.{0,40}not supported/i.test(
      message,
    )
  )
    return "capability";
  if (/\b5\d\d\b|service unavailable/i.test(message)) return "service";
  if (
    /fetch failed|connection (error|failed|refused)|network|timed? ?out|ECONN|ENOTFOUND|TLS|certificate/i.test(
      message,
    )
  )
    return "network";
  return "unknown";
}
