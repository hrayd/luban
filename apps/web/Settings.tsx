import { useEffect, useId, useRef, useState } from "react";
import { request } from "./client.js";
import { Icon } from "./Icon.js";
import "./settings.css";
import Markdown from "react-markdown";
import recoveryHelp from "../../docs/升级与数据恢复.md?raw";
import type {
  State,
  Connection,
  Preset,
  Provider,
  CertificateInfo,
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
  certificateId?: string;
  library: {
    skills: { name: string; description: string }[];
    warnings: string[];
  };
  theme: "light" | "dark";
  act: (url: string, body?: object) => Promise<void>;
  pending: boolean;
  notice?: string;
  cliPath?: string;
  select: (id: string) => void;
  close: () => void;
};

export function Settings({
  state,
  add,
  certificateId,
  library,
  theme,
  act,
  pending,
  notice,
  cliPath,
  select,
  close,
}: SettingsProps) {
  const [page, go] = useState<(typeof pages)[number]>(pages[0]);
  const [saving, wait] = useState(false);
  const [revoking, confirmRevoke] = useState(false);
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
              certificateId={certificateId}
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
              <p className="prefNote">更改位置不会移动已有文件。</p>
              {state.temporaryAddress && <p>{state.temporaryAddress}</p>}
              {window.lubanWeb && (
                <div className="prefRow">
                  <div>
                    <h3>浏览器授权</h3>
                    {revoking && (
                      <p>
                        所有浏览器将断开连接，未发送的草稿可能丢失。下次需从桌面端重新打开。
                      </p>
                    )}
                  </div>
                  {revoking ? (
                    <>
                      <button
                        disabled={locked}
                        onClick={() => confirmRevoke(false)}
                      >
                        取消
                      </button>
                      <button
                        disabled={locked}
                        onClick={() => {
                          confirmRevoke(false);
                          void act("revoke-browsers", {});
                        }}
                      >
                        确认撤销
                      </button>
                    </>
                  ) : (
                    <button
                      disabled={locked}
                      onClick={() => confirmRevoke(true)}
                    >
                      撤销所有浏览器授权
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          {title === "技能" && (
            <>
              <div className="prefRow">
                <div>
                  <h3>用户技能</h3>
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
                    {cliPath ? (
                      <p role="status">{cliPath} · 未更改 PATH</p>
                    ) : (
                      <button disabled={locked} onClick={() => act("enable-cli")}>
                        在 ~/.local/bin 启用命令行入口
                      </button>
                    )}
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

const capabilityText = (value?: boolean) =>
  value === undefined ? "待验证" : value ? "支持" : "不支持";

function Models({
  info,
  add,
  certificateId,
  running,
  select,
  close,
  busy,
  wait,
}: Pick<SettingsProps, "certificateId" | "add" | "select" | "close"> & {
  info: Connection;
  running: boolean;
  busy: boolean;
  wait: (value: boolean) => void;
}) {
  const [adding, expand] = useState(add || !info.choices.length);
  const [editing, edit] = useState<string | undefined>(
    () => info.choices.find((m) => m.id === certificateId && m.secure)?.group,
  );
  const reviewOnly =
    !!certificateId &&
    !!editing &&
    info.choices.some((m) => m.id === certificateId && m.group === editing);
  const groups = new Map<string, Preset[]>();
  for (const m of info.choices) {
    const group = m.group ?? m.id!;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(m);
  }
  const entries = Array.from(groups, ([group, items]) => ({ group, items }));
  entries.sort(
    (a, b) =>
      Number(!a.items.some((m) => m.id === info.id)) -
        Number(!b.items.some((m) => m.id === info.id)) ||
      a.items[0].provider.localeCompare(b.items[0].provider) ||
      a.group.localeCompare(b.group),
  );
  const defaultGroup = entries.find((e) =>
    e.items.some((m) => m.id === info.id),
  )?.group;
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [error, warn] = useState("");
  async function save(body: object) {
    wait(true);
    warn("");
    try {
      const result: Connection = await request("/model", body);
      if (!("action" in body) && !running) select(result.id!);
      close();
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
        reviewOnly={reviewOnly}
        accounts={Array.from(groups.values(), (v) => v[0])}
        manage={edit}
        defaultId={info.id}
        busy={busy}
        wait={wait}
        save={save}
        error={error}
        reset={() => warn("")}
        cancel={() => {
          if (reviewOnly || add || !info.choices.length) close();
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
      {entries.map(({ group, items }) => {
        const first = items[0];
        const expanded =
          folded[group] ??
          (entries.length === 1 || group === defaultGroup);
        const fallback = items.find((m) => m.id === info.id);
        return (
          <div key={group} className="accountPanel">
            <div className="accountHead">
              <button
                className="foldToggle"
                aria-expanded={expanded}
                aria-label={
                  expanded ? "收起此连接的模型" : "展开此连接的模型"
                }
                onClick={() => setFolded({ ...folded, [group]: !expanded })}
              >
                <Icon name={expanded ? "down" : "right"} />
              </button>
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
                  {first.allowHttp
                    ? " · HTTP"
                    : first.pin
                      ? " · 已信任证书"
                      : ""}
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
            {expanded ? (
              items.map((c) => (
                <div className="accountModel" key={c.id}>
                  <div className="connectionInfo">
                    <h3>
                      {c.model}
                      {c.id === info.id && <small>默认</small>}
                    </h3>
                    <p>
                      工具{c.usedTools ? "已调用" : capabilityText(c.tools)} ·
                      图片{c.usedImage ? "已提交成功" : capabilityText(c.vision)} ·
                      最近请求 · {c.lastRequest ?? "本次启动尚无结果"}
                    </p>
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
                      <RowMenu
                        busy={busy}
                        onDefault={() => save({ action: "default", id: c.id })}
                      />
                    )}
                  </div>
                </div>
              ))
            ) : (
              <div className="accountSummary">
                {items.length} 个模型
                {fallback && " · 默认：" + fallback.model}
              </div>
            )}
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

function RowMenu({
  busy,
  onDefault,
}: {
  busy: boolean;
  onDefault: () => void;
}) {
  const id = useId(),
    trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={trigger}
        className="rowMore"
        aria-label="更多操作"
        aria-haspopup="menu"
        disabled={busy}
        popoverTarget={id}
      >
        <Icon name="more" />
      </button>
      <div
        id={id}
        popover="auto"
        className="rowMenu"
        role="menu"
        onBeforeToggle={(e) => {
          if (e.newState !== "open") return;
          const r = trigger.current!.getBoundingClientRect(),
            box = e.currentTarget;
          box.style.top =
            (r.bottom + 44 <= innerHeight ? r.bottom + 4 : r.top - 40) + "px";
          box.style.left = Math.max(8, r.right - 128) + "px";
        }}
      >
        <button
          role="menuitem"
          disabled={busy}
          onClick={(e) => {
            (e.currentTarget.closest("[popover]") as HTMLElement)?.hidePopover();
            onDefault();
          }}
        >
          设为默认
        </button>
      </div>
    </>
  );
}

function Fingerprint({ value }: { value: string }) {
  return (
    <code>
      {value.match(/.{1,24}/g)?.map((line, index) => (
        <span key={index}>{line}</span>
      ))}
    </code>
  );
}

function ModelForm({
  reviewOnly,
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
  reviewOnly: boolean;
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
  const [allowHttp, allow] = useState(false);
  const [certificate, present] = useState<CertificateInfo>();
  const [pin, trust] = useState(account?.pin);
  const [checking, checkingNow] = useState(false);
  const [verified, markVerified] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

  const endpoint =
    custom && URL.canParse(address) ? new URL(address) : undefined;
  const http =
    endpoint?.protocol === "http:" &&
    !["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
  const secure = account?.secure || endpoint?.protocol === "https:";
  const pending = certificate && pin !== certificate.fingerprint;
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
    (!http || allowHttp) &&
    !pending &&
    (!!account ||
      (!!key.trim() &&
        (custom ? !!address.trim() && !!name.trim() : !!current)));
  const config = custom
    ? { name, baseUrl: address, api, allowHttp: http && allowHttp, pin }
    : { provider: source };
  const destination = account
    ? { edit: account.id, config: pin !== account.pin ? { pin } : undefined }
    : { config, key };
  async function checkCertificate() {
    if (!secure) return true;
    const info: CertificateInfo = await request(
      "/certificate",
      account ? { edit: account.id } : { config },
    );
    if (pin ? pin === info.fingerprint : info.trusted) {
      if (!pin || reviewOnly) present(undefined);
      return true;
    }
    trust(undefined);
    present(info);
    requestAnimationFrame(() => panel.current?.focus());
    return false;
  }
  function clearModels() {
    list([]);
    check([]);
    choose("");
    cancelManual();
    notify("");
    reset();
  }
  function clearKey() {
    allow(false);
    present(undefined);
    trust(undefined);
    set("");
    clearModels();
  }
  function selectModels(ids: string[]) {
    check(ids);
    if (!ids.includes(primary)) choose(ids[0] ?? "");
    reset();
  }
  async function verifyServer() {
    wait(true);
    checkingNow(true);
    markVerified(false);
    notify("");
    reset();
    try {
      markVerified(await checkCertificate());
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e));
    } finally {
      checkingNow(false);
      wait(false);
    }
  }
  useEffect(() => {
    if (reviewOnly) void verifyServer();
  }, []);
  async function discoverModels() {
    if (!ready || busy) return;
    wait(true);
    fetching(true);
    markVerified(false);
    notify("");
    reset();
    try {
      if (!(await checkCertificate())) return;
      const models: ModelOption[] = await request("/models", destination);
      if (!models.length) notify("没有发现可用的对话模型，可手动添加模型 ID。");
      else pick({ models, initial: models.map((m) => m.id) });
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e));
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
      onSubmit={async (e) => {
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
        if (reviewOnly) {
          if (certificate && pin === certificate.fingerprint)
            await save({ action: "trust", id: account!.id, config: { pin } });
          return;
        }
        await save({
          ...(account
            ? destination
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
            <p>
              {account.host}{" "}
              {account.secure && !certificate && (
                <button
                  type="button"
                  className="checkServer"
                  onClick={verifyServer}
                >
                  {checking
                    ? "验证中…"
                    : verified
                      ? "证书验证通过"
                      : "验证服务器证书"}
                </button>
              )}
            </p>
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
                  {http && (
                    <div className="connectionTrust">
                      <label>
                        <input
                          type="checkbox"
                          checked={allowHttp}
                          onChange={(e) => allow(e.target.checked)}
                        />
                        允许使用 HTTP 连接
                      </label>
                      <p>
                        API Key 和会话内容将以明文传输，请仅在可信网络中使用。
                      </p>
                    </div>
                  )}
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
        {(certificate || (!reviewOnly && account?.pin)) && (
          <div className="connectionTrust" tabIndex={-1} ref={panel}>
            {certificate ? (
              <>
                <b>
                  {account?.pin && account.pin !== certificate.fingerprint
                    ? "服务器证书已变更"
                    : "无法验证服务器证书"}
                </b>
                <p>
                  服务器　{certificate.host}
                  <br />
                  签发者　<bdi>{certificate.issuer}</bdi>
                  <br />
                  {"有效至　" +
                    new Date(certificate.expires).toLocaleDateString("zh-CN")}
                </p>
                <details open>
                  <summary>SHA-256 指纹</summary>
                  <Fingerprint value={certificate.fingerprint} />
                </details>
                <label>
                  <input
                    type="checkbox"
                    checked={!pending}
                    onChange={(e) => {
                      trust(
                        e.target.checked ? certificate.fingerprint : undefined,
                      );
                    }}
                  />
                  已核对指纹，信任此服务器证书
                </label>
                {!reviewOnly && account?.pin && (
                  <button
                    type="button"
                    onClick={() => {
                      present(undefined);
                      trust(account.pin);
                    }}
                  >
                    保留原证书
                  </button>
                )}
              </>
            ) : (
              <>
                <details>
                  <summary>
                    {pin ? "已信任证书" : "保存后撤销信任"} · SHA-256 指纹
                  </summary>
                  <Fingerprint value={account!.pin!} />
                </details>
                <button
                  type="button"
                  onClick={() => {
                    markVerified(false);
                    trust(pin ? "" : account?.pin);
                  }}
                >
                  {pin ? "撤销信任" : "取消撤销"}
                </button>
              </>
            )}
          </div>
        )}
        {!reviewOnly && (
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
        )}
        {message && <p role="alert">{message}</p>}
        {!reviewOnly && (
          <>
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
                  <select
                    value={primary}
                    onChange={(e) => choose(e.target.value)}
                  >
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
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="formActions">
          <button type="button" onClick={cancel}>
            取消
          </button>
          <button
            type="submit"
            disabled={
              !ready ||
              !checked.length ||
              !!entry.trim() ||
              (reviewOnly && !certificate)
            }
          >
            {busy && !loading && !checking ? "保存中…" : "保存"}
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
        <summary>升级、卸载与数据恢复帮助</summary>
        <p>
          {data.系统.startsWith("win32")
            ? "%APPDATA%\\luban"
            : "~/Library/Application Support/luban"}
        </p>
        <Markdown>{recoveryHelp}</Markdown>
      </details>
    </>
  );
}
