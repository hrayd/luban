import { useLayoutEffect, useRef } from "react";
import type { Line } from "../../packages/protocol/index.js";
import { Icon } from "./Icon.js";

export function available(line: Line) {
  return line.written !== undefined || !!line.diff;
}

// Pi encodes one source line number per row. Keep its numbering and gaps.
function Code({ line }: { line: Line }) {
  const write = line.written !== undefined;
  const text = line.written ?? line.diff;
  if (text === undefined || (!write && !text))
    return <small>没有可用差异</small>;
  if (!text) return <small>空文件</small>;
  return (
    <pre className="changes">
      {text.split("\n").map((raw, i) => {
        const match = !write && /^([ +\-]) *(\d+) (.*)$/.exec(raw);
        const sign = match ? match[1] : "";
        const number = write ? i + 1 : match ? match[2] : "";
        const code = match ? match[3] : raw;
        return (
          <span
            key={i}
            className={sign === "+" ? "added" : sign === "-" ? "removed" : ""}
          >
            <i aria-hidden="true">{number}</i>
            <i aria-hidden="true">{sign}</i>
            <code>{code + "\n"}</code>
          </span>
        );
      })}
    </pre>
  );
}

export function EditDialog({
  lines,
  open,
  close,
}: {
  lines: Line[];
  open: (path: string) => void;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const path = lines[0].file!;
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const change = dialog.querySelector<HTMLElement>(".added,.removed");
    if (lines.length === 1 && change)
      change.scrollIntoView({ block: "center" });
  }, []);
  return (
    <dialog
      ref={ref}
      className="editDialog"
      aria-label={path}
      onClose={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
    >
      <div className="editTitle">
        <div title={path}>
          <bdi>{path.slice(index + 1)}</bdi>
          {index > 0 && <small>{path.slice(0, index)}</small>}
        </div>
        <button
          aria-label="打开所在文件夹"
          title="打开所在文件夹"
          onClick={() => open(path)}
        >
          <Icon name="folder" />
        </button>
        <button
          aria-label="关闭"
          title="关闭"
          onClick={() => ref.current?.close()}
        >
          <Icon name="close" />
        </button>
      </div>
      <div className="editBody" tabIndex={0}>
        {lines.map((line, i) => (
          <section key={i}>
            {lines.length > 1 && (
              <h3>
                第 {i + 1} 次{line.tool === "write" ? "写入" : "编辑"}
              </h3>
            )}
            <Code line={line} />
          </section>
        ))}
      </div>
    </dialog>
  );
}
