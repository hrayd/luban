import { connect, request, subscribe } from "./client.js";
import { Message } from "./Message.js";
import { Settings } from "./Settings.js";
import { createRoot } from "react-dom/client";
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import type { State } from "../../packages/protocol/index.js";
import "./style.css";

const useDesk = create<{ state?: State; error: string; offline: boolean }>(
  () => ({ error: "", offline: false }),
);
const set = useDesk.setState;
let current = sessionStorage.current || "",
  seq = 0;
async function refresh() {
  const n = ++seq;
  try {
    const state = await request(
      "/state" + (current ? "?id=" + encodeURIComponent(current) : ""),
    );
    if (n === seq) {
      if (current && !state.view) {
        current = sessionStorage.current = "";
        set({ error: "原会话已移除或索引不可用。" });
      }
      set({ state });
    }
  } catch {
    set({ error: "读取失败，请刷新或从应用菜单重新打开。" });
  }
}
function select(id: string) {
  current = sessionStorage.current = id;
  set({ error: "" });
  void refresh();
}
function Desk() {
  const { state, error, offline } = useDesk();
  const [settings, show] = useState(false),
    [drafts, change] = useState<Record<string, string>>({}),
    [busy, wait] = useState(false);
  const [project, choose] = useState<{ id: string; cwd: string }>();
  const [owner, occupied] = useState<string>();
  const [prepared, prepare] = useState<{ id: string; cwd: string }>();
  const picker = useRef<HTMLInputElement>(null);
  const [filter, filterBy] = useState("");
  const options = useRef<HTMLDialogElement>(null);
  const [collapsed, collapse] = useState(false);
  const [theme, setTheme] = useState(
    () =>
      localStorage.theme ||
      (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
  );
  useEffect(() => {
    document.documentElement.dataset.theme = localStorage.theme = theme;
  }, [theme]);
  const draftKey = state?.view?.id ?? project?.id ?? "";
  const draft = drafts[draftKey] ?? "";
  function type(value: string) {
    change((old) => ({ ...old, [draftKey]: value }));
  }
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView();
  }, [state?.view?.messages.length, settings]);
  if (!state) return <h1>{error || "正在连接 Luban…"}</h1>;
  const { connection: c, view: v } = state,
    p = v?.pending;
  function home(folder?: { id: string; cwd: string }) {
    choose(folder);
    show(false);
    select("");
  }
  const folder = project ?? prepared;
  async function add(file: File) {
    wait(true);
    try {
      let text: string;
      try {
        text = new TextDecoder("utf-8", {
          fatal: true,
          ignoreBOM: true,
        }).decode(await file.arrayBuffer());
      } catch {
        throw Error("请添加 UTF-8 文本文件，或粘贴文字。");
      }
      const result = await request("/import", {
        id: v?.id,
        project: folder?.id,
        parent: state!.parent,
        name: file.name,
        text,
      });
      if (result.folder) prepare(result.folder);
      type(draft + (draft ? "\n" : "") + "材料：" + result.name + "\n");
      set({
        error:
          result.name !== file.name
            ? "已另存为 " + result.name + "，原件保留。"
            : "",
      });
    } catch (e) {
      occupied((e as { owner?: string }).owner);
      set({ error: String(e) });
    } finally {
      wait(false);
    }
  }
  async function act(url: string, data: object = {}) {
    wait(true);
    set({ error: "" });
    try {
      const result = await request("/" + url, { id: v?.id, ...data });
      if (
        url === "history" &&
        (data as { action: string }).action === "delete"
      ) {
        type("");
        home();
      } else if (url === "send") {
        if (!v && !project) prepare(undefined);
        type("");
        if (current === (v?.id ?? "")) select(result.id);
      } else if (
        url === "folder" &&
        result.id &&
        (data as { action: string }).action === "project"
      ) {
        home(result);
      } else await refresh();
    } catch (e) {
      occupied((e as { owner?: string }).owner);
      set({ error: String(e) });
    } finally {
      wait(false);
    }
  }
  return (
    <main className={collapsed ? "collapsed" : ""}>
      <aside>
        <h1>
          Luban{" "}
          <button aria-label="收起侧栏" onClick={() => collapse(true)}>
            ◧
          </button>
        </h1>
        <button onClick={() => home()}>＋　新建会话</button>
        <button
          disabled={busy}
          onClick={() => act("folder", { action: "project" })}
        >
          ▱　打开项目
        </button>
        {state.projects.length > 0 && (
          <details open>
            <summary>最近项目</summary>
            {state.projects.map((f) => (
              <div className="recent" key={f.id}>
                <button title={f.cwd} onClick={() => home(f)}>
                  {f.cwd.split(/[\\/]/).at(-1)}
                </button>
                <button
                  title="仅移除快捷入口，文件保留"
                  onClick={() => {
                    if (project?.id === f.id) choose(undefined);
                    void act("folder", { action: "remove", id: f.id });
                  }}
                >
                  ×
                </button>
              </div>
            ))}
          </details>
        )}
        <input
          type="search"
          aria-label="按标题筛选"
          placeholder="搜索会话"
          value={filter}
          onChange={(e) => filterBy(e.target.value)}
        />
        <nav>
          {state.history
            .filter((h) =>
              h.title.toLowerCase().includes(filter.trim().toLowerCase()),
            )
            .map((h) => (
              <button
                key={h.id}
                className={v?.id === h.id ? "active" : ""}
                onClick={() => {
                  show(false);
                  select(h.id);
                }}
              >
                {h.status && <small>{h.status}　</small>}
                {h.title}
              </button>
            ))}
        </nav>
        <button onClick={() => setTheme(theme === "light" ? "dark" : "light")}>
          {theme === "light" ? "☾　深色主题" : "☼　浅色主题"}
        </button>
        <button onClick={() => show(true)}>⚙　设置</button>
      </aside>
      <section>
        <header>
          {collapsed && (
            <button aria-label="展开侧栏" onClick={() => collapse(false)}>
              ◧
            </button>
          )}
          <span>{v?.title || "新建会话"}</span>
          {v && (
            <>
              <button
                aria-label="会话选项"
                onClick={() => options.current?.showModal()}
              >
                ···
              </button>
              <dialog ref={options} key={v.id}>
                <form
                  method="dialog"
                  onSubmit={(e) => {
                    const action = (
                      e.nativeEvent as SubmitEvent
                    ).submitter?.getAttribute("value");
                    if (action === "rename" || action === "delete")
                      void act("history", {
                        action,
                        title: new FormData(e.currentTarget).get("title"),
                      });
                  }}
                >
                  <label>
                    会话标题
                    <input
                      name="title"
                      maxLength={120}
                      defaultValue={v.title}
                    />
                  </label>
                  <button value="rename">重命名</button>
                  <p>
                    {v.running
                      ? "运行中，请先停止再删除。"
                      : "删除会话将移除历史，保留工作目录中的文件。"}
                  </p>
                  <button disabled={v.running || busy} value="delete">
                    删除会话
                  </button>
                  <button value="cancel">取消</button>
                </form>
              </dialog>
            </>
          )}
          <button onClick={() => show(true)}>
            {c.configured
              ? c.persistent
                ? "已验证 · 已保存"
                : "已验证 · 仅本次"
              : "连接模型"}
          </button>
        </header>
        {offline && (
          <strong>
            本机服务已断开，请从应用菜单重新打开。提交结果请核对历史。
          </strong>
        )}
        {state.warning && <strong>{state.warning}</strong>}
        {v?.unavailable && (
          <strong>
            原目录已变化，历史仍可查看。
            <button onClick={() => act("folder", { action: "relocate" })}>
              重新定位
            </button>
          </strong>
        )}
        {error && (
          <strong>
            {error}
            {owner && (
              <button onClick={() => select(owner)}>查看占用会话</button>
            )}
          </strong>
        )}
        {settings ? (
          <>
            <div className="prefs">
              默认位置　{state.parent}
              <button
                disabled={busy}
                onClick={() => act("folder", { action: "parent" })}
              >
                更改
              </button>
              <p>仅影响之后直接开始的新会话。</p>
            </div>
            <Settings
              info={c}
              close={() => {
                show(false);
                void refresh();
              }}
            />
          </>
        ) : (
          <>
            <article className={v ? "" : "home"}>
              {!v ? (
                <div className="intro">
                  <h2>今天想完成什么？</h2>
                  <p>
                    {project
                      ? "项目内的会话共享实际文件，分别保存对话。"
                      : "首次添加材料或发送时创建独立文件夹。"}
                  </p>
                  <p>
                    Luban
                    会直接修改工作目录中的文件，以你的系统账号执行命令。脚本可能访问其他文件或网络，请只处理可信项目。
                  </p>
                  {!c.configured && (
                    <button className="primary" onClick={() => show(true)}>
                      连接模型服务
                    </button>
                  )}
                  <div>
                    <button
                      className={!project ? "active" : ""}
                      onClick={() => home()}
                    >
                      直接开始
                    </button>
                    {project && (
                      <button className="active">
                        ✓ {project.cwd.split(/[\\/]/).at(-1)}
                      </button>
                    )}
                    <button
                      disabled={busy}
                      onClick={() => act("folder", { action: "project" })}
                    >
                      打开项目
                    </button>
                  </div>
                </div>
              ) : (
                v.messages.map((m, i) => (
                  <Message
                    line={m}
                    key={i}
                    open={(path) => act("open", { path })}
                  />
                ))
              )}
              {v?.interrupted && (
                <strong>上次运行中断，请核对文件后再继续。</strong>
              )}
              {v?.error && <strong>{v.error}</strong>}
              <div ref={end} />
            </article>
            <footer>
              {p && (
                <div className="review">
                  <b>等待确认 · 仅本次操作</b>
                  <p>{p.reason} 操作可能无法撤销。</p>
                  <p>{v?.cwd}</p>
                  <pre>{p.command}</pre>
                  <button
                    onClick={() => act("decide", { request: p.id, yes: true })}
                  >
                    允许一次
                  </button>
                  <button
                    onClick={() => act("decide", { request: p.id, yes: false })}
                  >
                    拒绝
                  </button>
                </div>
              )}
              {v && (
                <button disabled={v.unavailable} onClick={() => act("open")}>
                  打开工作目录
                </button>
              )}
              {v?.running && <span>{v.activity || "正在准备…"}</span>}
              <div className="composer">
                <textarea
                  disabled={busy}
                  placeholder="输入要求或粘贴笔记…"
                  value={draft}
                  onChange={(e) => type(e.target.value)}
                />
                <div>
                  <input
                    hidden
                    ref={picker}
                    type="file"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) void add(f);
                    }}
                  />
                  {!v?.running && (
                    <button
                      disabled={busy || offline || v?.unavailable}
                      aria-label="添加材料"
                      title="复制 UTF-8 文本材料，重名时另存"
                      onClick={() => picker.current?.click()}
                    >
                      ＋
                    </button>
                  )}
                  <span className="path">
                    {v?.cwd ??
                      folder?.cwd ??
                      state.parent + " / 待创建独立目录"}
                  </span>
                  <button onClick={() => show(true)}>
                    {c.provider} · {c.model} · {c.host} ⌄
                  </button>
                  {v?.running ? (
                    <button disabled={busy} onClick={() => act("stop")}>
                      停止
                    </button>
                  ) : (
                    <button
                      className="primary"
                      aria-label={c.configured ? "发送" : "先连接模型"}
                      disabled={
                        busy ||
                        offline ||
                        v?.unavailable ||
                        current !== (v?.id ?? "") ||
                        !draft.trim()
                      }
                      onClick={() =>
                        c.configured
                          ? act("send", {
                              text: draft,
                              model: c.model,
                              project: v ? undefined : folder?.id,
                              parent: state.parent,
                            })
                          : show(true)
                      }
                    >
                      {c.configured ? "↑" : "先连接模型"}
                    </button>
                  )}
                </div>
              </div>
              <p>
                输入、相关对话、文件内容和命令输出可能发送到此服务，请遵守团队规定。
              </p>
            </footer>
          </>
        )}
      </section>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Desk />);
connect()
  .then(() => subscribe(refresh))
  .catch(() =>
    set({ offline: true, error: "连接失效，请从应用菜单重新打开。" }),
  );
