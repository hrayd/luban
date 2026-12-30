import {
  useState,
  useRef,
  Fragment,
  useLayoutEffect,
  type ReactNode,
  type RefObject,
  type ComponentProps,
} from "react";
import type {
  State,
  ComposerMode,
  View,
} from "../../packages/protocol/index.js";
import { request } from "./client.js";
import { useReferences } from "./useReferences.js";
import { Icon } from "./Icon.js";

type Menu = {
  kind: "/" | "@" | "models" | "permissions";
  start: number;
  end: number;
  virtual?: boolean;
  query: string;
};
type Row = {
  label: string;
  hint: string;
  icon: ComponentProps<typeof Icon>["name"];
  choose: () => void;
  disabled?: boolean;
  group?: string;
  browse?: () => void;
};
export function CommandInput({
  editor,
  state,
  cwd,
  project,
  value,
  change,
  mode,
  update,
  busy,
  disabled,
  compact,
  model,
  select,
  settings,
  file,
  paste,
  send,
  skills,
  workspace,
  children,
}: {
  editor: RefObject<HTMLTextAreaElement | null>;
  state: State;
  cwd: string;
  project?: string;
  value: string;
  change: (s: string) => void;
  mode: ComposerMode;
  update: (mode: ComposerMode) => void;
  busy: boolean;
  disabled: boolean;
  compact?: () => void;
  model?: string;
  select: (id: string) => void;
  settings: () => void;
  file: () => void;
  paste: (files: File[]) => void;
  send: () => void;
  skills: { name: string; description: string }[];
  workspace: ReactNode;
  children: ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null),
    dialog = useRef<HTMLDialogElement>(null);
  const [menu, show] = useState<Menu>(),
    [index, highlight] = useState(0),
    [visible, reveal] = useState(100),
    [error, report] = useState(""),
    [loading, wait] = useState(false);
  const running = state.view?.running;
  const kind = menu?.kind;
  const query = menu?.query.toLowerCase() ?? "";
  const refs = useReferences(
    kind === "@" ? menu?.query : undefined,
    state.view?.id,
    project,
    state.parent,
  );
  function browse(prefix: string) {
    if (!menu) return;
    const text = "@" + prefix;
    const end = menu.start + text.length;
    change(value.slice(0, menu.start) + text + value.slice(menu.end));
    open({ ...menu, query: prefix, end });
    position(end);
  }
  function up() {
    browse(
      refs.prefix.slice(
        0,
        refs.prefix.lastIndexOf("/", refs.prefix.length - 2) + 1,
      ),
    );
  }
  function open(next?: Menu) {
    reveal(100);
    show(next);
    highlight(0);
    report("");
  }
  const pendingCaret = useRef<number | undefined>(undefined);
  function position(caret: number) {
    pendingCaret.current = caret;
  }
  useLayoutEffect(() => {
    const caret = pendingCaret.current;
    pendingCaret.current = undefined;
    if (caret === undefined || dialog.current?.open) return;
    editor.current?.focus();
    editor.current?.setSelectionRange(caret, caret);
  });
  function insert(text = "", next?: Menu["kind"]) {
    if (!menu) return;
    const caret = menu.start + text.length;
    change(value.slice(0, menu.start) + text + value.slice(menu.end));
    open(
      next ? { kind: next, start: caret, end: caret, query: "" } : undefined,
    );
    position(caret);
  }
  function virtual(kind: Menu["kind"]) {
    const field = editor.current!;
    field.focus();
    field.setSelectionRange(field.selectionStart, field.selectionStart);
    open({
      kind,
      virtual: true,
      start: field.selectionStart,
      end: field.selectionStart,
      query: "",
    });
  }
  function goal() {
    const field = dialog.current!.querySelector("input")!;
    field.value = mode.goal ?? "";
    dialog.current!.showModal();
    field.select();
  }
  async function quote(id: string) {
    wait(true);
    try {
      const view: View = (await request("/state?id=" + encodeURIComponent(id)))
        .view;
      if (!editor.current) return;
      if (!view || view.cwd !== cwd) throw Error();
      const body = view.messages
        .filter((m) => m.role === "你" || m.role === "Luban")
        .map((m) => m.role + "：" + m.text)
        .join("\n");
      if (!body) {
        report("对话中没有可引用的文字");
        return;
      }
      insert(
        "【引用对话：" +
          view.title +
          "】\n" +
          body.replace(/^/gm, "> ") +
          "\n【引用结束】\n",
      );
    } catch {
      report("无法读取对话，请重新选择");
    } finally {
      wait(false);
    }
  }
  const rows: Row[] = [];
  function add(row: Row) {
    if ((row.label + " " + row.hint).toLowerCase().includes(query))
      rows.push(row);
  }
  if (kind === "/") {
    add({
      label: "添加材料",
      hint: "/file · 选择文件",
      icon: "file",
      disabled: disabled || running,
      choose: () => {
        insert();
        file();
      },
    });
    add({
      label: "设置目标",
      hint: "/goal",
      disabled: running,
      icon: "edit",
      choose: () => {
        insert();
        goal();
      },
    });
    add({
      label: mode.plan ? "退出 Plan 模式" : "进入 Plan 模式",
      hint: "/plan · 计划",
      disabled: running,
      icon: "menu",
      choose: () => {
        insert();
        update({ ...mode, plan: !mode.plan });
      },
    });
    add({
      label: "手动压缩",
      hint: "/compact · 上下文",
      icon: "compact",
      disabled: !compact,
      choose: () => {
        insert();
        compact?.();
      },
    });
    add({
      label: "切换模型",
      hint: "/model",
      icon: "models",
      disabled: running,
      choose: () => insert("", "models"),
    });
    add({
      label: "切换权限",
      hint: "/permissions",
      disabled: running,
      icon: "check",
      choose: () => insert("", "permissions"),
    });
    if (!running)
      for (const skill of skills)
        add({
          label: skill.name,
          hint: "技能 · " + skill.description,
          icon: "skills",
          choose: () => {
            const prefix = "/skill:" + skill.name + " ";
            change(
              prefix +
                (value.slice(0, menu!.start) + value.slice(menu!.end)).replace(
                  /^\/skill:\S+\s*/,
                  "",
                ),
            );
            open();
            position(prefix.length);
          },
        });
  } else if (kind === "permissions") {
    for (const [permission, label, hint] of [
      ["standard", "标准", "危险操作仍需审查"],
      ["read", "只读", "读取和搜索"],
      ["none", "关闭工具", "仅对话"],
    ] as const)
      add({
        label,
        hint,
        icon:
          (mode.permission ?? "standard") === permission ? "check" : "folder",
        choose: () => {
          insert();
          update({ ...mode, permission });
        },
      });
  } else if (kind === "models") {
    for (const m of state.connection.choices)
      add({
        label: m.model,
        hint: m.provider + " · " + m.host,
        icon: m.id === model ? "check" : "models",
        choose: () => {
          insert();
          select(m.id!);
        },
      });
    add({
      label: "添加模型服务",
      hint: "设置",
      icon: "plus",
      choose: () => {
        insert();
        settings();
      },
    });
  } else if (kind === "@") {
    function addFiles(items: typeof refs.items, group: string) {
      for (const { path, directory } of items) {
        const slash = path.lastIndexOf("/") + 1;
        const full = path + (directory ? "/" : "");
        rows.push({
          group,
          label: full.slice(slash),
          hint: slash > refs.prefix.length ? path.slice(0, slash) : "",
          icon: directory ? "folder" : "file",
          browse: directory ? () => browse(full) : undefined,
          choose: () => insert("@" + JSON.stringify(full) + " "),
        });
      }
    }
    addFiles(refs.items, "文件与文件夹");
    if (!refs.prefix)
      for (const h of state.history)
        if (
          h.cwd === cwd &&
          h.id !== state.view?.id &&
          h.title.normalize().toLowerCase().includes(refs.keyword)
        )
          rows.push({
            group: "对话",
            label: h.title,
            hint: "引用文字",
            icon: "chat",
            choose: () => void quote(h.id),
          });
    addFiles(refs.descendants, "子目录中的匹配");
  }
  const choices = rows.filter((r) => !r.disabled);
  const active = choices[index % choices.length];
  const selectedIndex = active ? rows.indexOf(active) : -1;
  const shown =
    kind === "@" ? rows.slice(0, Math.max(visible, selectedIndex + 1)) : rows;
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    if (menu && editor.current)
      el.style.maxHeight =
        Math.max(
          65,
          Math.min(
            320,
            editor.current.closest(".composer")!.getBoundingClientRect().top -
              20,
          ),
        ) + "px";
    if (menu && !el.matches(":popover-open")) el.showPopover();
    if (!menu && el.matches(":popover-open")) el.hidePopover();
    if (index === 0) el.scrollTop = 0;
    else
      el.querySelector('[aria-selected="true"]')?.scrollIntoView({
        block: "nearest",
      });
  }, [menu, index, selectedIndex]);
  return (
    <>
      {(mode.plan ||
        mode.goal ||
        (mode.permission && mode.permission !== "standard")) && (
        <div className="modeTags">
          {mode.plan && (
            <button
              disabled={running}
              onClick={() => update({ ...mode, plan: false })}
            >
              Plan ×
            </button>
          )}
          {mode.permission && mode.permission !== "standard" && (
            <button disabled={running} onClick={() => virtual("permissions")}>
              {mode.permission === "read" ? "只读" : "关闭工具"}
            </button>
          )}
          {mode.goal && (
            <button disabled={running} title={mode.goal} onClick={goal}>
              目标 · {mode.goal}
            </button>
          )}
        </div>
      )}
      <dialog
        className="sessionDialog"
        ref={dialog}
        onClose={() => editor.current?.focus()}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            update({
              ...mode,
              goal: dialog.current!.querySelector("input")!.value.trim(),
            });
            dialog.current!.close();
          }}
        >
          <h2>设置目标</h2>
          <input
            aria-label="会话目标"
            maxLength={1000}
            placeholder="本端会话目标，留空清除"
          />
          <div>
            <button type="button" onClick={() => dialog.current!.close()}>
              取消
            </button>
            <button className="primary" type="submit">
              保存
            </button>
          </div>
        </form>
      </dialog>
      <div
        className={"commandList" + (kind === "@" ? " referenceList" : "")}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (
            el.scrollTop + el.clientHeight >= el.scrollHeight - 100 &&
            visible < rows.length
          )
            reveal((n) => n + 100);
        }}
        popover="manual"
        role="listbox"
        id="commands"
        ref={list}
        onMouseDown={(e) => e.preventDefault()}
      >
        {kind === "@" && (
          <div className="referenceHead">
            {refs.prefix && (
              <button type="button" aria-label="返回上一级" onClick={up}>
                <Icon name="back" />
              </button>
            )}
            <span title={cwd}>{refs.prefix || cwd.split(/[\\/]/).at(-1)}</span>
            {refs.prefix && !refs.failed && !refs.reading && (
              <button
                type="button"
                onClick={() => insert("@" + JSON.stringify(refs.prefix) + " ")}
              >
                引用此文件夹
              </button>
            )}
          </div>
        )}
        {shown.map((row, i) => (
          <Fragment key={i}>
            {row.group && row.group !== rows[i - 1]?.group && (
              <div className="referenceGroup">{row.group}</div>
            )}
            <button
              type="button"
              id={"command-" + i}
              role="option"
              tabIndex={-1}
              aria-selected={row === active}
              disabled={row.disabled || loading}
              onClick={row.browse ?? row.choose}
              title={
                row.browse
                  ? "进入文件夹 · 空格引用文件夹"
                  : row.label + (row.hint ? " · " + row.hint : "")
              }
            >
              <Icon name={row.icon} />
              <span>{row.label}</span>
              <small>
                {row.hint}
                {row.browse && <Icon name="right" />}
              </small>
            </button>
          </Fragment>
        ))}
        {error ? (
          <p>{error}</p>
        ) : loading ? (
          <p>正在引用…</p>
        ) : kind === "@" ? (
          <>
            {refs.failed ? (
              <p>目录不存在或无法读取</p>
            ) : refs.reading ? (
              <p>正在读取目录…</p>
            ) : refs.empty && !refs.prefix && !project && !state.view ? (
              <p>默认项目暂无文件，请在输入框上方选择项目。</p>
            ) : refs.empty ? (
              <p>此目录为空</p>
            ) : refs.searchFailed ? (
              <p>子目录查找失败</p>
            ) : refs.searching ? (
              <p>正在查找子目录…</p>
            ) : !rows.length ? (
              <p>没有匹配项</p>
            ) : null}
          </>
        ) : !rows.length ? (
          <p>没有匹配项</p>
        ) : null}
      </div>
      <textarea
        ref={editor}
        aria-controls={menu ? "commands" : undefined}
        aria-activedescendant={active ? "command-" + selectedIndex : undefined}
        onBlur={() => {
          if (!loading) open();
        }}
        onClick={() => open()}
        onKeyDown={(e) => {
          if (
            e.nativeEvent.isComposing ||
            e.nativeEvent.keyCode === 229 ||
            e.shiftKey
          )
            return;
          if (menu) {
            if (e.key === "Escape") {
              if (menu.virtual || kind === "models" || kind === "permissions")
                insert();
              e.preventDefault();
              open();
              return;
            }
            if (kind === "@" && !loading) {
              if (
                (e.key === "ArrowRight" || e.key === "Tab") &&
                active?.browse
              ) {
                e.preventDefault();
                active.browse();
                return;
              }
              if (e.key === "ArrowLeft" && refs.prefix) {
                e.preventDefault();
                up();
                return;
              }
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (choices.length)
                highlight(
                  (index + (e.key === "ArrowDown" ? 1 : -1) + choices.length) %
                    choices.length,
                );
              return;
            }
            if (e.key === "Enter" || e.key === " ") {
              if (active || e.key === "Enter") {
                e.preventDefault();
                if (!e.repeat && !loading) active?.choose();
                return;
              }
              open();
              return;
            }
            if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key))
              open();
          }
          if (e.key === "Enter" && !running) {
            e.preventDefault();
            if (!e.repeat) send();
          }
        }}
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files);
          if (files.length) {
            e.preventDefault();
            paste(files);
          }
        }}
        readOnly={loading}
        disabled={busy}
        placeholder="输入要求或粘贴材料…"
        value={value}
        onChange={(e) => {
          const text = e.target.value,
            end = e.target.selectionStart,
            before = text.slice(0, end);
          change(text);
          if (
            menu &&
            menu.kind !== "/" &&
            menu.kind !== "@" &&
            end >= menu.start &&
            !/\s/.test(before.slice(menu.start))
          ) {
            open({ ...menu, end, query: before.slice(menu.start) });
            return;
          }
          // An expanded directory can contain whitespace or another @.
          if (
            kind === "@" &&
            menu &&
            refs.prefix &&
            before.slice(menu.start + 1).startsWith(refs.prefix) &&
            /[@＠]/.test(before[menu.start]) &&
            !/\s/.test(before.slice(menu.start + 1 + refs.prefix.length))
          ) {
            open({ ...menu, end, query: before.slice(menu.start + 1) });
            return;
          }
          const match =
            /(?:^|[\s\p{Script=Han}，。！？：、（])([@＠][^\s@＠]*|\/[^\s/@＠]*)$/u.exec(
              before,
            );
          if (match) {
            open({
              kind: match[1][0] === "/" ? "/" : "@",
              start: end - match[1].length,
              end,
              query: match[1].slice(1),
            });
            return;
          }
          if (
            menu?.virtual &&
            end >= menu.start &&
            !/\s/.test(before.slice(menu.start))
          )
            open({ ...menu, end, query: before.slice(menu.start) });
          else open();
        }}
      />
      <div className="toolbar">
        <button
          disabled={disabled || loading}
          className="materialTrigger"
          aria-label="材料与指令"
          aria-haspopup="listbox"
          aria-controls="commands"
          aria-expanded={!!menu}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => (menu ? open() : virtual("/"))}
        >
          <Icon name="plus" />
          <span className="materialHint" aria-hidden="true">
            材料与指令 <kbd>/</kbd>
          </span>
        </button>
        {workspace}
        {children}
      </div>
    </>
  );
}
