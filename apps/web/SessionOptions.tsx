import { useEffect, useRef, useState } from "react";
import type { View } from "../../packages/protocol/index.js";
import { Icon } from "./Icon.js";

export function SessionOptions({
  view,
  disabled,
  canCompact,
  compact,
  openFolder,
  rename,
  remove,
}: {
  view: View;
  disabled: boolean;
  canCompact: boolean;
  compact: () => void;
  openFolder: () => void;
  rename: (title: string) => void;
  remove: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [action, setAction] = useState<"rename" | "delete">();
  const [title, setTitle] = useState("");
  const editing = action === "rename";
  useEffect(() => {
    if (!action) return;
    dialog.current?.showModal();
    dialog.current?.querySelector("input")?.select();
  }, [action]);
  return (
    <>
      <button
        className="sessionTrigger"
        aria-label="会话选项"
        popoverTarget="sessionMenu"
      >
        <Icon name="more" />
      </button>
      <div
        id="sessionMenu"
        ref={menu}
        className="choices sessionMenu"
        popover="auto"
      >
        <button
          disabled={disabled}
          onClick={() => {
            menu.current?.hidePopover();
            setTitle(view.title);
            setAction("rename");
          }}
        >
          <Icon name="rename" />
          重命名
        </button>
        <button
          title={view.cwd}
          disabled={disabled || view.unavailable}
          onClick={() => {
            menu.current?.hidePopover();
            openFolder();
          }}
        >
          <Icon name="folder" />
          打开工作目录
        </button>
        <button
          disabled={disabled || view.running || !canCompact}
          onClick={() => {
            menu.current?.hidePopover();
            compact();
          }}
        >
          <Icon name="compact" />
          压缩上下文
        </button>
        <hr />
        <button
          className="removeSession"
          disabled={disabled || view.running}
          title={view.running ? "请先停止当前任务" : undefined}
          onClick={() => {
            menu.current?.hidePopover();
            setAction("delete");
          }}
        >
          <Icon name="trash" />
          删除会话
        </button>
      </div>
      {action && (
        <dialog
          ref={dialog}
          aria-labelledby="sessionHeading"
          className="sessionDialog"
          onClose={() => setAction(undefined)}
        >
          <form
            method="dialog"
            onSubmit={(event) => {
              if (disabled || (editing ? !title.trim() : view.running)) {
                event.preventDefault();
                return;
              }
              if (editing) rename(title.trim());
              else remove();
            }}
          >
            <h2 id="sessionHeading">{editing ? "重命名会话" : "删除会话？"}</h2>
            {editing ? (
              <input
                aria-label="会话标题"
                maxLength={120}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            ) : (
              <p>
                将永久删除「{view.title}」的会话历史。工作目录中的文件会保留。
              </p>
            )}
            <div className="sessionActions">
              <button type="button" onClick={() => dialog.current?.close()}>
                取消
              </button>
              <button
                type="submit"
                className={editing ? "" : "confirmDelete"}
                disabled={disabled || (editing ? !title.trim() : view.running)}
              >
                {editing ? "保存" : "删除"}
              </button>
            </div>
          </form>
        </dialog>
      )}
    </>
  );
}
