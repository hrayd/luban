import { useState, useEffect } from "react";
import type { View } from "../../packages/protocol/index.js";
export function RunStatus({ view: v }: { view: View }) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (!v.running) return;
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [v.running]);
  if (v.pending || !v.running) return null;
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
