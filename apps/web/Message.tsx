import { useState } from "react";
import { EditDialog, available } from "./Difference.js";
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
  index?: number;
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
  const [selection, inspect] = useState<Line[]>();
  const rows: React.ReactNode[] = [];
  let request: Line | undefined;
  let steps: React.ReactNode[] = [];
  let position = 0;
  let writes: Line[] = [];
  let review: Line["review"];
  function flush() {
    const folded = request?.completed;
    const process = folded ? steps : rows;
    for (const command of review?.commands ?? []) {
      if (!command.anchor)
        process.push(
          <div className="projectNote" key={"command-" + process.length}>
            {command.command} · {command.result}
          </div>,
        );
    }
    if (steps.length)
      rows.splice(
        position,
        0,
        <TurnActions
          key={"actions-" + position}
          label={elapsed(request?.elapsedMs)}
          steps={steps}
          writes={writes}
          open={open}
          inspect={inspect}
        />,
      );
    const warnings = review?.warnings.filter(
      (w) => w !== "含原有修改" && w !== "Git 状态不可用",
    );
    if (review?.note || warnings?.length)
      rows.push(
        <div className="projectNote" key={"note-" + position}>
          {[review?.note, ...(warnings ?? [])].filter(Boolean).join(" · ")}
        </div>,
      );
    steps = [];
    writes = [];
    review = undefined;
  }
  for (const [i, line] of lines.entries()) {
    if (line.role === "你") {
      flush();
      request = line;
      position = rows.length + 1;
    }
    const fold = request?.completed && (line.tool || line.commentary);
    const direct =
      line.file &&
      line.role === "工具结果" &&
      (line.tool === "edit" || line.tool === "write");
    const content = direct ? (
      <div className="operation" key={i}>
        {available(line) ? (
          <button className="editLink" onClick={() => inspect([line])}>
            {labels[line.tool!]} · {line.file}
            <Icon name="right" />
          </button>
        ) : (
          <>
            <span>
              {labels[line.tool!]} · {line.file}
            </span>
            <Locate path={line.file!} open={open} />
          </>
        )}
      </div>
    ) : line.tool ? (
      <ToolDetails key={i} line={line} />
    ) : (
      <Content
        key={i}
        index={i}
        line={line}
        open={open}
        blocked={blocked}
        openAttachment={openAttachment}
        restore={restore && (() => restore(line))}
      />
    );
    if (fold) steps.push(content);
    else rows.push(content);
    if (line.review) review = line.review;
    if (direct && fold) writes.push(line);
    if (!direct && line.tool?.startsWith("office_") && line.file)
      rows.push(<Content key={"file-" + i} line={line} open={open} />);
  }
  flush();
  return (
    <>
      {rows}
      {selection && (
        <EditDialog
          lines={selection}
          open={open}
          close={() => inspect(undefined)}
        />
      )}
    </>
  );
}

function Locate({ path, open }: { path: string; open: Props["open"] }) {
  return (
    <button
      className="locate"
      title="打开所在文件夹"
      aria-label={"定位文件 " + path}
      onClick={() => open(path)}
    >
      <Icon name="folder" />
    </button>
  );
}

function TurnActions({
  label,
  steps,
  writes,
  open,
  inspect,
}: {
  label: string;
  steps: React.ReactNode[];
  writes: Line[];
  open: Props["open"];
  inspect: (lines: Line[]) => void;
}) {
  const [process, showProcess] = useState(false);
  const [list, showList] = useState(false);
  const files = new Map<string, Line[]>();
  for (const line of writes) {
    const path = line.file!;
    if (!files.has(path)) files.set(path, []);
    files.get(path)!.push(line);
  }
  return (
    <>
      <div className="turnActions">
        <button aria-expanded={process} onClick={() => showProcess(!process)}>
          {label}
          <Icon name={process ? "down" : "right"} />
        </button>
        {!!files.size && (
          <button aria-expanded={list} onClick={() => showList(!list)}>
            编辑了 {files.size} 个文件
            <Icon name={list ? "down" : "right"} />
          </button>
        )}
      </div>
      {list && (
        <div className="fileList">
          {[...files].map(([path, lines]) => {
            const index = Math.max(
              path.lastIndexOf("/"),
              path.lastIndexOf("\\"),
            );
            const name = (
              <>
                <Icon name="file" />
                <bdi>{path.slice(index + 1)}</bdi>
                <span>{index > 0 && path.slice(0, index)}</span>
              </>
            );
            return (
              <div className="fileRow" key={path}>
                {lines.some(available) ? (
                  <button
                    className="fileLabel"
                    title={path}
                    onClick={() => inspect(lines)}
                  >
                    {name}
                  </button>
                ) : (
                  <div className="fileLabel" title={path}>
                    {name}
                  </div>
                )}
                <Locate path={path} open={open} />
              </div>
            );
          })}
        </div>
      )}
      {process && <div className="process">{steps}</div>}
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
function Content({
  line: m,
  index,
  open,
  restore,
  blocked,
  openAttachment,
}: Props) {
  if (m.tool && m.file)
    return (
      <div className="result">
        <span>
          <Icon name="file" />
          已另存　{m.file}
        </span>
        <button onClick={() => open(m.file!)}>打开所在文件夹</button>
      </div>
    );
  if (m.role === "你")
    return (
      <div data-turn={index}>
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
      </div>
    );
  return (
    <div className="line markdown" data-reply={index}>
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
