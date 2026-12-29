import { Difference } from "./Difference.js";
import { Icon } from "./Icon.js";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import type { Line } from "../../packages/protocol/index.js";

const labels: Record<string, string> = {
  read: "已读取",
  office_read: "已读取办公文件",
  office_write: "已另存",
  edit: "已编辑",
  write: "已写入",
  find: "已查找",
  grep: "已搜索",
  ls: "已列出",
  bash: "已运行",
  powershell: "已运行",
};
export function Message({
  line: m,
  open,
  restore,
  blocked,
}: {
  line: Line;
  restore?: () => void;
  blocked?: boolean;
  open: (path: string) => void;
}) {
  if (m.tool)
    return (
      <>
        {m.decision && (
          <div className="decision" role="status">
            {m.decision}
          </div>
        )}
        <details className="tool">
          <summary>
            {m.file
              ? "操作详情"
              : m.role === "工具结果"
                ? (labels[m.tool] ?? m.tool)
                : m.role + " · " + m.tool}
            {!m.file && m.input && (
              <>
                {" · "}
                <span>{m.input}</span>
              </>
            )}
            {m.exit !== undefined ? " · 退出码 " + m.exit : ""}
            {m.truncated ? " · 输出已截断" : ""}
          </summary>
          <pre>{m.text}</pre>
        </details>
        {m.file && (
          <div className="result">
            <span>
              <Icon name="file" />
              {m.tool === "edit" ? "已编辑" : "已写入"}　{m.file}
            </span>
            <button onClick={() => open(m.file!)}>打开所在文件夹</button>
          </div>
        )}
        {m.diff ? (
          <Difference value={m.diff} />
        ) : m.file && m.tool === "edit" ? (
          <small>没有可用差异，请打开文件核对。</small>
        ) : null}
      </>
    );
  if (m.role === "你")
    return (
      <>
        <pre className="line me">{m.text}</pre>
        {m.outcome && (
          <div className="outcome">
            {m.outcome}
            {restore && (
              <button disabled={blocked} onClick={restore}>
                恢复到输入框
              </button>
            )}
            {blocked && restore && <small>请先处理当前草稿</small>}
            {m.image && <small>请重新选择图片</small>}
          </div>
        )}
      </>
    );
  return (
    <div className="line markdown">
      <Markdown
        skipHtml
        remarkPlugins={[gfm]}
        components={{
          img: ({ alt }) => <span>{alt || "图片未加载"}</span>,
          a: ({ children }) => <span>{children}</span>,
        }}
      >
        {m.text}
      </Markdown>
    </div>
  );
}
