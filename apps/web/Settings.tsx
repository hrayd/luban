import { useEffect, useRef, useState } from "react";
import { request } from "./client.js";
import { Icon } from "./Icon.js";
import "./settings.css";
import type {
  State,
  Connection,
  Preset,
  Provider,
  ModelOption,
} from "../../packages/protocol/index.js";
const protocols = [
  ["openai-completions", "OpenAI Chat Completions", "https://example.org/v1"],
  ["openai-responses", "OpenAI Responses", "https://api.openai.com/v1"],
  ["anthropic-messages", "Anthropic Messages", "https://api.anthropic.com"],
  [
    "google-generative-ai",
    "Google Gemini API",
    "https://generativelanguage.googleapis.com/v1beta",
  ],
];

const pages = [
  ["模型", "models"],
  ["外观", "sun"],
  ["工作区", "folder"],
  ["技能", "skills"],
  ["命令行", "terminal"],
  ["关于与诊断", "mark"],
] as const;
type SettingsProps = {
  state: State;
  add: boolean;
  library: {
    skills: { name: string; description: string }[];
    warnings: string[];
  };
  theme: "light" | "dark";
  act: (url: string, body?: object) => Promise<void>;
  pending: boolean;
  notice?: string;
  select: (id: string) => void;
  close: () => void;
};

export function Settings({
  state,
  add,
  library,
  theme,
  act,
  pending,
  notice,
  select,
  close,
}: SettingsProps) {
  const [page, go] = useState<(typeof pages)[number]>(pages[0]);
  const [saving, wait] = useState(false);
  const locked = saving || pending;
  const [title] = page;
  return (
    <main className="preferences">
      <div className="prefRail">
        <button className="backToDesk" disabled={locked} onClick={close}>
          <Icon name="back" />
          返回应用
        </button>
        <div className="prefLinks" role="navigation" aria-label="设置">
          {pages.map((item) => (
            <button
              key={item[0]}
              disabled={locked}
              aria-current={page === item ? "page" : undefined}
              onClick={() => go(item)}
            >
              <Icon name={item[1]} />
              {item[0]}
            </button>
          ))}
        </div>
      </div>
      <div className="prefScroll" key={title}>
        <div className="prefBody">
          <h2>{title}</h2>
          {notice && <div role="status">{notice}</div>}
          {title === "模型" && (
            <Models
              info={state.connection}
              add={add}
              running={!!state.view?.running}
              select={select}
              close={close}
              busy={locked}
              wait={wait}
            />
          )}
          {title === "外观" && (
            <div className="prefRow">
              <h3>颜色模式</h3>
              <div className="themeOptions">
                {(["light", "dark"] as const).map((mode) => (
                  <button
                    key={mode}
                    disabled={locked}
                    aria-pressed={theme === mode}
                    onClick={() => act("theme", { theme: mode })}
                  >
                    <span className="miniDesk" data-palette={mode}>
                      <i />
                      <i />
                      <i />
                    </span>
                    {mode === "light" ? "浅色" : "深色"}
                  </button>
                ))}
              </div>
            </div>
          )}
          {title === "工作区" && (
            <>
              <div className="prefRow">
                <div>
                  <h3>默认位置</h3>
                  <p>{state.parent}</p>
                </div>
                <button
                  disabled={locked}
                  onClick={() => act("folder", { action: "parent" })}
                >
                  更改
                </button>
              </div>
              <p className="prefNote">
                模型可读取项目中的文件，读取的内容可能发送给当前模型。只读模式仍允许读取和搜索。请用独立文件夹存放需要处理的材料。
              </p>
              <p className="prefNote">
                不在项目中工作时，新对话共用此位置下的「默认项目」文件夹。更改位置不会移动已有文件。
              </p>
            </>
          )}
          {title === "技能" && (
            <>
              <div className="prefRow">
                <div>
                  <h3>用户技能</h3>
                  <p>返回工作台时重新加载技能。</p>
                </div>
                <button disabled={locked} onClick={() => act("skills")}>
                  <Icon name="folder" />
                  打开用户技能目录
                </button>
              </div>
              {library.warnings.map((w, i) => (
                <p role="alert" key={i}>
                  {w}
                </p>
              ))}
              {library.skills.map((s) => (
                <div className="prefRow" key={s.name}>
                  <div>
                    <h3>{s.name}</h3>
                    <p>{s.description}</p>
                  </div>
                </div>
              ))}
            </>
          )}
          {title === "关于与诊断" && <Diagnostics />}
          {title === "命令行" && (
            <div className="prefRow">
              <div>
                <h3>命令行入口</h3>
                {state.cli ? (
                  <>
                    <pre>{'"' + state.cli + '" --help'}</pre>
                    <button disabled={locked} onClick={() => act("enable-cli")}>
                      在 ~/.local/bin 启用命令行入口
                    </button>
                  </>
                ) : (
                  <p>本机通道不可用，请重启应用。</p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </main>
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
const capabilityText = (value?: boolean) =>
  value === undefined ? "待验证" : value ? "支持" : "不支持";

function Models({
  info,
  add,
  running,
  select,
  close,
  busy,
  wait,
}: Pick<SettingsProps, "add" | "select" | "close"> & {
  info: Connection;
  running: boolean;
  busy: boolean;
  wait: (value: boolean) => void;
}) {
  const [adding, expand] = useState(add || !info.choices.length);
  const [editing, edit] = useState<string>();
  const groups = new Map<string, Preset[]>();
  for (const m of info.choices) {
    const group = m.group ?? m.id!;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(m);
  }
  const [error, warn] = useState("");
  async function save(body: object) {
    wait(true);
    warn("");
    try {
      const result: Connection = await request("/model", body);
      if (!("action" in body) && !running) select(result.id!);
      if (!("action" in body) || body.action !== "thinking") close();
    } catch (e) {
      warn(("action" in body ? "操作失败" : "保存失败") + " · " + String(e));
    } finally {
      wait(false);
    }
  }
  const editor = adding || editing || !info.choices.length;
  if (editor)
    return (
      <ModelForm
        key={editing ?? "new"}
        existing={editing ? groups.get(editing) : undefined}
        accounts={Array.from(groups.values(), (v) => v[0])}
        manage={edit}
        defaultId={info.id}
        busy={busy}
        wait={wait}
        save={save}
        error={error}
        reset={() => warn("")}
        cancel={() => {
          if (add || !info.choices.length) close();
          else {
            edit(undefined);
            expand(false);
            warn("");
          }
        }}
      />
    );
  return (
    <>
      {info.choices.some((c) => (c.levels?.length ?? 0) > 1) && (
        <p>
          推理等级从下次发送起生效，适用于所有任务。较高等级可能增加等待时间和费用。
        </p>
      )}
      {Array.from(groups, ([group, items]) => {
        const first = items[0];
        return (
          <div key={group} className="accountPanel">
            <div className="accountHead">
              <div className="connectionInfo">
                <h3>
                  {first.provider}
                  {first.api && <small>自定义</small>}
                  {info.choices.some(
                    (m) =>
                      m.group !== first.group && m.provider === first.provider,
                  ) && <small>{group.slice(0, 6)}</small>}
                </h3>
                <div className="connectionMeta">
                  <span>{info.persistent ? "已保存" : "仅本次"}</span> ·{" "}
                  {first.host}
                </div>
              </div>
              <div className="connectionActions">
                <button
                  disabled={busy}
                  onClick={() => {
                    warn("");
                    edit(group);
                  }}
                >
                  管理模型
                </button>
                <button
                  className="clearConnection"
                  disabled={busy}
                  onClick={() => {
                    if (
                      confirm(
                        "清除此连接的凭据和全部 " +
                          items.length +
                          " 个模型，并停止相关任务？历史和文件将保留。",
                      )
                    )
                      void save({ action: "remove", id: first.id });
                  }}
                >
                  清除连接
                </button>
              </div>
            </div>
            {items.map((c) => (
              <div className="accountModel" key={c.id}>
                <div className="connectionInfo">
                  <h3>
                    {c.model}
                    {c.id === info.id && <small>默认</small>}
                  </h3>
                  <p>
                    工具{c.usedTools ? "已调用" : capabilityText(c.tools)} ·
                    图片{c.usedImage ? "已提交成功" : capabilityText(c.vision)}
                  </p>
                  {c.levels && c.levels.length > 1 ? (
                    <label className="thinkingLevel">
                      推理等级
                      <select
                        aria-label={c.model + " 推理等级"}
                        disabled={busy}
                        value={c.thinking}
                        onChange={(e) =>
                          void save({
                            action: "thinking",
                            id: c.id,
                            thinking: e.target.value,
                          })
                        }
                      >
                        {c.levels.map((level) => (
                          <option key={level} value={level}>
                            {levelName[level]}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : c.api ? (
                    <p>推理等级由服务端决定</p>
                  ) : null}
                  <p>最近请求 · {c.lastRequest ?? "本次启动尚无结果"}</p>
                </div>
                <div className="connectionActions">
                  <button
                    disabled={busy || running}
                    onClick={() => {
                      select(c.id!);
                      close();
                    }}
                  >
                    本次使用
                  </button>
                  {c.id !== info.id && (
                    <button
                      disabled={busy}
                      onClick={() => save({ action: "default", id: c.id })}
                    >
                      设为默认
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        );
      })}
      <button
        className="addModel"
        disabled={busy}
        onClick={() => {
          warn("");
          expand(true);
        }}
      >
        <Icon name="plus" />
        添加模型服务
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

function ModelForm({
  accounts,
  manage,
  existing,
  defaultId,
  busy,
  wait,
  save,
  error,
  reset,
  cancel,
}: {
  accounts: Preset[];
  manage: (group: string) => void;
  existing?: Preset[];
  defaultId?: string;
  busy: boolean;
  wait: (value: boolean) => void;
  save: (body: object) => Promise<void>;
  error: string;
  reset: () => void;
  cancel: () => void;
}) {
  const account = existing?.[0];
  const [catalog, load] = useState<Provider[]>([]);
  const [failed, fail] = useState(false);
  const [source, provider] = useState("deepseek");
  const [custom, toggle] = useState(false);
  const [api, protocol] = useState(protocols[0][0]);
  const [address, url] = useState("");
  const [name, rename] = useState("");
  const [key, set] = useState("");
  const [rows, list] = useState<ModelOption[]>(
    () => existing?.map((m) => ({ id: m.model, vision: m.vision })) ?? [],
  );
  const [checked, check] = useState<string[]>(
    () => existing?.map((m) => m.model) ?? [],
  );
  const [primary, choose] = useState(
    existing?.find((m) => m.id === defaultId)?.model ?? account?.model ?? "",
  );
  const [manual, showManual] = useState(false);
  const [entry, type] = useState("");
  const [picker, pick] = useState<{
    models: ModelOption[];
    initial: string[];
  }>();
  const [loading, fetching] = useState(false);
  const [message, notify] = useState("");
  const manualInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!account)
      request("/catalog")
        .then(load)
        .catch(() => fail(true));
  }, []);
  const current = catalog.find((p) => p.source === source);
  const ready =
    !!account ||
    (!!key.trim() && (custom ? !!address.trim() && !!name.trim() : !!current));
  const config = custom
    ? { name, baseUrl: address, api }
    : { provider: source };
  function clearModels() {
    list([]);
    check([]);
    choose("");
    cancelManual();
    notify("");
    reset();
  }
  function clearKey() {
    set("");
    clearModels();
  }
  function selectModels(ids: string[]) {
    check(ids);
    if (!ids.includes(primary)) choose(ids[0] ?? "");
    reset();
  }
  async function discoverModels() {
    if (!ready || busy) return;
    wait(true);
    fetching(true);
    notify("");
    reset();
    try {
      const models: ModelOption[] = await request(
        "/models",
        account ? { edit: account.id } : { config, key },
      );
      if (!models.length) notify("没有发现可用的对话模型，可手动添加模型 ID。");
      else pick({ models, initial: models.map((m) => m.id) });
    } catch (e) {
      notify(String(e));
    } finally {
      fetching(false);
      wait(false);
    }
  }
  function cancelManual() {
    type("");
    showManual(false);
  }
  function addManual() {
    const id = entry.trim();
    if (!id) return;
    if (!rows.some((m) => m.id === id)) list([...rows, { id }]);
    if (!checked.includes(id)) selectModels([...checked, id]);
    cancelManual();
    notify("");
  }
  const removed =
    existing?.filter((m) => !checked.includes(m.model)).length ?? 0;
  return (
    <form
      className="modelForm"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy || !ready || picker) return;
        if (entry.trim()) {
          addManual();
          return;
        }
        if (!checked.length) return;
        const form = new FormData(e.currentTarget);
        const capability = (k: string) =>
          form.get(k) === "unknown" ? undefined : form.get(k) === "yes";
        void save({
          ...(account
            ? { edit: account.id }
            : {
                key,
                config: custom
                  ? {
                      ...config,
                      vision: capability("vision"),
                      tools: capability("tools"),
                    }
                  : config,
              }),
          model: primary,
          models: rows.filter((m) => checked.includes(m.id)),
        });
      }}
    >
      <fieldset disabled={busy}>
        {account ? (
          <div className="connectionInfo">
            <h3>{account.provider}</h3>
            <p>{account.host} · 使用已配置的 API Key</p>
          </div>
        ) : (
          <>
            <div className="modeBar">
              <div className="modeSwitch">
                {["内置服务商", "自定义 API"].map((label, i) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={custom === !!i}
                    onClick={() => {
                      if (custom !== !!i) {
                        toggle(!!i);
                        clearKey();
                        showManual(false);
                      }
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className={custom ? "customFields" : "modelGrid"}>
              {" "}
              {custom ? (
                <>
                  <div className="modelGrid">
                    <label>
                      显示名
                      <input
                        required
                        maxLength={64}
                        placeholder="连接名称"
                        value={name}
                        onChange={(e) => rename(e.target.value)}
                      />
                    </label>
                    <label>
                      协议
                      <select
                        value={api}
                        onChange={(e) => {
                          protocol(e.target.value);
                          clearKey();
                        }}
                      >
                        {protocols.map(([id, title]) => (
                          <option key={id} value={id}>
                            {title}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label>
                    Base URL
                    <input
                      type="url"
                      required
                      value={address}
                      placeholder={protocols.find((p) => p[0] === api)![2]}
                      onChange={(e) => {
                        url(e.target.value);
                        clearKey();
                      }}
                    />
                  </label>
                </>
              ) : (
                <div>
                  <label>
                    服务商
                    <select
                      value={source}
                      onChange={(e) => {
                        provider(e.target.value);
                        clearKey();
                      }}
                    >
                      {catalog.map((p) => (
                        <option key={p.source} value={p.source}>
                          {p.provider}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="modelHost">
                    {current
                      ? "发送至 " + current.host
                      : failed
                        ? "目录读取失败"
                        : "正在读取服务商…"}
                  </p>
                </div>
              )}
              <label>
                API Key
                <input
                  type="password"
                  autoComplete="off"
                  placeholder="粘贴 API 密钥"
                  value={key}
                  onChange={(e) => {
                    set(e.target.value);
                    clearModels();
                  }}
                />
              </label>
            </div>{" "}
          </>
        )}
        {!custom &&
          !account &&
          !key &&
          accounts
            .filter((a) => a.source === source)
            .map((a) => (
              <button
                type="button"
                key={a.id}
                className="reuseAccount"
                onClick={() => {
                  reset();
                  manage(a.group ?? a.id!);
                }}
              >
                使用已保存的 {a.provider} 连接
                {accounts.filter((other) => other.source === source).length > 1
                  ? " · " + a.group?.slice(0, 6)
                  : ""}
              </button>
            ))}
        <div className="discoverBar">
          <h3>
            可用模型
            {rows.length > 0 && (
              <small>
                已选 {checked.length} / {rows.length}
              </small>
            )}
          </h3>
          <button type="button" disabled={!ready} onClick={discoverModels}>
            {loading ? "获取中…" : "获取可用模型"}
          </button>
        </div>
        {message && <p role="alert">{message}</p>}
        {rows.length > 0 && (
          <button
            type="button"
            className="modelSummary"
            onClick={() => pick({ models: rows, initial: checked })}
          >
            <span>
              {checked.length
                ? checked.slice(0, 3).join("、") +
                  (checked.length > 3 ? "…" : "")
                : "尚未选择模型"}
            </span>
            选择模型 <Icon name="down" />
          </button>
        )}
        <div className="modelExtras">
          {" "}
          {!manual ? (
            <button
              className="manualToggle"
              type="button"
              onClick={() => {
                showManual(true);
                requestAnimationFrame(() => manualInput.current?.focus());
              }}
            >
              <Icon name="plus" />
              手动添加模型
            </button>
          ) : (
            <div className="manualEntry">
              <input
                ref={manualInput}
                aria-label="模型 ID"
                placeholder="输入模型 ID"
                value={entry}
                onChange={(e) => type(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === "Escape") {
                    e.preventDefault();
                    cancelManual();
                  }
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addManual();
                  }
                }}
              />
              <button
                type="button"
                disabled={!entry.trim()}
                onClick={addManual}
              >
                添加
              </button>
              <button
                type="button"
                aria-label="取消手动添加"
                onClick={cancelManual}
              >
                取消
              </button>
            </div>
          )}
          {checked.length > 0 && (
            <label className="primaryChoice">
              默认模型
              <select value={primary} onChange={(e) => choose(e.target.value)}>
                {checked.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>{" "}
        {custom && (
          <details>
            <summary>高级设置</summary>
            <div className="modelGrid">
              {["tools", "vision"].map((k) => (
                <label key={k}>
                  {k === "tools" ? "工具调用" : "图片输入"}
                  <select name={k}>
                    <option value="unknown">未知，允许尝试</option>
                    <option value="yes">支持</option>
                    <option value="no">不支持</option>
                  </select>
                </label>
              ))}
            </div>
          </details>
        )}
        {removed > 0 && (
          <p className="prefNote">
            保存后将停用 {removed} 个原模型，相关历史会话需重选模型。
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="formActions">
          <button type="button" onClick={cancel}>
            取消
          </button>
          <button
            type="submit"
            disabled={!ready || !checked.length || !!entry.trim()}
          >
            {busy && !loading ? "保存中…" : "保存"}
          </button>
        </div>
      </fieldset>
      {picker && (
        <ModelDialog
          models={picker.models}
          initial={picker.initial}
          close={() => pick(undefined)}
          update={(ids) => {
            list(picker.models);
            selectModels(ids);
            pick(undefined);
          }}
        />
      )}
    </form>
  );
}

function ModelDialog({
  models,
  initial,
  close,
  update,
}: {
  models: ModelOption[];
  initial: string[];
  close: () => void;
  update: (ids: string[]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, filter] = useState("");
  const [selected, setSelected] = useState(() => new Set(initial));
  const visible = models.filter((m) =>
    m.id.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const all = selected.size === models.length;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      className="modelDialog"
      ref={dialog}
      aria-labelledby="choose-models"
      onCancel={close}
    >
      <div className="dialogTitle">
        <h3 id="choose-models">选择模型</h3>
        <button type="button" aria-label="关闭" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      <div className="modelSearch">
        <input
          type="search"
          aria-label="搜索模型"
          placeholder="搜索模型"
          value={query}
          onChange={(e) => filter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault();
          }}
        />
        <button
          type="button"
          onClick={() =>
            setSelected(new Set(all ? [] : models.map((m) => m.id)))
          }
        >
          {all ? "取消全选" : "全选"}
        </button>
      </div>
      <div className="modelChoices">
        {visible.map((m) => (
          <label key={m.id}>
            <input
              type="checkbox"
              aria-label={m.id}
              checked={selected.has(m.id)}
              onChange={(e) => {
                const next = new Set(selected);
                if (e.target.checked) next.add(m.id);
                else next.delete(m.id);
                setSelected(next);
              }}
            />
            <span>{m.id}</span>
            {m.vision && <small>图片</small>}
          </label>
        ))}
        {!visible.length && <p>没有匹配的模型</p>}
      </div>
      <div className="formActions">
        <small aria-live="polite">
          已选 {selected.size} / {models.length}
        </small>
        <button type="button" onClick={close}>
          取消
        </button>
        <button type="button" onClick={() => update([...selected])}>
          保存
        </button>
      </div>
    </dialog>
  );
}

function Diagnostics() {
  const [data, setData] = useState<Record<string, string>>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    request("/diagnostics")
      .then((value) => {
        if (active) setData(value);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  if (failed)
    return (
      <div role="alert">
        无法读取诊断，请检查本机服务。
        <button
          onClick={() => {
            setFailed(false);
            retry(attempt + 1);
          }}
        >
          重试
        </button>
      </div>
    );
  if (!data) return <p>正在读取版本信息…</p>;
  const preview = JSON.stringify(data, null, 2);
  function download() {
    const url = URL.createObjectURL(
      new Blob([preview], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "Luban-diagnostics.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  return (
    <>
      <div className="prefRow">
        <div>
          <h3>Luban {data.Luban}</h3>
          <p>
            本机服务{data.本机服务} · 模型{data.模型配置} · 命令行{data.命令行}
          </p>
        </div>
      </div>
      <p>最近模型请求 · {data.最近模型请求}</p>
      {data.错误分类 !== "无" && (
        <p role="alert">
          {data.错误分类}。
          {data.错误分类 !== "最近模型请求失败" &&
            "请检查工作目录和运行中的进程。恢复备份前请退出 Luban，保留原件。"}
        </p>
      )}
      <div className="prefRow">
        <div className="diagnosticReport">
          <h3>诊断预览</h3>
          <pre>{preview}</pre>
          <button onClick={download}>导出诊断</button>
        </div>
      </div>
      <details className="retention">
        <summary>升级、卸载与数据保留</summary>
        <p>
          升级前停止任务并退出应用，备份应用数据后再覆盖安装。卸载后保留项目和默认工作区中的文件。
        </p>
        <p>
          应用数据位于{" "}
          {data.系统.startsWith("win32")
            ? "%APPDATA%\\luban"
            : "~/Library/Application Support/luban"}
          。目录配置和会话索引分别存放在 folders.json 和 history.json，会话在
          sessions，用户技能在 skills，加密连接在 connection.bin 或旧版
          deepseek.bin。
        </p>
        <p>
          恢复时请先退出应用，保留原件，再将对应的有效 .bak
          副本复制回原文件名。新版格式请用兼容版本打开。如需彻底清理，请先另存所需资料并核对工作区位置，再手动移除上述应用数据及备份。
        </p>
      </details>
    </>
  );
}
