import {
  Attachments,
  type ImageMaterial,
  type Material,
} from "./Attachments.js";
import { saveOnReload, takeReloadDrafts } from "./reload.js";
import { RunStatus } from "./RunStatus.js";
import { SessionTitle } from "./SessionTitle.js";
import { projectName } from "./project-name.js";
import { CommandInput } from "./CommandInput.js";
import type {
  ComposerMode,
  WebTarget,
  LineAttachment,
} from "../../packages/protocol/index.js";
import { defaultFolder as preview } from "../default-folder.js";
import {
  connect,
  request,
  subscribe,
  unauthorized,
  hasTicket,
  tab,
} from "./client.js";
import { Workspace, ModelPicker } from "./Selectors.js";
import { SessionList } from "./SessionList.js";
import { SessionOptions } from "./SessionOptions.js";
import { ContextMeter } from "./ContextMeter.js";
import { Icon } from "./Icon.js";
import { TurnNavigation } from "./TurnNavigation.js";
import { Messages } from "./Message.js";
import { Lightbox } from "./Lightbox.js";
import { Settings } from "./Settings.js";
import { createRoot } from "react-dom/client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { create } from "zustand";
import type { State } from "../../packages/protocol/index.js";
import "./style.css";

declare global {
  interface Window {
    lubanWeb?: { update(target: WebTarget): void; open(): void };
  }
}
const desktop = window.lubanWeb;
type Project = State["projects"][number];
const useDesk = create<{
  project?: Project;
  state?: State;
  error: string;
  offline: boolean;
}>(() => ({ error: "", offline: false }));
const set = useDesk.setState;
const readFailure = "读取失败，请刷新或从应用菜单重新打开。";
let current = tab.current || "",
  seq = 0;
async function refresh(): Promise<void> {
  const n = ++seq;
  try {
    const state = await request(
      "/state" + (current ? "?id=" + encodeURIComponent(current) : ""),
    );
    if (n === seq) {
      if (current && !state.view) {
        current = tab.current = "";
        set({ error: "原会话已移除或索引不可用。" });
      }
      set(
        useDesk.getState().error === readFailure
          ? { state, error: "" }
          : { state },
      );
    }
  } catch (err) {
    if (n !== seq) return;
    if (
      current &&
      err instanceof Error &&
      "status" in err &&
      err.status === 400
    ) {
      current = tab.current = "";
      set({ error: err.message });
      return refresh();
    }
    set({ error: readFailure });
  }
}
function select(id: string) {
  current = tab.current = id;
  set({ error: "" });
  void refresh();
}
function Desk() {
  const { state, error, offline, project } = useDesk();
  const [settings, show] = useState<boolean | "add" | { certificate: string }>(
      false,
    ),
    [drafts, change] = useState<Record<string, string>>({}),
    [busy, wait] = useState(false);

  const choose = (project?: Project) => set({ project });
  const [prepared, prepare] = useState<{ id: string; cwd: string }>();
  const editor = useRef<HTMLTextAreaElement>(null);
  const focusAfterAction = useRef<Element | null>(null);
  const sendButton = useRef<HTMLButtonElement>(null);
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
  const themeLabel = theme === "light" ? "深色主题" : "浅色主题";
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
  const [pictures, attach] = useState<
    Record<string, ImageMaterial[] | undefined>
  >({});
  const images = pictures[draftKey];
  const hasImages = !!images?.length;
  const [modes, setModes] = useState<Record<string, ComposerMode>>({});
  const [lightbox, setLightbox] = useState<
    { src: string; name: string } | null
  >(null);
  const activeGoal = state?.view?.goalId;
  const localMode = modes[draftKey];
  const mode: ComposerMode = {
    ...localMode,
    permission: localMode?.permission ?? state?.view?.permission,
    plan: localMode?.plan ?? state?.view?.planning,
    goal: !!activeGoal || localMode?.goal === true,
    goalId: activeGoal,
  };

  function updateMode(next: ComposerMode) {
    if (activeGoal && !next.goal) {
      void act("exit-goal", { goalId: activeGoal });
      return;
    }
    setModes((old) => ({
      ...old,
      [draftKey]: {
        ...next,
        goal: !activeGoal && next.goal,
        goalId: undefined,
      },
    }));
  }

  const [submitted, remember] = useState<
    Record<
      string,
      { text: string; images?: ImageMaterial[]; files?: Material[] }
    >
  >({});
  const [imports, setImports] = useState<Record<string, Material[]>>({});
  const files = imports[draftKey];
  const [copying, setCopying] = useState<string>();
  const draft = drafts[draftKey] ?? "";
  const hasDrafts =
    Object.values(drafts).some(Boolean) ||
    Object.values(pictures).some((items) => items?.length) ||
    Object.values(imports).some((items) => items.length) ||
    copying !== undefined;
  const sessionId = state?.view?.id;
  const projectId = project?.id ?? prepared?.id;
  useEffect(() => {
    desktop?.update({
      session: sessionId,
      project: sessionId ? undefined : projectId,
      drafts: hasDrafts,
    });
  }, [sessionId, projectId, hasDrafts]);
  const pendingDraft = useRef<
    | {
        receipt: string;
        key: string;
        text?: string;
        mode?: ComposerMode;
        images?: ImageMaterial[];
        files?: Material[];
      }
    | undefined
  >(undefined);
  const ready = !!state;
  useLayoutEffect(() => {
    // Wait for authentication and receipt reconciliation before consuming the draft.
    if (!state) return;
    const saved = takeReloadDrafts(hasTicket, tab.acceptedReceipt);
    delete tab.acceptedReceipt;
    if (!saved) return;
    const { project: previous, pending } = saved;
    if (previous && !current) {
      const original = state.projects.find(
        (item) => item.id === previous.id && item.cwd === previous.cwd,
      );
      if (original) choose(original);
      else set({ error: "原项目不可用，请重新选择项目。" });
    }
    if (pending && pending.receipt === tab.pending) {
      pendingDraft.current = {
        ...pending,
        text: saved.drafts[pending.key],
        mode: saved.modes[pending.key],
        images: saved.pictures[pending.key],
        files: saved.imports[pending.key],
      };
    }
    change(saved.drafts);
    attach(saved.pictures);
    setImports(saved.imports);
    prepare(saved.prepared);
    setModes(saved.modes);
    target(saved.targets);
  }, [ready]);
  useLayoutEffect(() => {
    if (desktop || !ready) return;
    const sent = pendingDraft.current;
    return saveOnReload({
      project: sessionId ? undefined : project,
      prepared,
      drafts,
      pictures,
      imports,
      modes,
      targets,
      // A late receipt must not clear a newer edit in the same input.
      pending:
        sent &&
        sent.receipt === tab.pending &&
        sent.text === drafts[sent.key] &&
        sent.mode === modes[sent.key] &&
        sent.images === pictures[sent.key] &&
        sent.files === imports[sent.key]
          ? { receipt: sent.receipt, key: sent.key }
          : undefined,
    });
  }, [
    ready,
    sessionId,
    project,
    prepared,
    drafts,
    pictures,
    imports,
    modes,
    targets,
    busy,
  ]);

  const [tipClosed, closeTip] = useState(false);
  const showTip =
    desktop &&
    state &&
    !offline &&
    !tipClosed &&
    !state.desktopTipDismissed &&
    !state.webTipDismissed;
  function dismissTip() {
    if (!showTip) return;
    closeTip(true);
    void request("/dismiss-web-tip", { desktop: true }).catch(() =>
      set({ error: "本次已关闭提示，未能保存偏好。" }),
    );
  }
  const toggle = (
    <button
      aria-label={collapsed ? "展开侧栏" : "收起侧栏"}
      title={collapsed ? "展开侧栏" : "收起侧栏"}
      onClick={() => collapse(!collapsed)}
    >
      <Icon name="menu" />
    </button>
  );
  const tools = desktop ? (
    <div className="windowTools">
      <button
        className="openWeb"
        aria-label="在浏览器中打开 Luban"
        title="在浏览器中打开 Luban"
        disabled={offline}
        onClick={() => {
          dismissTip();
          desktop.open();
        }}
      >
        <Icon name="browser" />
      </button>
      {toggle}
    </div>
  ) : (
    toggle
  );
  function type(value: string) {
    change((old) => ({ ...old, [draftKey]: value }));
  }
  useEffect(() => {
    if (error.startsWith("已提交，") && !state?.view?.running)
      set({ error: "本轮已结束，请在会话中核对补充内容。" });
  }, [error, state?.view?.running]);
  const end = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  function latest() {
    const article = end.current?.closest("article");
    follow.current = true;
    if (article) {
      article.removeAttribute("data-reading");
      article.scrollTop = article.scrollHeight;
    }
  }
  useLayoutEffect(() => {
    const article = end.current?.closest("article");
    if (!article) return;
    latest();
    const observer = new ResizeObserver(() => {
      if (follow.current) latest();
    });
    observer.observe(article);
    return () => observer.disconnect();
  }, [ready, sessionId, settings]);
  useLayoutEffect(() => {
    if (
      follow.current &&
      (state?.view?.running ||
        !end.current
          ?.closest("article")
          ?.querySelector(".turnActions [aria-expanded='true'], .editDialog[open]"))
    )
      latest();
  }, [state?.view?.messages]);
  useLayoutEffect(() => {
    const trigger = focusAfterAction.current;
    if (!trigger || busy || current !== (sessionId ?? "")) return;
    focusAfterAction.current = null;
    if (
      document.activeElement === trigger ||
      document.activeElement === document.body
    )
      editor.current?.focus({ preventScroll: true });
  });
  const escapeStop = useRef<(() => void) | undefined>(undefined);
  escapeStop.current =
    state?.view?.running && !state.view.stopping && !offline && !busy
      ? () => void act("stop", { runId: state.view!.runId })
      : undefined;
  useEffect(() => {
    function overlayOpen() {
      if (document.querySelector("dialog[open]")) return true;
      for (const el of document.querySelectorAll("[popover]"))
        try {
          if (el.matches(":popover-open")) return true;
        } catch {}
      return false;
    }
    function keydown(e: KeyboardEvent) {
      if (
        e.key !== "Escape" ||
        e.repeat ||
        e.isComposing ||
        e.keyCode === 229 ||
        e.defaultPrevented ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        overlayOpen()
      )
        return;
      // 仅本页当前打开的会话且仍在运行时才停止；切换会话后的过期状态不触发。
      const view = useDesk.getState().state?.view;
      if (!view?.running || view.stopping || tab.current !== view.id) return;
      escapeStop.current?.();
    }
    document.addEventListener("keydown", keydown);
    return () => document.removeEventListener("keydown", keydown);
  }, []);
  if (!state) return <h1>{error || "正在连接 Luban…"}</h1>;
  const { connection: info, view: v } = state,
    chosen =
      (!v?.running && targets[draftKey]) ||
      v?.connectionId ||
      (!v ? info.id : undefined),
    selected = info.choices.find((m) => m.id === chosen),
    c = { ...info, ...selected, configured: !!selected },
    switching = v && v.connectionId !== selected?.id && !!selected;
  function home(folder?: { id: string; cwd: string }) {
    focusAfterAction.current = document.activeElement;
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
  function compact() {
    if (v)
      void act("compact", {
        compact: true,
        text: "",
        model: c.model,
        connectionId: c.id,
        previous: v.connectionId,
      });
  }
  async function add(pasted?: File[]) {
    focusAfterAction.current = document.activeElement;
    wait(true);
    let destination = folder;
    const notices: string[] = [];
    function append(image: ImageMaterial) {
      attach((old) => ({
        ...old,
        [draftKey]: [...(old[draftKey] ?? []), image],
      }));
    }
    try {
      const items: (File | string)[] =
        pasted ?? (await request("/material/choose", {}));
      for (const item of items) {
        try {
          const file = typeof item === "string" ? undefined : item;
          if (file?.type.startsWith("image/")) {
            const mimeType = file.type;
            if (mimeType !== "image/png" && mimeType !== "image/jpeg")
              throw Error("请选择 PNG 或 JPEG 图片。");
            if (file.size > 10 * 1024 * 1024)
              throw Error("请使用 10 MB 以内的图片。");
            append({ name: file.name, mimeType, data: await readBase64(file) });
            continue;
          }
          if (file && file.size > 12 * 1024 * 1024)
            throw Error("请使用 12 MB 以内的文件。");
          if (file) setCopying(draftKey);
          const result = await request("/import", {
            id: v?.id,
            project: destination?.id,
            parent: state!.parent,
            preview,
            selection: typeof item === "string" ? item : undefined,
            name: file?.name,
            data: file && (await readBase64(file)),
          });
          const { name, token, thumbnail, excerpt } = result;
          if (result.picture) {
            append({ name, token, ...result.picture });
            continue;
          }
          if (result.folder) {
            destination = result.folder;
            prepare(result.folder);
          }
          setImports((old) => ({
            ...old,
            [draftKey]: [
              ...(old[draftKey] ?? []),
              { name, token, thumbnail, excerpt },
            ],
          }));
          if (name !== result.original)
            notices.push("已另存为 " + name + "，原件保留。");
        } catch (e) {
          notices.push(String(e));
        }
      }
      if (items.length) set({ error: [...new Set(notices)].join(" ") });
    } catch (e) {
      set({ error: String(e) });
    } finally {
      setCopying(undefined);
      wait(false);
    }
  }
  function clearSent() {
    if (!v && !project) {
      prepare(undefined);
    }
    setImports((old) => ({ ...old, [draftKey]: [] }));
    type("");
    attach((old) => ({ ...old, [draftKey]: undefined }));
    target((old) => ({ ...old, [draftKey]: "" }));
  }
  async function act(url: string, data: object = {}) {
    if (url === "send" || url === "supplement" || url === "stop")
      focusAfterAction.current = document.activeElement;
    wait(true);
    set({ error: "" });
    try {
      const receipt = url === "send" ? crypto.randomUUID() : undefined;
      if (receipt) {
        tab.pending = receipt;
        pendingDraft.current = {
          receipt,
          key: draftKey,
          mode: modes[draftKey],
          text: draft,
          images,
          files,
        };
      }
      const result = await request("/" + (url === "compact" ? "send" : url), {
        id: v?.id,
        receipt,
        ...data,
      });
      if ((url === "send" || url === "supplement") && current === (v?.id ?? ""))
        latest();
      if (receipt) {
        delete tab.pending;
        pendingDraft.current = undefined;
      }
      if (
        url === "history" &&
        (data as { action: string }).action === "delete"
      ) {
        setImports((old) => ({ ...old, [draftKey]: [] }));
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
          set({ error: "已提交，等待处理。请在会话中核对是否已接收。" });
      } else if (url === "send") {
        if (draft)
          remember((old) => ({
            ...old,
            [result.id]: { text: draft, images, files },
          }));
        setModes((old) => ({
          ...old,
          [draftKey]: {},
          [result.id]: { permission: mode.permission },
        }));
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
          if (await recover()) {
            clearSent();
            setModes((old) => ({
              ...old,
              [draftKey]: { permission: mode.permission },
            }));
          }
          return;
        }
        delete tab.pending;
        pendingDraft.current = undefined;
      }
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
        certificateId={
          typeof settings === "object" ? settings.certificate : undefined
        }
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
        {desktop && !collapsed && tools}
        {showTip && !collapsed && (
          <div className="desktopTip">
            <b>在浏览器中使用 Luban</b>
            <button aria-label="关闭浏览器提示" onClick={dismissTip}>
              <Icon name="close" />
            </button>
          </div>
        )}
        <h1>
          <span className="wordmark">
            <svg
              aria-hidden="true"
              viewBox="110 82 324 346"
              fill="currentColor"
            >
              <path d="M130 82H247Q267 82 267 102V303.4L187.4 287.1Q179 285.4 179 294V398Q179 406.6 187.4 404.9L267 388.6V428H130Q110 428 110 408V102Q110 82 130 82Z" />
              <path d="M281 264H414Q434 264 434 284V408Q434 428 414 428H281V380Q281 371.4 272.6 373.1L193 389.4V302.6L272.6 318.9Q281 320.6 281 312Z" />
            </svg>
            <span>
              <span className="sr-only">L</span>uban
            </span>
          </span>
          {!desktop && !collapsed && tools}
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
        <div className="sidebarFooter">
          <button onClick={() => settingsPage()}>
            <Icon name="settings" /> 设置
          </button>
          <button
            className="themeToggle"
            aria-label={themeLabel}
            title={themeLabel}
            onClick={() =>
              act("theme", { theme: theme === "light" ? "dark" : "light" })
            }
          >
            <Icon name={theme === "light" ? "moon" : "sun"} />
          </button>
        </div>
      </aside>
      <section>
        <header>
          {collapsed && tools}
          {v && <span><SessionTitle entry={v} /></span>}
          {v && (
            <SessionOptions
              key={v.id}
              view={v}
              disabled={busy || offline}
              canCompact={!v.unavailable && !!selected && !switching}
              compact={compact}
              openFolder={() => act("open")}
              rename={(title) => act("history", { action: "rename", title })}
              remove={() => act("history", { action: "delete" })}
            />
          )}
        </header>
        {!desktop && !offline && !state.webTipDismissed && (
          <div className="webTip" role="status">
            <div>
              <b>已连接本机 Luban</b>
              <p>
                {tab.desktopDrafts && "请先保存桌面端未发送的文字和图片。"}
                可以关闭桌面窗口，请勿退出 Luban。
              </p>
            </div>
            <button disabled={busy} onClick={() => act("dismiss-web-tip")}>
              知道了
            </button>
          </div>
        )}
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
          <strong
            className={
              error.startsWith("已") || error.startsWith("原请求")
                ? "notice"
                : ""
            }
          >
            {error}
          </strong>
        )}
        <div className={v ? "readingPane" : "homePane"}>
        {v && (
          <TurnNavigation key={v.id} lines={v.messages} running={!!v.running} follow={follow} />
        )}
        <article
          onScroll={(e) => {
            const el = e.currentTarget;
            const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
            follow.current = gap <= (el.hasAttribute("data-reading") ? 1 : 60);
            if (follow.current) el.removeAttribute("data-reading");
          }}
          className={v ? "" : "home"}
        >
          {!v ? (
            <div className="intro">
              <h2>
                {project ? (
                  <>
                    <span>想在「</span>
                    <span className="projectName" title={cwd}>
                      {projectName(cwd, state.projects)}
                    </span>
                    <span>」中完成什么？</span>
                  </>
                ) : (
                  "今天想完成什么？"
                )}
              </h2>
            </div>
          ) : (
            <Messages
              key={v.id}
              lines={v.messages}
              blocked={!!draft || hasImages || !!files?.length}
              open={(path) => act("open", { path })}
              openAttachment={(a) =>
                a.kind === "image"
                  ? setLightbox({
                      src: `data:${a.mimeType};base64,${a.data}`,
                      name: a.mimeType === "image/png" ? "图片.png" : "图片.jpg",
                    })
                  : request("/material/history-open", {
                      id: v.id,
                      name: a.name,
                    }).catch((e) => set({ error: String(e) }))
              }
              restore={
                !v.running
                  ? (m) => {
                      const docs = (m.attachments ?? []).filter(
                        (a): a is Extract<LineAttachment, { kind: "file" }> =>
                          a.kind === "file",
                      );
                      const pics = (m.attachments ?? []).filter(
                        (a): a is Extract<LineAttachment, { kind: "image" }> =>
                          a.kind === "image",
                      );
                      type(m.text.slice(0, m.restoreLength));
                      if (docs.length)
                        setImports((old) => ({
                          ...old,
                          [draftKey]: [
                            ...(old[draftKey] ?? []),
                            ...docs.map((a) => ({ name: a.name, id: v.id })),
                          ],
                        }));
                      if (pics.length)
                        attach((old) => ({
                          ...old,
                          [draftKey]: [
                            ...(old[draftKey] ?? []),
                            ...pics.map((a, i) => ({
                              name:
                                "图片" +
                                (pics.length > 1 ? i + 1 : "") +
                                (a.mimeType === "image/png" ? ".png" : ".jpg"),
                              mimeType: a.mimeType,
                              data: a.data,
                            })),
                          ],
                        }));
                      set({
                        error:
                          "原请求已恢复，请核对材料和发送目标。未发送的编辑仅保留在本页。",
                      });
                    }
                  : undefined
              }
            />
          )}
          {v?.planId && mode.plan && !v.running && !v.interrupted && (
            <button
              className="executePlan"
              disabled={
                busy ||
                offline ||
                v.unavailable ||
                !selected ||
                current !== v.id ||
                !!draft ||
                hasImages ||
                !!files?.length ||
                !!copying ||
                !!mode.goal !== !!v.goalId
              }
              title={
                draft || hasImages || files?.length
                  ? "请先处理未发送的输入"
                  : undefined
              }
              onClick={() =>
                act("send", {
                  executePlan: v.planId,
                  text: "",
                  mode: { ...mode, plan: false },
                  model: c.model,
                  connectionId: c.id,
                  previous: v.connectionId,
                })
              }
            >
              执行计划
            </button>
          )}
          {v?.interrupted && (
            <strong>
              上次运行中断，结果未知。请检查工作目录与残留进程，旧确认已失效，不会自动重跑。
            </strong>
          )}
          {v?.error &&
            v.messages.findLast((m) => m.role === "你")?.outcome !==
              v.error && (
              <strong className="outcome">
                {v.error}
                {v.checkCertificate &&
                  info.choices.some(
                    (m) => m.id === v.connectionId && m.secure,
                  ) && (
                    <button
                      disabled={busy || offline}
                      onClick={() => {
                        closeDrawer();
                        show({ certificate: v.connectionId! });
                      }}
                    >
                      核对证书
                    </button>
                  )}
                {submitted[v.id] && !draft && !hasImages && !files?.length && (
                  <button
                    onClick={() => {
                      type(submitted[v.id].text);
                      setImports((old) => ({
                        ...old,
                        [draftKey]: submitted[v.id].files ?? [],
                      }));
                      attach((old) => ({
                        ...old,
                        [draftKey]: submitted[v.id].images,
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
        </div>
        <footer>
          {v && !offline && <RunStatus view={v} key={v.runId ?? v.id} />}
          {switching && (
            <p>
              {selected?.group &&
              selected.group ===
                info.choices.find((m) => m.id === v.connectionId)?.group
                ? null
                : `发送会将历史、摘要和工具结果带入新服务（${selected?.host}）。`}
              <button
                onClick={() => target((old) => ({ ...old, [draftKey]: "" }))}
              >
                取消切换
              </button>
              <button onClick={() => act("blank")}>新建空白会话</button>
            </p>
          )}
          {selected?.tools === false && !mode.goal && <p>仅支持文本对话</p>}
          {mode.goal &&
            !mode.plan &&
            (selected?.tools === false || mode.permission === "none") && (
              <p>本次仅对话，目标不会自动续作。</p>
            )}
          {v?.running && !v.compacting && !v.stopping && draft.trim() && (
            <div className="supplements" aria-label="选择补充时机">
              {(["steer", "followUp"] as const).map((mode) => (
                <button
                  key={mode}
                  disabled={
                    busy ||
                    offline ||
                    hasImages ||
                    !!files?.length ||
                    !draft.trim()
                  }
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
                  {mode === "steer" ? "补充当前要求" : "完成后发送"}
                </button>
              ))}
            </div>
          )}
          {v?.projectNote && <p className="materialNote">{v.projectNote}</p>}
          {copying === draftKey && <p role="status">正在复制材料…</p>}
          <div className="composer">
            <Attachments
              key={draftKey}
              files={files ?? []}
              images={images}
              busy={busy}
              error={(error) => set({ error })}
              viewImage={(item) =>
                setLightbox({
                  src: `data:${item.mimeType};base64,${item.data}`,
                  name: item.name,
                })
              }
              remove={(item) => {
                if ("mimeType" in item)
                  attach((old) => ({
                    ...old,
                    [draftKey]: old[draftKey]?.filter(
                      (image) => image !== item,
                    ),
                  }));
                else
                  setImports((old) => ({
                    ...old,
                    [draftKey]: files.filter((file) => file !== item),
                  }));
                editor.current?.focus({ preventScroll: true });
              }}
            />
            {hasImages && !selected?.vision && (
              <p className="materialNote">
                {selected?.vision === false
                  ? "当前模型不支持图片，请移除或切换模型"
                  : "视觉能力未知"}
              </p>
            )}
            <CommandInput
              key={draftKey + "|" + cwd}
              editor={editor}
              workspace={
                !v && (
                  <Workspace
                    cwd={cwd}
                    independent={!project}
                    projects={state.projects}
                    home={openRecent}
                    open={() => act("folder", { action: "project" })}
                    busy={busy}
                  />
                )
              }
              state={state}
              cwd={cwd}
              project={folder?.id}
              value={draft}
              change={type}
              mode={mode}
              update={updateMode}
              busy={busy}
              disabled={
                !!(
                  busy ||
                  offline ||
                  v?.unavailable ||
                  current !== (v?.id ?? "")
                )
              }
              compact={
                v &&
                !busy &&
                !offline &&
                !v.running &&
                !v.unavailable &&
                selected &&
                !switching
                  ? compact
                  : undefined
              }
              model={chosen}
              select={(id) => target((old) => ({ ...old, [draftKey]: id }))}
              settings={() => settingsPage(true)}
              file={() => void add()}
              paste={(file) => {
                if (v?.running) set({ error: "运行中仅支持补充文字" });
                else void add(file);
              }}
              send={() => sendButton.current?.click()}
              skills={library.skills}
            >
              {v && <ContextMeter view={v} offline={offline} />}
              <ModelPicker
                info={info}
                selected={selected}
                reselect={!!(v || chosen)}
                busy={busy || offline}
                running={!!v?.running}
                change={(thinking) =>
                  void act("model", {
                    action: "thinking",
                    id: selected?.id,
                    thinking,
                  })
                }
                select={(id) => target((old) => ({ ...old, [draftKey]: id }))}
                settings={settingsPage}
              />
              {v?.running ? (
                <button
                  className="stop"
                  aria-label="停止"
                  title="停止（Esc）"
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
                    (hasImages && selected.vision === false) ||
                    !draft.trim()
                  }
                  onClick={() =>
                    act("send", {
                      mode,
                      text: draft,
                      materials: files?.map((file) => file.name),
                      images: images?.map(({ mimeType, data }) => ({
                        mimeType,
                        data,
                      })),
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
            </CommandInput>
          </div>
        </footer>
      </section>
      <Lightbox image={lightbox} onClose={() => setLightbox(null)} />
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Desk />);
// A missing response is reconciled only by reads. Never replay the original POST.
async function recover() {
  let accepted = false;
  const key = tab.pending;
  if (key) {
    try {
      const { id } = await request("/receipt?key=" + encodeURIComponent(key));
      if (id && key === tab.pending) {
        accepted = true;
        // A second reload can occur before the session and its drafts are ready.
        if (!desktop && !useDesk.getState().state) tab.acceptedReceipt = key;
        current = tab.current = id;
        delete tab.pending;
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
        seq++;
        set({
          state: undefined,
          offline: true,
          error: desktop ? "配对过期，请从应用菜单重新打开。" : unauthorized,
        });
        return;
      }
      set({ offline: true });
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(5000, delay * 2);
    }
  }
}
connect()
  .then(({ target, warning }) => {
    if (warning) set({ error: warning });
    if (target) {
      current = tab.current = target.session || "";
      if (target.project) {
        if (target.cwd)
          set({ project: { id: target.project, cwd: target.cwd } });
        else set({ error: "原项目不可用，请重新选择项目。" });
      }
      tab.desktopDrafts = target.drafts ? "1" : "";
    }
    return watch();
  })
  .catch((e) =>
    set({
      offline: true,
      error:
        !desktop && e?.status === 401 && !hasTicket
          ? unauthorized
          : "连接失效，请从应用菜单重新打开。",
    }),
  );

async function readBase64(file: File) {
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(Error("文件读取失败"));
    reader.readAsDataURL(file);
  });
}
