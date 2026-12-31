import { SessionTitle } from "./SessionTitle.js";
import { projectName } from "./project-name.js";
import { useMemo, useState } from "react";
import type { Entry, State } from "../../packages/protocol/index.js";
import { Icon } from "./Icon.js";

type Sessions = {
  active?: string;
  select: (id: string) => void;
  history: Entry[];
};

function Rows({
  history,
  active,
  select,
  initial,
}: Sessions & { initial: number }) {
  const [limit, setLimit] = useState(initial);
  return (
    <>
      {history.slice(0, limit).map((h) => (
        <button
          key={h.id}
          className="sessionRow"
          aria-current={active === h.id ? "page" : undefined}
          title={h.title}
          onClick={() => select(h.id)}
        >
          {h.status && <small>{h.status}</small>}
          <span className="sessionName"><SessionTitle entry={h} /></span>
          {h.running && (
            <span className="sessionSpinner" role="img" aria-label="运行中">
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={3}
                strokeLinecap="round"
              >
                <path d="M12 3a9 9 0 1 0 9 9" />
              </svg>
            </span>
          )}
        </button>
      ))}
      {history.length > limit && (
        <button className="showMore" onClick={() => setLimit((n) => n + 10)}>
          展开更多
        </button>
      )}
    </>
  );
}

function Project({
  folder: f,
  label,
  busy,
  start,
  reveal,
  remove,
  ...sessions
}: Sessions & {
  label: string;
  folder: State["projects"][number];
  busy: boolean;
  start: () => void;
  reveal: () => void;
  remove: () => void;
}) {
  const [expanded, setExpanded] = useState(true);
  return (
    <div className="projectGroup">
      <div className="recent">
        <button
          className="recentName"
          title={f.cwd}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <Icon name="folder" />
          <Icon name="down" />
          <span>{label}</span>
        </button>
        <button
          className="recentAction"
          title="项目选项"
          aria-label={label + " 的项目选项"}
          disabled={busy}
          popoverTarget={"project-" + f.id}
        >
          <Icon name="more" />
        </button>
        <button
          className="recentAction"
          title="新建会话"
          aria-label={"在 " + label + " 中新建会话"}
          disabled={busy}
          onClick={start}
        >
          <Icon name="edit" />
        </button>
        <div
          id={"project-" + f.id}
          className="choices recentMenu"
          popover="auto"
          onClick={(e) => {
            if ((e.target as Element).closest("button"))
              e.currentTarget.hidePopover();
          }}
        >
          <button disabled={busy} onClick={reveal}>
            <Icon name="folder" /> 打开工作目录
          </button>
          <hr />
          <button
            disabled={busy}
            title="仅移除快捷入口，保留文件和会话历史"
            onClick={remove}
          >
            <Icon name="close" /> 移除项目
          </button>
        </div>
      </div>

      <div className="projectSessions" hidden={!expanded}>
        <Rows {...sessions} initial={5} />
      </div>
    </div>
  );
}

export function SessionList({
  projects,
  history,
  active,
  busy,
  select,
  start,
  reveal,
  remove,
}: Sessions & {
  projects: State["projects"];
  busy: boolean;
  start: (f: State["projects"][number]) => void;
  reveal: (id: string) => void;
  remove: (id: string) => void;
}) {
  // The host puts the most recently started session first.
  const grouped = useMemo(() => {
    const groups = new Map<string, Entry[]>();
    for (const entry of history) {
      const group = groups.get(entry.cwd);
      if (group) group.push(entry);
      else groups.set(entry.cwd, [entry]);
    }
    return groups;
  }, [history]);
  return (
    <div className="sessionList">
      <details open>
        <summary>
          项目
          <Icon name="down" />
        </summary>
        {projects.map((f) => (
          <Project
            key={f.id}
            folder={f}
            label={projectName(f.cwd, projects)}
            history={grouped.get(f.cwd) ?? []}
            active={active}
            select={select}
            busy={busy}
            start={() => start(f)}
            reveal={() => reveal(f.id)}
            remove={() => remove(f.id)}
          />
        ))}
        {!projects.length && <p>暂无项目</p>}
      </details>
      <details open>
        <summary>
          最近
          <Icon name="down" />
        </summary>
        <nav aria-label="最近会话">
          <Rows
            initial={10}
            history={history}
            active={active}
            select={select}
          />
          {!history.length && <p>暂无会话</p>}
        </nav>
      </details>
    </div>
  );
}
