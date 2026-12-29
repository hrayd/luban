import Markdown from "react-markdown";
import gfm from "remark-gfm";
import type { Line } from "../../packages/protocol/index.js";

export function Message({
  line: m,
  open,
}: {
  line: Line;
  open: (path: string) => void;
}) {
  if (m.tool)
    return (
      <>
        <details className="tool">
          <summary>
            {m.role === "工具结果" ? "✓" : m.role}　{m.tool} {m.input}
            {m.exit !== undefined ? " · 退出码 " + m.exit : ""}
            {m.truncated ? " · 输出已截断" : ""}
          </summary>
          <pre>{m.text}</pre>
        </details>
        {m.file && (
          <div className="result">
            <span>
              {m.tool === "edit" ? "已编辑" : "已写入"}　{m.file}
            </span>
            <button onClick={() => open(m.file!)}>打开所在文件夹</button>
          </div>
        )}
        {m.diff && (
          <details className="tool">
            <summary>查看差异</summary>
            <pre>{m.diff}</pre>
          </details>
        )}
      </>
    );
  if (m.role === "你") return <pre className="line me">{m.text}</pre>;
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
