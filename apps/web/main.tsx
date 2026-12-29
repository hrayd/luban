import { defaultFolder as preview } from "../default-folder.js";
import { connect, request, subscribe } from "./client.js";
import { basename, Workspace, ModelPicker } from "./Selectors.js";
import { SessionList } from "./SessionList.js";
import { SessionOptions } from "./SessionOptions.js";
import { ContextMeter } from "./ContextMeter.js";
import { Icon } from "./Icon.js";
import { Message } from "./Message.js";
import { Settings } from "./Settings.js";
import { createRoot } from "react-dom/client";
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import type { Picture, State } from "../../packages/protocol/index.js";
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
  const [settings, show] = useState<boolean | "add">(false),
    [drafts, change] = useState<Record<string, string>>({}),
    [busy, wait] = useState(false);
  const [project, choose] = useState<{ id: string; cwd: string }>();
  const [owner, occupied] = useState<string>();
  const [prepared, prepare] = useState<{ id: string; cwd: string }>();
  const sendButton = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [collapsed, collapse] = useState(
    () => matchMedia("(max-width: 680px)").matches,
  );
  useEffect(() => {
    const narrow = matchMedia("(max-width: 680px)");
    function resize() {
      collapse(narrow.matches);
    }
    narrow.addEventListener("change", resize);
    return () => narrow.removeEventListener("change", resize);
  }, []);
  function closeDrawer() {
    if (matchMedia("(max-width: 680px)").matches) collapse(true);
  }
  function settingsPage(add = false) {
    closeDrawer();
    show(add ? "add" : true);
  }

  const theme =
    state?.theme ??
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const [targets, target] = useState<Record<string, string>>({});
  const [library, loadSkills] = useState<{
    skills: { name: string; description: string }[];
    warnings: string[];
  }>({ skills: [], warnings: [] });
  useEffect(() => {
    if (state)
      request("/skills")
        .then(loadSkills)
        .catch(() => loadSkills({ skills: [], warnings: ["技能目录不可用"] }));
  }, [state?.view?.id, settings, !!state]);
  const draftKey = state?.view?.id ?? project?.id ?? "";
  const [pictures, attach] = useState<Record<string, Picture | undefined>>({});
  const picture = pictures[draftKey];
  const [submitted, remember] = useState<
    Record<string, { text: string; picture?: Picture }>
  >({});
  const draft = drafts[draftKey] ?? "";
  function type(value: string) {
    change((old) => ({ ...old, [draftKey]: value }));
  }
  const end = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    follow.current = true;
  }, [state?.view?.id, settings]);
  useEffect(() => {
    if (follow.current) end.current?.scrollIntoView({ block: "nearest" });
  }, [state?.view?.messages, settings]);
  if (!state) return <h1>{error || "正在连接 Luban…"}</h1>;
  const { connection: info, view: v } = state,
    chosen =
      (!v?.running && targets[draftKey]) ||
      v?.connectionId ||
      (!v ? info.id : undefined),
    selected = info.choices.find((m) => m.id === chosen),
    c = { ...info, ...selected, configured: !!selected },
    switching = v && v.connectionId !== selected?.id && !!selected,
    p = v?.pending;
  function home(folder?: { id: string; cwd: string }) {
    closeDrawer();
    choose(folder);
    show(false);
    select("");
  }
  function openRecent(folder?: { id: string }) {
    if (folder) void act("folder", { action: "recent", id: folder.id });
    else home();
  }
  const folder = project ?? prepared;
  const cwd =
    v?.cwd ??
    folder?.cwd ??
    state.parent + (state.parent.includes("\\") ? "\\" : "/") + preview;
  const independent = v
    ? !state.projects.some((f) => f.cwd === cwd) &&
      (basename(cwd) === preview ||
        /^\d{4}-\d{2}-\d{2}-[a-f0-9]{8}$/.test(basename(cwd)))
    : !project;
  const firstUse = !state.history.some((h) => h.cwd === cwd);
  const composing = !!draft.trim() || !!picture;
  const showTrust = !v && firstUse && !project && (composing || !!prepared);

  async function add(file: File) {
    wait(true);
    try {
      if (file.type.startsWith("image/")) {
        if (file.type !== "image/png" && file.type !== "image/jpeg")
          throw Error("请选择 PNG 或 JPEG 图片。");
        if (file.size > 10 * 1024 * 1024)
          throw Error("请使用 10 MB 以内的图片。");
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1]);
          reader.onerror = () => reject(Error("图片读取失败"));
          reader.readAsDataURL(file);
        });
        const mimeType = file.type;
        attach((old) => ({ ...old, [draftKey]: { mimeType, data } }));
        set({ error: "" });
        return;
      }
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
        preview,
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
  function clearSent() {
    if (!v && !project) {
      prepare(undefined);
    }
    type("");
    attach((old) => ({ ...old, [draftKey]: undefined }));
    target((old) => ({ ...old, [draftKey]: "" }));
  }
  async function act(url: string, data: object = {}) {
    wait(true);
    set({ error: "" });
    try {
      const receipt = url === "send" ? crypto.randomUUID() : undefined;
      if (receipt) sessionStorage.pending = receipt;
      const result = await request("/" + (url === "compact" ? "send" : url), {
        id: v?.id,
        receipt,
        ...data,
      });
      if (receipt) delete sessionStorage.pending;
      if (
        url === "history" &&
        (data as { action: string }).action === "delete"
      ) {
        type("");
        attach((old) => ({ ...old, [draftKey]: undefined }));
        remember((old) => {
          const next = { ...old };
          delete next[draftKey];
          return next;
        });
        home();
      } else if (url === "enable-cli") {
        set({ error: "入口已创建于 " + result.path + "，未更改 PATH。" });
      } else if (url === "supplement") {
        type("");
        if (current === v?.id)
          set({ error: "Pi 已接收，实际处理以会话消息为准。" });
      } else if (url === "send") {
        remember((old) => ({ ...old, [result.id]: { text: draft, picture } }));
        clearSent();
        if (current === (v?.id ?? "")) select(result.id);
      } else if (
        result.id &&
        (url === "blank" ||
          (url === "folder" &&
            ["project", "recent"].includes(
              (data as { action: string }).action,
            )))
      ) {
        if (url === "blank") target((old) => ({ ...old, [result.id]: c.id! }));
        home(result);
      } else await refresh();
    } catch (e) {
      if (url === "send") {
        if (!(e as { status?: number }).status) {
          set({ error: "发送回执未知，请核对会话。不会自动重发。" });
          if (await recover()) clearSent();
          return;
        }
        delete sessionStorage.pending;
      }
      occupied((e as { owner?: string }).owner);
      set({ error: String(e) });
    } finally {
      wait(false);
    }
  }
  if (settings)
    return (
      <Settings
        state={state}
        add={settings === "add"}
        library={library}
        theme={theme}
        act={act}
        pending={busy}
        notice={offline ? "连接中断，正在重新连接。" : error || state.warning}
        select={(id) => target((old) => ({ ...old, [draftKey]: id }))}
        close={() => {
          show(false);
          void refresh();
        }}
      />
    );
  return (
    <main className={collapsed ? "collapsed" : ""}>
      {!collapsed && (
        <button
          className="shade"
          aria-label="关闭导航"
          onClick={() => collapse(true)}
        />
      )}
      <aside>
        <h1>
          Luban{" "}
          <button aria-label="收起侧栏" onClick={() => collapse(true)}>
            <Icon name="menu" />
          </button>
        </h1>
        <button onClick={() => home()}>
          <Icon name="edit" /> 新建会话
        </button>
        <button
          disabled={busy}
          onClick={() => act("folder", { action: "project" })}
        >
          <Icon name="folder" /> 打开项目
        </button>
        <SessionList
          projects={state.projects}
          history={state.history}
          active={v?.id}
          busy={busy}
          select={(id) => {
            closeDrawer();
            select(id);
          }}
          start={openRecent}
          reveal={(id) => act("folder", { action: "reveal", id })}
          remove={(id) => {
            if (project?.id === id) choose(undefined);
            void act("folder", { action: "remove", id });
          }}
        />
        <button
          onClick={() =>
            act("theme", { theme: theme === "light" ? "dark" : "light" })
          }
        >
          {theme === "light" ? "☾　深色主题" : "☼　浅色主题"}
        </button>
        <button onClick={() => settingsPage()}>
          <Icon name="settings" /> 设置
        </button>
      </aside>
      <section>
        <header>
          {collapsed && (
            <button aria-label="展开侧栏" onClick={() => collapse(false)}>
              <Icon name="menu" />
            </button>
          )}
          {v && <span>{v.title}</span>}
          {v && (
            <SessionOptions
              key={v.id}
              view={v}
              disabled={busy || offline}
              canCompact={!v.unavailable && !!selected && !switching}
              compact={() =>
                act("compact", {
                  compact: true,
                  text: "",
                  model: c.model,
                  connectionId: c.id,
                  previous: v.connectionId,
                })
              }
              rename={(title) => act("history", { action: "rename", title })}
              remove={() => act("history", { action: "delete" })}
            />
          )}
        </header>
        {offline && (
          <strong>
            连接中断，正在重新连接。任务可能仍在运行，若应用已退出，请从应用菜单重新打开。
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
        <article
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current =
              el.scrollTop + el.clientHeight >= el.scrollHeight - 60;
          }}
          className={v ? "" : "home"}
        >
          {!v ? (
            <div className="intro">
              <Icon name="mark" />
              <h2>
                {!independent ? (
                  <>
                    <span>想在「</span>
                    <span className="projectName" title={cwd}>
                      {basename(cwd)}
                    </span>
                    <span>」中完成什么？</span>
                  </>
                ) : (
                  "今天想完成什么？"
                )}
              </h2>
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
            <strong>
              上次运行中断，结果未知。请检查工作目录与残留进程，旧确认已失效，不会自动重跑。
            </strong>
          )}
          {v?.error && (
            <strong>
              {v.error}
              {submitted[v.id] && !draft && !picture && (
                <button
                  onClick={() => {
                    type(submitted[v.id].text);
                    attach((old) => ({
                      ...old,
                      [draftKey]: submitted[v.id].picture,
                    }));
                  }}
                >
                  恢复上次输入
                </button>
              )}
            </strong>
          )}
          <div ref={end} />
        </article>
        <footer>
          {p && !offline && (
            <div className="review">
              <b>等待确认 · 仅本次操作</b>
              <pre>{p.command.split("\n")[0].slice(0, 160)}</pre>
              <p>{p.reason} 操作可能无法撤销。</p>
              <p>{v?.cwd}</p>
              <details>
                <summary>命令与参数</summary>
                <pre>{p.command}</pre>
              </details>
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
          {switching && (
            <p>
              {selected?.group &&
              selected.group ===
                info.choices.find((m) => m.id === v.connectionId)?.group
                ? "发送后将使用新模型继续当前对话。"
                : `发送会将历史、摘要和工具结果带入新服务（${selected?.host}）。`}
              <button
                onClick={() => target((old) => ({ ...old, [draftKey]: "" }))}
              >
                取消切换
              </button>
              <button onClick={() => act("blank")}>新建空白会话</button>
            </p>
          )}
          {selected?.tools === false && (
            <p>仅文本回答，不能执行工具或写入文件。可切换模型。</p>
          )}
          {showTrust && (
            <p>
              请只处理可信项目。Luban
              可修改文件，以你的账号执行命令，脚本可能访问其他文件或网络。
            </p>
          )}
          <Workspace
            cwd={cwd}
            independent={independent}
            bound={!!v}
            unavailable={v?.unavailable}
            projects={state.projects}
            home={openRecent}
            open={() =>
              v ? act("open") : act("folder", { action: "project" })
            }
            busy={busy}
          />
          <div className="composer">
            {picture && (
              <div>
                已添加 {picture.mimeType === "image/png" ? "PNG" : "JPEG"} 图片
                {selected?.vision === false
                  ? " · 当前模型不支持图片，请移除或切换模型"
                  : selected?.vision === undefined
                    ? " · 视觉能力未知"
                    : ""}
                <button
                  onClick={() =>
                    attach((old) => ({ ...old, [draftKey]: undefined }))
                  }
                >
                  移除图片
                </button>
              </div>
            )}
            <textarea
              onKeyDown={(e) => {
                if (
                  e.key !== "Enter" ||
                  e.shiftKey ||
                  e.nativeEvent.isComposing ||
                  e.nativeEvent.keyCode === 229 ||
                  !sendButton.current
                ) return;
                e.preventDefault();
                if (!e.repeat) sendButton.current.click();
              }}
              onPaste={(e) => {
                const file = e.clipboardData.files[0];
                if (file) {
                  e.preventDefault();
                  if (v?.running) set({ error: "运行中仅支持补充文字" });
                  else void add(file);
                }
              }}
              disabled={busy}
              placeholder="输入要求或粘贴材料…"
              value={draft}
              onChange={(e) => type(e.target.value)}
            />
            <div className="toolbar">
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
                  disabled={
                    busy ||
                    offline ||
                    v?.unavailable ||
                    current !== (v?.id ?? "")
                  }
                  aria-label="添加材料"
                  title="添加 PNG、JPEG 或复制 UTF-8 文本材料"
                  onClick={() => picker.current?.click()}
                >
                  <Icon name="plus" />
                </button>
              )}
              {!v?.running && library.skills.length > 0 && (
                <select
                  className="skill"
                  aria-label="选用技能"
                  value=""
                  onChange={(e) =>
                    type(
                      "/skill:" +
                        e.target.value +
                        " " +
                        draft.replace(/^\/skill:\S+\s*/, ""),
                    )
                  }
                >
                  <option disabled value="">
                    技能
                  </option>
                  {library.skills.map((s) => (
                    <option key={s.name} value={s.name}>
                      {s.name} · {s.description}
                    </option>
                  ))}
                </select>
              )}
              {v && <ContextMeter view={v} offline={offline} />}
              <ModelPicker
                info={info}
                selected={selected}
                reselect={!!(v || chosen)}
                busy={busy || !!v?.running}
                select={(id) => target((old) => ({ ...old, [draftKey]: id }))}
                settings={settingsPage}
              />
              {v?.running &&
                !v.compacting &&
                !p &&
                !v.stopping &&
                (["steer", "followUp"] as const).map((mode) => (
                  <button
                    key={mode}
                    disabled={busy || offline || !!picture || !draft.trim()}
                    title={
                      mode === "steer"
                        ? "本轮工具结束后介入，不能撤回已执行的操作"
                        : "等当前工作结束再处理"
                    }
                    onClick={() =>
                      act("supplement", {
                        mode,
                        text: draft,
                        runId: v.runId,
                      })
                    }
                  >
                    {mode === "steer" ? "调整当前要求" : "完成后继续"}
                  </button>
                ))}
              {v?.running ? (
                <button
                  className="stop"
                  aria-label="停止"
                  title="停止"
                  disabled={v.stopping || offline}
                  onClick={() => act("stop", { runId: v.runId })}
                >
                  ■
                </button>
              ) : (
                <button
                  className="primary"
                  ref={sendButton}
                  aria-label="发送"
                  title="Enter 发送，Shift+Enter 换行"
                  disabled={
                    busy ||
                    offline ||
                    v?.unavailable ||
                    current !== (v?.id ?? "") ||
                    !selected ||
                    (!!picture && selected.vision === false) ||
                    !draft.trim()
                  }
                  onClick={() =>
                    act("send", {
                      text: draft,
                      image: picture,
                      model: c.model,
                      connectionId: c.id,
                      previous: v?.connectionId,
                      project: v ? undefined : folder?.id,
                      parent: state.parent,
                      preview,
                    })
                  }
                >
                  <Icon name="up" />
                </button>
              )}
            </div>
          </div>
        </footer>
      </section>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Desk />);
// A missing response is reconciled only by reads. Never replay the original POST.
async function recover() {
  let accepted = false;
  const key = sessionStorage.pending;
  if (key) {
    try {
      const { id } = await request("/receipt?key=" + encodeURIComponent(key));
      if (id && key === sessionStorage.pending) {
        accepted = true;
        current = sessionStorage.current = id;
        delete sessionStorage.pending;
        set({ error: "已核实发送成功，请查看会话。" });
      } else set({ error: "回执未知，请先核对历史，不会自动重发。" });
    } catch {
      return;
    }
  }
  await refresh();
  return accepted;
}
async function watch() {
  let delay = 500,
    scheduled = false;
  for (;;) {
    try {
      await recover();
      await subscribe(() => {
        set({ offline: false });
        delay = 500;
        if (!scheduled) {
          scheduled = true;
          setTimeout(() => {
            scheduled = false;
            void refresh();
          }, 40);
        }
      });
    } catch (e) {
      if ((e as { status?: number }).status === 401) {
        set({ offline: true, error: "配对过期，请从应用菜单重新打开。" });
        return;
      }
      set({ offline: true });
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(5000, delay * 2);
    }
  }
}
connect()
  .then(watch)
  .catch(() =>
    set({ offline: true, error: "连接失效，请从应用菜单重新打开。" }),
  );
