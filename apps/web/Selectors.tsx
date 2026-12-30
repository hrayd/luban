import { projectName } from "./project-name.js";
import { useState, useId, useEffect, useRef, type ReactNode } from "react";
import type {
  Connection,
  Preset,
  ThinkingLevel,
} from "../../packages/protocol/index.js";
import { Icon } from "./Icon.js";

export const basename = (path: string) => path.split(/[\\/]/).at(-1) || path;
function Picker({
  kind,
  level,
  label,
  title,
  children,
  disabled,
  onClose,
  onClick,
}: {
  kind: "workspace" | "model";
  level?: string;
  label: string;
  title: string;
  children?: ReactNode;
  disabled?: boolean;
  onClose?: () => void;
  onClick?: () => void;
}) {
  const id = useId(),
    trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const close = () => document.getElementById(id)?.hidePopover();
    window.addEventListener("resize", close);
    return () => window.removeEventListener("resize", close);
  }, [id]);
  return (
    <>
      <button
        ref={trigger}
        className={kind}
        disabled={disabled}
        title={title}
        onClick={onClick}
        popoverTarget={children ? id : undefined}
      >
        {kind === "workspace" && <Icon name="folder" />}
        <span>{label}</span>
        {level && <small>{level}</small>}
        {!level && <Icon name="down" />}
      </button>
      {children && (
        <div
          id={id}
          popover="auto"
          className={kind === "workspace" ? "choices projectMenu" : "choices"}
          onToggle={(e) => {
            if (e.newState === "open")
              e.currentTarget.querySelector("input")?.focus();
            else onClose?.();
          }}
          aria-label={kind === "workspace" ? "工作区选项" : "模型选项"}
          onBeforeToggle={(e) => {
            if (e.newState !== "open") return;
            const r = trigger.current!.getBoundingClientRect(),
              box = e.currentTarget;
            const width = Math.min(330, innerWidth - 24);
            box.style.left =
              Math.max(
                12,
                Math.min(
                  innerWidth - width - 12,
                  kind === "workspace" ? r.left : r.right - width,
                ),
              ) + "px";
            box.style.bottom = innerHeight - r.top + 6 + "px";
            box.style.maxHeight = Math.max(80, r.top - 18) + "px";
          }}
          onClick={(e) => {
            if ((e.target as Element).closest("button:not([data-keep-open])"))
              e.currentTarget.hidePopover();
          }}
        >
          {children}
        </div>
      )}
    </>
  );
}
type Folder = { id: string; cwd: string };
export function Workspace({
  cwd,
  independent,
  bound,
  unavailable,
  projects,
  home,
  open,
  busy,
}: {
  cwd: string;
  independent: boolean;
  bound: boolean;
  unavailable?: boolean;
  projects: Folder[];
  home: (folder?: Folder) => void;
  open: () => void;
  busy: boolean;
}) {
  const [query, filter] = useState("");
  const matches = projects.filter((f) =>
    projectName(f.cwd, projects)
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  return (
    <div className="workspaceBar">
      <Picker
        kind="workspace"
        disabled={busy}
        label={
          unavailable
            ? "工作区不可用"
            : independent
              ? bound
                ? "不在项目中工作"
                : "选择项目"
              : projectName(cwd, projects)
        }
        title={cwd}
        onClose={() => filter("")}
      >
        {bound ? (
          <button disabled={unavailable} onClick={open}>
            <Icon name="folder" />
            打开工作目录
          </button>
        ) : (
          <>
            <label className="projectFilter">
              <Icon name="search" />
              <input
                type="search"
                aria-label="搜索项目"
                placeholder="搜索项目"
                value={query}
                onChange={(e) => filter(e.target.value)}
              />
            </label>
            <div className="projectList">
              {matches.map((f) => (
                <button
                  key={f.id}
                  title={f.cwd}
                  aria-pressed={!independent && cwd === f.cwd}
                  onClick={() => home(f)}
                >
                  <Icon name="folder" />
                  <span>{projectName(f.cwd, projects)}</span>
                  {!independent && cwd === f.cwd && <Icon name="check" />}
                </button>
              ))}
              {!matches.length && (
                <p>{projects.length ? "没有匹配的项目" : "暂无项目"}</p>
              )}
            </div>
            <button onClick={open}>
              <Icon name="plus" />
              新建项目
            </button>
            <button onClick={() => home()} aria-pressed={independent}>
              <Icon name="close" />
              <span>不在项目中工作</span>
              {independent && <Icon name="check" />}
            </button>
          </>
        )}
      </Picker>
    </div>
  );
}
function modelName(m: Preset, choices: Preset[]) {
  if (m.api)
    return m.group &&
      choices.some((other) => other.group === m.group && other.id !== m.id)
      ? m.provider + " · " + m.model
      : m.provider;
  return m.model
    .replace(/^deepseek-/, "DeepSeek ")
    .replace(/^gpt-/, "GPT-")
    .replace(
      /[- ](flash|luna|terra|sol|astra)$/i,
      (_, s) => " " + s[0].toUpperCase() + s.slice(1),
    );
}
const levelName = {
  off: "关闭",
  minimal: "最低",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "很高",
  max: "最高",
};
function Effort({
  model,
  name,
  busy,
  running,
  change,
  expand,
}: {
  model: Preset;
  name: string;
  busy: boolean;
  running: boolean;
  change: (level: ThinkingLevel | null) => void;
  expand: () => void;
}) {
  const levels = model.levels!;
  const [preview, show] = useState<number>();
  const dragging = useRef(false);
  const index = preview ?? levels.indexOf(model.thinking!);
  const label = levelName[levels[index]];
  function commit(value: number) {
    dragging.current = false;
    show(undefined);
    if (!busy && levels[value] !== model.thinking) change(levels[value]);
  }
  return (
    <div className="effort">
      <div className="effortTitle">
        <button
          className="effortModel"
          data-keep-open
          disabled={busy || running}
          aria-label="切换模型"
          title={model.model}
          onClick={expand}
        >
          <span>{name}</span>
          {!running && <Icon name="right" />}
        </button>
        <button
          data-keep-open
          aria-label="恢复默认推理等级"
          title="恢复默认推理等级"
          disabled={busy || !model.thinkingOverridden}
          onClick={() => change(null)}
        >
          <Icon name="reset" />
        </button>
      </div>
      <div className="effortTrack">
        <div aria-hidden="true" className="effortMarks">
          <div style={{ width: (index / (levels.length - 1)) * 100 + "%" }} />
          {levels.map((level, i) => (
            <span key={level} className={i === index ? "selected" : undefined}>
              {levelName[level]}
            </span>
          ))}
        </div>
        <input
          type="range"
          min={0}
          max={levels.length - 1}
          step={1}
          value={index}
          aria-label="推理等级"
          aria-valuetext={label}
          aria-disabled={busy}
          title="按模型保存，下次发送生效。较高等级可能增加等待时间和费用。"
          onPointerDown={(e) => {
            if (busy) {
              e.preventDefault();
              return;
            }
            dragging.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onChange={(e) => {
            if (!busy) {
              const value = e.currentTarget.valueAsNumber;
              if (dragging.current) show(value);
              else commit(value);
            }
          }}
          onPointerUp={(e) => {
            if (dragging.current) commit(e.currentTarget.valueAsNumber);
          }}
          onLostPointerCapture={() => {
            dragging.current = false;
            show(undefined);
          }}
        />
      </div>
      {running && <p>下次发送生效，本轮保持不变</p>}
    </div>
  );
}
export function ModelPicker({
  info,
  selected,
  reselect,
  busy,
  running,
  change,
  select,
  settings,
}: {
  info: Connection;
  selected?: Preset;
  reselect: boolean;
  busy: boolean;
  running: boolean;
  change: (level: ThinkingLevel | null) => void;
  select: (id: string) => void;
  settings: (add: boolean) => void;
}) {
  const [list, expand] = useState(false);
  const adjustable = selected?.thinking && (selected.levels?.length ?? 0) > 1;
  const name = selected
    ? modelName(selected, info.choices)
    : reselect
      ? "重选连接"
      : "连接模型";
  const status = info.persistent ? "已保存" : "仅本次";
  const duplicate = (m: Preset) =>
    info.choices.some(
      (other) =>
        other.id !== m.id &&
        modelName(other, info.choices) === modelName(m, info.choices),
    );
  return (
    <div className={"modelSlot" + (selected ? "" : " unconfigured")}>
      <Picker
        kind="model"
        level={adjustable ? levelName[selected.thinking!] : undefined}
        onClose={() => expand(false)}
        label={
          name +
          (selected && duplicate(selected)
            ? " · " + selected.id?.slice(0, 6)
            : "")
        }
        title={
          selected
            ? [selected.provider, selected.model, selected.host, status].join(
                " · ",
              )
            : name
        }
        disabled={busy || (running && !adjustable)}
        onClick={!info.choices.length ? () => settings(true) : undefined}
      >
        {adjustable && (!list || running) ? (
          <Effort
            key={selected.id}
            model={selected}
            name={name}
            busy={busy}
            running={running}
            change={change}
            expand={() => expand(true)}
          />
        ) : info.choices.length > 0 ? (
          <>
            <p>
              {status}
              {selected?.api && " · 当前推理等级由服务端决定"}
            </p>
            {info.choices.map((m) => (
              <button
                key={m.id}
                aria-pressed={m.id === selected?.id}
                onClick={() => select(m.id!)}
              >
                <span>
                  {modelName(m, info.choices)}
                  {duplicate(m) && " · " + m.id?.slice(0, 6)}
                  {m.id === info.id && " · 默认"}
                  <small>
                    {m.provider} · {m.model} · {m.host}
                  </small>
                </span>
                {selected?.id === m.id && <Icon name="check" />}
              </button>
            ))}
            <hr />
            <button onClick={() => settings(true)}>
              <Icon name="plus" />
              添加模型服务
            </button>
            <button onClick={() => settings(false)}>
              <Icon name="settings" />
              管理模型
            </button>
          </>
        ) : null}
      </Picker>
    </div>
  );
}
