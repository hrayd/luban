import { Difference } from "./Difference.js";
import { Icon } from "./Icon.js";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import type { Line, LineAttachment } from "../../packages/protocol/index.js";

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
type Props = {
  line: Line;
  restore?: () => void;
  blocked?: boolean;
  open: (path: string) => void;
  openAttachment?: (attachment: LineAttachment) => void;
};

// 消息区只读材料卡：与输入框同款，无移除按钮；文档在前、图片在后。
function AttachmentCards({
  attachments,
  openAttachment,
}: {
  attachments: LineAttachment[];
  openAttachment?: (attachment: LineAttachment) => void;
}) {
  if (!attachments.length) return null;
  const pictures = attachments.filter((a) => a.kind === "image").length;
  let count = 0;
  return (
    <div className="messageAttachments">
      {attachments.map((a, i) => {
        const image = a.kind === "image";
        const name = !image
          ? a.name
          : pictures > 1
            ? "图片" + ++count + (a.mimeType === "image/png" ? ".png" : ".jpg")
            : "图片" + (a.mimeType === "image/png" ? ".png" : ".jpg");
        return (
          <div className="attachment" key={i}>
            <button
              className="preview"
              aria-label={"打开 " + name}
              title={name}
              disabled={!openAttachment}
              onClick={() => openAttachment?.(a)}
            >
              {image ? (
                <img
                  className="picture"
                  alt=""
                  src={`data:${a.mimeType};base64,${a.data}`}
                />
              ) : (
                <b>{name.split(".").pop()?.toUpperCase()}</b>
              )}
              <span className="filename">
                <Icon name={image ? "image" : "file"} />
                <span>{name}</span>
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
}

function jump(id: string, diff = false) {
  const target = document.getElementById((diff ? "diff-" : "tool-") + id);
  if (!target) return;
  const details =
    target instanceof HTMLDetailsElement
      ? target
      : target.querySelector("details");
  const process = target.closest<HTMLDetailsElement>("details.process");
  if (process) process.open = true;
  if (details) details.open = true;
  details?.querySelector("summary")?.focus({ preventScroll: true });
  target.scrollIntoView({ block: "center" });
}

function elapsed(ms?: number) {
  if (ms === undefined) return "执行过程";
  const seconds = Math.floor(ms / 1000);
  if (!seconds) return "用时不足 1 秒";
  const minutes = Math.floor(seconds / 60);
  return minutes
    ? `用时 ${minutes} 分钟 ${seconds % 60} 秒`
    : `用时 ${seconds} 秒`;
}

export function Messages({
  lines,
  open,
  blocked,
  restore,
  openAttachment,
}: {
  lines: Line[];
  open: Props["open"];
  blocked: boolean;
  restore?: (line: Line) => void;
  openAttachment?: (attachment: LineAttachment) => void;
}) {
  const rows: React.ReactNode[] = [];
  let request: Line | undefined;
  let steps: React.ReactNode[] = [];
  let position = 0;
  function flush() {
    if (!steps.length) return;
    rows.splice(
      position,
      0,
      <details className="process" key={"process-" + position}>
        <summary>{elapsed(request?.elapsedMs)}</summary>
        <div>{steps}</div>
      </details>,
    );
    steps = [];
  }
  for (const [i, line] of lines.entries()) {
    if (line.role === "你") {
      flush();
      request = line;
      position = rows.length + 1;
    }
    const fold = request?.completed && (line.tool || line.commentary);
    const content = line.tool ? (
      <ToolDetails key={i} line={line} />
    ) : (
      <Content
        key={i}
        line={line}
        open={open}
        blocked={blocked}
        openAttachment={openAttachment}
        restore={restore && (() => restore(line))}
      />
    );
    if (fold) steps.push(content);
    else rows.push(content);
    if (line.tool && (line.file || line.diff))
      rows.push(<Content key={"file-" + i} line={line} open={open} />);
    if (line.review)
      rows.push(
        <Review key={"review-" + i} review={line.review} open={open} />,
      );
  }
  flush();
  return <>{rows}</>;
}

function Review({
  review,
  open,
}: {
  review: NonNullable<Line["review"]>;
  open: Props["open"];
}) {
  return (
    <>
      {review.note && <div className="projectNote">{review.note}</div>}
      {review.summary && (
        <details className="runReview">
          <summary>
            {review.summary}
            {review.warnings.length > 0 && (
              <small>{review.warnings.join(" · ")}</small>
            )}
          </summary>
          {review.details?.map((text) => (
            <small key={text}>{text}</small>
          ))}
          {review.files.map((f) => (
            <div key={f.path}>
              <bdi>{f.path}</bdi>
              <span>
                {[...new Set(f.actions)]
                  .map(
                    (a) =>
                      a + " " + f.actions.filter((x) => x === a).length + " 次",
                  )
                  .join(" · ")}{" "}
                {f.status}
              </span>
              {f.diffs.map((id, i) => (
                <button key={id} onClick={() => jump(id, true)}>
                  差异 {i + 1}
                </button>
              ))}
              {!f.deleted && (
                <button onClick={() => open(f.path)}>定位文件</button>
              )}
            </div>
          ))}
          {review.commands.map((c, i) => (
            <div key={i}>
              <code>{c.command}</code>
              <span>{c.result}</span>
              {c.anchor && (
                <button onClick={() => jump(c.anchor!)}>查看输出</button>
              )}
            </div>
          ))}
        </details>
      )}
    </>
  );
}
function ToolDetails({ line: m }: { line: Line }) {
  if (!m.tool) return null;
  return (
    <>
      <details className="tool" id={m.anchor && "tool-" + m.anchor}>
        <summary>
          {m.role === "工具结果"
            ? (labels[m.tool] ?? m.tool)
            : m.role + " · " + m.tool}
          {(m.file || m.input) && (
            <>
              {" · "}
              <span>{m.file || m.input}</span>
            </>
          )}
          {m.exit !== undefined ? " · 退出码 " + m.exit : ""}
          {m.truncated ? " · 输出已截断" : ""}
        </summary>
        <pre>{m.text}</pre>
      </details>
    </>
  );
}
function Content({ line: m, open, restore, blocked, openAttachment }: Props) {
  if (m.tool)
    return (
      <>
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
          <Difference value={m.diff} anchor={m.anchor} />
        ) : m.file && m.tool === "edit" ? (
          <small>没有可用差异，请打开文件核对。</small>
        ) : null}
      </>
    );
  if (m.role === "你")
    return (
      <>
        {m.text && <pre className="line me">{m.text}</pre>}
        <AttachmentCards
          attachments={m.attachments ?? []}
          openAttachment={openAttachment}
        />
        {m.outcome && (
          <div className="outcome">
            {m.outcome}
            {restore && (
              <button disabled={blocked} onClick={restore}>
                恢复到输入框
              </button>
            )}
            {blocked && restore && <small>请先处理当前草稿</small>}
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
