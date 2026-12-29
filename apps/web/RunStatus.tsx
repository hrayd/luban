import { useState, useEffect } from "react";
import type { View } from "../../packages/protocol/index.js";
export function RunStatus({ view: v }: { view: View }) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (!v.running) return;
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [v.running]);
  if (v.pending) return null;
  const last = v.messages.findLast((m) => m.role === "你");
  if (!v.running) {
    if (
      v.error ||
      v.interrupted ||
      last?.outcome ||
      v.messages.at(-1)?.role !== "Luban"
    )
      return null;
    return <div className="runStatus">本轮已结束</div>;
  }
  const activity = v.stopping
    ? "正在停止"
    : v.compacting
      ? "正在压缩上下文"
      : v.activity || "等待模型响应";
  return (
    <div className="runStatus" role="status">
      <span title={activity}>{activity}</span>
      {v.startedAt && (
        <time>
          已用 {Math.max(0, Math.floor((now - v.startedAt) / 1000))} 秒
        </time>
      )}
    </div>
  );
}
