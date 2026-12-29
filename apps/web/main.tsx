import { connect, request, subscribe } from "./client.js";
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
    if (n === seq) set({ state });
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
  const draftKey = state?.view?.id ?? "";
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
  async function act(url: string, data: object = {}) {
    wait(true);
    set({ error: "" });
    try {
      const result = await request("/" + url, { id: v?.id, ...data });
      if (url === "send") {
        type("");
        if (current === draftKey) select(result.id);
      } else await refresh();
    } catch (e) {
      set({ error: String(e) });
    } finally {
      wait(false);
    }
  }
  return (
    <main>
      <aside>
        <h1>
          <b>鲁</b> Luban
        </h1>
        <button
          className="start"
          onClick={() => {
            show(false);
            select("");
          }}
        >
          ＋　直接开始
        </button>
        <small>历史会话</small>
        <nav>
          {state.history.map((h) => (
            <button
              key={h.id}
              className={v?.id === h.id ? "active" : ""}
              onClick={() => {
                show(false);
                select(h.id);
              }}
            >
              {h.title}
            </button>
          ))}
        </nav>
        <button onClick={() => show(true)}>⚙　模型设置</button>
      </aside>
      <section>
        <header>
          {v?.title || "直接开始"}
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
        {error && <strong>{error}</strong>}
        {settings ? (
          <Settings
            info={c}
            close={() => {
              show(false);
              void refresh();
            }}
          />
        ) : (
          <>
            <article>
              {!v ? (
                <div className="intro">
                  <small>工作台</small>
                  <h2>今天想完成什么？</h2>
                  <p>粘贴会议笔记，整理成文件，或从左侧继续之前的工作。</p>
                  <p>
                    Luban
                    会直接修改工作目录中的文件，以你的系统账号执行命令。脚本可能访问其他文件或网络，请只处理可信项目。
                  </p>
                  {!c.configured && (
                    <button className="primary" onClick={() => show(true)}>
                      连接模型服务
                    </button>
                  )}
                </div>
              ) : (
                v.messages.map((m, i) => (
                  <div className="line" key={i}>
                    <small>{m.role}</small>
                    <pre>{m.text}</pre>
                  </div>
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
                  {p.reason}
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
              <div className="path">
                {v?.cwd || state.parent + " / 首次发送时创建独立目录"}{" "}
                {v && (
                  <button onClick={() => act("open")}>打开所在文件夹</button>
                )}
              </div>
              <div className="composer">
                <textarea
                  disabled={busy}
                  placeholder="输入要求或粘贴笔记…"
                  value={draft}
                  onChange={(e) => type(e.target.value)}
                />
                <div>
                  {c.provider} · {c.model} · {c.host}
                  {v?.running ? (
                    <button disabled={busy} onClick={() => act("stop")}>
                      停止
                    </button>
                  ) : (
                    <button
                      className="primary"
                      disabled={
                        busy || offline || current !== draftKey || !draft.trim()
                      }
                      onClick={() =>
                        c.configured
                          ? act("send", { text: draft, model: c.model })
                          : show(true)
                      }
                    >
                      {c.configured ? "发送" : "先连接模型"}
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
