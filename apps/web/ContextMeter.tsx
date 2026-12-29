import type { View } from "../../packages/protocol/index.js";

export function ContextMeter({
  view,
  offline,
}: {
  view: View;
  offline: boolean;
}) {
  const { context, window: limit, total, cost } = view.usage ?? {};
  const ratio = context != null && limit ? Math.min(1, context / limit) : null;
  const percent = ratio == null ? null : Math.round(ratio * 100);
  const count = (n?: number) => n?.toLocaleString("zh-CN") ?? "未知";
  return (
    <div className="contextMeter">
      <button
        type="button"
        aria-label="上下文用量"
        aria-describedby="contextDetails"
        onClick={(e) => e.currentTarget.focus()}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.currentTarget.blur();
        }}
      >
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <circle
            cx="8"
            cy="8"
            r="6"
            opacity={ratio == null ? 0.5 : 0.22}
            strokeDasharray={ratio == null ? "2.3 1.47" : undefined}
          />
          {ratio != null && (
            <circle
              cx="8"
              cy="8"
              r="6"
              pathLength="100"
              strokeDasharray={ratio * 100 + " 100"}
              transform="rotate(-90 8 8)"
            />
          )}
        </svg>
      </button>
      <div role="tooltip" id="contextDetails">
        <div className="meterHeading">
          上下文窗口
          {percent != null && <b>{percent}% 已用</b>}
        </div>
        {percent != null && (
          <div className="meterTrack">
            <i style={{ width: percent + "%" }} />
          </div>
        )}
        <div className="meterCaption">
          <span>
            {context != null && limit
              ? count(context) + " / " + count(limit) + " Token"
              : context != null
                ? "已用 " + count(context) + " Token"
                : limit
                  ? "容量 " + count(limit) + " Token"
                  : "暂无上下文用量数据"}
          </span>
          {percent != null && <span>剩余 {100 - percent}%</span>}
        </div>
        {(total != null || cost != null) && (
          <dl>
            <dt>累计用量</dt>
            <dd>{total == null ? "暂无数据" : count(total) + " Token"}</dd>
            <dt>预估费用</dt>
            <dd>{cost ? "$" + Number(cost.toPrecision(3)) : "暂无数据"}</dd>
          </dl>
        )}
        {view.running && (
          <div className="meterStatus">
            {offline
              ? "正在核对运行状态…"
              : view.pending
                ? "等待确认"
                : view.activity || "正在准备…"}
          </div>
        )}
      </div>
    </div>
  );
}
