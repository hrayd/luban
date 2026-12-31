import { BrowserTrust } from "./browser-trust.js";
import { references } from "./references.js";
import { VERSION } from "@earendil-works/pi-coding-agent";
import { report } from "../diagnostics.js";
import { serveCli, installCli } from "./cli.js";
import Fastify from "fastify";
import serve from "@fastify/static";
import { randomBytes } from "node:crypto";
import type { ServerResponse } from "node:http";

import { Notice } from "./folders.js";
import { discover, userSkills } from "./skills.js";
import { Work, Occupied } from "./work.js";
import type {
  MaterialRequest,
  MaterialResult,
  WebTarget,
  ComposerMode,
  Picture,
  ThinkingLevel,
  Config,
  ModelOption,
} from "../../packages/protocol/index.js";
import { providers, type Link } from "./connection.js";
const nonce = () => randomBytes(32).toString("hex");
export async function listen(
  web: string,
  link?: Link,
  options?: {
    webPort?: number;
    system?: string;
    version?: string;
    cli?: string;
    activity?: (running: boolean) => void;
    material?: (input: MaterialRequest) => Promise<MaterialResult>;
    pick?: (title: string, trustPath?: string) => Promise<string | undefined>;
    data: string;
    parent: string;
    open: (dir: string) => void;
  },
) {
  const api = Fastify({ bodyLimit: 1024 * 1024 });
  const tickets = new Map<
      string,
      { expiry: number; browser: boolean; target?: WebTarget }
    >(),
    clients = new Map<string, { expiry: number; browser: boolean }>();
  const trust = options?.webPort ? new BrowserTrust(options.data) : undefined;
  let temporary = false;
  function issue(browser: boolean) {
    const now = Date.now();
    for (const [id, item] of clients)
      if (item.expiry <= now) clients.delete(id);
    const token = nonce();
    clients.set("Bearer " + token, { browser, expiry: now + 12 * 3600000 });
    return token;
  }
  const streams = new Map<ServerResponse, boolean>();
  let origin = "";
  function ticket(target?: WebTarget, browser = true) {
    const now = Date.now();
    for (const [id, entry] of tickets)
      if (entry.expiry <= now) tickets.delete(id);
    const key = nonce();
    tickets.set(key, { expiry: now + 30000, browser, target });
    return origin + "/#" + key;
  }
  let running = false,
    closingHost = false;
  const receipts = new Map<string, string>();
  function notify() {
    if (work && work.running !== running) {
      running = work.running;
      options?.activity?.(running);
    }
    if (closingHost) return;
    for (const res of streams.keys())
      if (!res.writableEnded && !res.destroyed) res.write("data: update\n\n");
  }
  api.addHook("onRequest", async (req, res) => {
    res.header(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    res
      .header("Cache-Control", "no-store")
      .header("Referrer-Policy", "no-referrer");
    if (closingHost) return res.code(503).send();
    const h = req.headers;
    if (
      h.host !== origin.slice(7) ||
      (h.origin && h.origin !== origin) ||
      (h["sec-fetch-site"] &&
        !["same-origin", "none"].includes(String(h["sec-fetch-site"])))
    )
      return res.code(403).send();
    if (req.routeOptions.url?.startsWith("/api/")) {
      if (req.method === "POST" && h.origin !== origin)
        return res.code(403).send();
      if (
        ["/api/pair", "/api/challenge", "/api/resume"].includes(
          req.routeOptions.url,
        )
      )
        return;
      if ((clients.get(h.authorization || "")?.expiry || 0) <= Date.now())
        return res.code(401).send();
    }
  });
  api.post<{ Body: { key: string } }>("/api/challenge", async (req, res) => {
    const challenge = !temporary && trust?.challenge(req.body?.key);
    return challenge ? { challenge } : res.code(401).send();
  });
  api.post<{ Body: { challenge: string; signature: string } }>(
    "/api/resume",
    async (req, res) => {
      if (temporary || !trust?.accept(req.body?.challenge, req.body?.signature))
        return res.code(401).send();
      return { token: issue(true) };
    },
  );
  api.post("/api/revoke-browsers", async (req, res) => {
    if (clients.get(req.headers.authorization!)?.browser !== false)
      return res.code(403).send();
    trust?.revoke();
    for (const [id, item] of tickets) if (item.browser) tickets.delete(id);
    for (const [id, item] of clients) if (item.browser) clients.delete(id);
    for (const [stream, browser] of streams) if (browser) stream.end();
    return {};
  });
  api.post<{ Body: { ticket: string; key?: string } }>(
    "/api/pair",
    async (req, res) => {
      const key = req.body?.ticket,
        entry = tickets.get(key);
      tickets.delete(key);
      if (!entry || entry.expiry <= Date.now()) return res.code(401).send();
      let warning;
      if (entry.browser && trust && !temporary) {
        try {
          trust.remember(req.body.key!);
        } catch {
          warning = "无法记住此浏览器。下次请从 Luban 桌面端打开。";
        }
      }
      const token = issue(entry.browser);
      const target = entry.target;
      if (target?.project && work) {
        try {
          // Also resolve temporary bindings for a blank session in an existing directory.
          const cwd = work.folders.resolve(target.project);
          return { token, warning, target: { ...target, cwd } };
        } catch {
          // Keep pairing usable if the project disappeared between click and pairing.
        }
      }
      return { token, warning, target };
    },
  );
  api.get("/api/skills", async () => {
    if (!options) throw Error();
    const { skills, warnings } = discover(options.data);
    return {
      skills: skills.map(({ name, description }) => ({ name, description })),
      warnings,
    };
  });
  api.post("/api/skills", async () => {
    if (!options) throw Error();
    options.open(userSkills(options.data));
    return {};
  });
  api.post("/api/enable-cli", async () => {
    if (!options?.cli || !closeCli) throw Error();
    return { path: installCli(options.cli) };
  });
  api.get("/api/catalog", async () => providers);
  api.post<{ Body: { config?: Config; edit?: string } }>(
    "/api/certificate",
    async ({ body }) => {
      if (!link) throw Error();
      return link.certificate(body.config, body.edit);
    },
  );
  api.post<{ Body: { key: string; config?: Config; edit?: string } }>(
    "/api/models",
    async ({ body }) => {
      if (!link) throw Error();
      return link.models(body.key, body.config, body.edit);
    },
  );
  let savingModel = false;
  api.post<{
    Body: {
      key: string;
      model: string;
      config?: Config;
      models?: ModelOption[];
      edit?: string;
      action?: "default" | "remove" | "thinking" | "trust";
      thinking?: ThinkingLevel | null;
      id: string;
    };
  }>("/api/model", async (req, res) => {
    if (!link || savingModel)
      return res.code(409).send({ message: "请等待连接保存完成" });
    savingModel = true;
    try {
      const { action, id, key, model, config } = req.body;
      if (action === "remove")
        await Promise.all(
          link.members(id).map((m) => work?.stopConnection(m.id)),
        );
      const error =
        action === "trust"
          ? await link.updatePin(
              id,
              config?.pin ?? "",
              (id) => !!work?.usesConnection(id),
            )
          : action === "thinking"
            ? await link.setThinking(id, req.body.thinking)
            : action
              ? await link.manage(id, action === "remove")
              : req.body.models && (config || req.body.edit)
                ? await link.configure(
                    key,
                    model,
                    config,
                    req.body.models,
                    req.body.edit,
                    (id) => !!work?.usesConnection(id),
                  )
                : await link.configureOne(key, model, config);
      if (error) return res.code(400).send({ message: error });
      notify();
      return link.status();
    } finally {
      savingModel = false;
    }
  });
  const work = options && new Work(options.data, options.parent, notify, link);
  api.get("/api/diagnostics", async () => {
    const status = link?.status();
    return report(options?.version ?? "", {
      system: options?.system,
      pi: VERSION,
      request: link?.lastRequest,
      cli: !!closeCli,
      folders: !!work?.folders.warning,
      history: !!work?.warning,
      session: work?.sessionBlocked,
      connection: !!link?.warning,
      configured: status?.configured,
      persistent: status?.persistent,
      interrupted: work?.history().some((h) => h.interrupted),
    });
  });
  api.post<{ Body: { id: string } }>("/api/blank", async ({ body }) =>
    work?.folders.draft(work.directory(body.id)),
  );
  api.post<{ Body: { action: string; id: string } }>(
    "/api/folder",
    async ({ body }) => {
      if (!work || !options?.pick) throw Error();
      const { action, id } = body;
      if (action === "reveal") {
        if (!work.folders.list().some((folder) => folder.id === id))
          throw new Notice("项目入口已移除，请重新选择。");
        options.open(work.folders.resolve(id));
        return {};
      }
      if (action === "remove") work.folders.remove(id);
      else if (action === "project" || action === "recent") {
        const pick = options.pick;
        const path =
          action === "project" ? await pick("选择项目文件夹") : undefined;
        if (action === "project" && !path) return {};
        const result = await work.folders.openProject(
          path ? { path } : { id },
          async (cwd) => (await pick("信任此文件夹吗？", cwd)) === cwd,
        );
        if (result) notify();
        return result ?? {};
      } else {
        if (action !== "parent" && action !== "relocate") throw Error();
        const path = await options.pick(
          action === "parent" ? "选择默认工作区位置" : "选择原目录",
        );
        if (!path) return {};
        if (action === "relocate") work.relocate(id, path);
        else {
          const result = work.folders.choose(path, true);
          notify();
          return result;
        }
      }
      notify();
      return {};
    },
  );
  api.post<{ Body: { action: string; id: string; title: string } }>(
    "/api/history",
    async ({ body }) => {
      if (!work) throw Error();
      if (body.action === "rename") work.rename(body.id, body.title);
      else if (body.action === "delete") work.remove(body.id);
      else throw Error();
      return {};
    },
  );
  api.post<{ Body: { id: string; goalId: string } }>(
    "/api/exit-goal",
    async ({ body }) => {
      if (!work) throw Error();
      work.exitGoal(body.id, body.goalId);
      return {};
    },
  );
  api.post<{ Body: { desktop?: boolean } }>(
    "/api/dismiss-web-tip",
    async ({ body }) => {
      work?.folders.dismissWebTip(body?.desktop === true);
      notify();
      return {};
    },
  );
  api.post<{ Body: { theme: string } }>("/api/theme", async ({ body }) => {
    work?.folders.setTheme(body.theme);
    notify();
    return {};
  });
  api.setErrorHandler((err, req, res) =>
    res.code(400).send({
      owner: err instanceof Occupied ? err.owner : undefined,
      message:
        err instanceof Notice
          ? err.message
          : req.routeOptions.url === "/api/send" &&
              err instanceof Error &&
              "statusCode" in err &&
              err.statusCode === 413
            ? "发送内容过大，请减少图片或分次发送。"
            : "无法完成操作，请核对工作目录、会话状态和模型设置。",
    }),
  );
  api.get<{ Querystring: { id?: string } }>(
    "/api/state",
    async ({ query }) => ({
      connection: link?.status(),
      cli: closeCli ? options?.cli : undefined,
      theme: work?.folders.theme,
      webTipDismissed: work?.folders.webTipDismissed,
      desktopTipDismissed: work?.folders.desktopTipDismissed,
      parent: work?.folders.parent,
      projects: work?.folders.list(),
      warning:
        [
          work?.warning || work?.folders.warning || link?.warning,
          temporary &&
            "端口 " +
              options?.webPort +
              " 已被占用，本次使用临时地址，原书签暂不可用。",
        ]
          .filter(Boolean)
          .join(" ") || undefined,
      history: work?.history(),
      view:
        query.id && work?.history().some((e) => e.id === query.id)
          ? work?.view(query.id)
          : undefined,
    }),
  );
  api.post<{
    Body: {
      id?: string;
      project?: string;
      parent?: string;
      prefix?: string;
      keyword?: string;
    };
  }>("/api/references", async ({ body }, reply) => {
    if (!work) throw Error();
    const root = body.id
      ? work.directory(body.id)
      : body.project
        ? work.folders.resolve(body.project)
        : work.folders.existingDefault(body.parent);
    return {
      items: root
        ? await references(
            root,
            body.prefix,
            body.keyword,
            () => reply.raw.destroyed,
          )
        : [],
    };
  });
  api.post<{
    Body: {
      id?: string;
      preview?: string;
      mode?: ComposerMode;
      materials?: string[];
      executePlan?: string;
      receipt?: string;
      project?: string;
      parent?: string;
      text: string;
      model: string;
      connectionId: string;
      previous?: string;
      compact?: boolean;
      images?: Picture[];
    };
  }>("/api/send", { bodyLimit: 64 * 1024 * 1024 }, async ({ body }, res) => {
    if (!link || !work || typeof body.text !== "string") throw Error();
    const target = link.find(body.connectionId);
    if (
      !target ||
      target.id !== body.connectionId ||
      target.config.model !== body.model ||
      savingModel
    )
      throw new Notice("连接已变化或正在保存，请核对发送目标");
    if (body.id && work.view(body.id).connectionId !== body.previous)
      throw new Notice("会话已切换连接，请重新核对历史");
    const key = body.receipt;
    if (key && (typeof key !== "string" || key.length > 64)) throw Error();
    if (key && receipts.has(key)) return { id: receipts.get(key) };
    const id = work.start(
      body.text,
      target.key,
      body.id,
      link.current(target.id),
      body.project,
      {
        expected: body.parent,
        preview: body.preview,
        connectionId: target.id,
        allowTools: target.config.tools,
        mode: body.mode,
        materials: body.materials,
        executePlan: body.executePlan,
        compact: body.compact,
        images: body.images,
      },
    );
    if (key) {
      receipts.set(key, id);
      if (receipts.size > 512) receipts.delete(receipts.keys().next().value!);
    }
    return { id };
  });
  api.get<{ Querystring: { key: string } }>(
    "/api/receipt",
    async ({ query }) => ({ id: receipts.get(query.key) }),
  );
  api.post<{
    Body: {
      id: string;
      runId: string;
      mode: "steer" | "followUp";
      text: string;
    };
  }>("/api/supplement", async ({ body }) => {
    if (!work) throw Error();
    await work.supplement(body.id, body.runId, body.mode, body.text);
    return {};
  });
  api.post<{ Body: { id: string; runId: string } }>(
    "/api/stop",
    async ({ body }) => {
      if (!body.runId) throw Error();
      await work?.stop(body.id, body.runId);
      return {};
    },
  );
  api.post<{ Body: { id: string; request: string; yes: boolean } }>(
    "/api/decide",
    async ({ body }) => {
      if (
        typeof body.yes !== "boolean" ||
        !work?.decide(body.id, body.request, body.yes === true)
      )
        throw new Notice("此确认已失效或已由其他窗口处理，请查看最新结果。");
      return {};
    },
  );
  api.post("/api/material/choose", async () => {
    if (!options?.material) throw Error();
    const result = await options.material({ action: "choose" });
    if (result.error) throw new Notice(result.error);
    return result.selections;
  });
  api.post<{
    Body: Parameters<Work["importText"]>[0] & {
      selection?: string;
      data?: string;
    };
  }>("/api/import", { bodyLimit: 17 * 1024 * 1024 }, async ({ body }) => {
    if (!body.selection && body.data === undefined)
      return work?.importText(body);
    if (!work || !options?.material) throw Error();
    const result = await options.material(
      body.selection
        ? { action: "read", selection: body.selection }
        : { action: "paste", name: body.name, data: body.data! },
    );
    if (result.error) throw new Notice(result.error);
    if (result.picture) return result;
    if (!result.name) throw Error();
    const imported = work.importText({
      ...body,
      name: result.name,
      text: result.text,
      binary: result.binary,
    });
    return {
      ...imported,
      original: result.name,
      token: result.token,
      thumbnail: result.thumbnail,
      excerpt: result.text?.slice(0, 600),
    };
  });
  api.post<{ Body: { token?: string; picture?: Picture } }>(
    "/api/material/open",
    { bodyLimit: 14 * 1024 * 1024 },
    async ({ body }) => {
      if (!options?.material) throw Error();
      const result = await options.material(
        body.picture
          ? { action: "preview", picture: body.picture }
          : { action: "open", token: body.token ?? "" },
      );
      if (result.error) throw new Notice(result.error);
      return {};
    },
  );
  api.post<{ Body: { id: string; path?: string } }>(
    "/api/open",
    async ({ body }) => {
      if (work) options?.open(work.locate(body.id, body.path));
      return {};
    },
  );
  api.get("/api/events", (req, res) => {
    res.hijack();
    const out = res.raw;
    out.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
    });
    const client = clients.get(req.headers.authorization!)!;
    streams.set(out, client.browser);
    out.write("data: ready\n\n");
    const expiry = setTimeout(() => out.end(), client.expiry - Date.now());
    out.on("close", () => {
      streams.delete(out);
      clearTimeout(expiry);
    });
  });
  await api.register(serve, { root: web });
  const bind = (port: number) => api.listen({ host: "127.0.0.1", port });
  try {
    origin = await bind(options?.webPort ?? 0);
  } catch (e) {
    if (!options?.webPort || (e as NodeJS.ErrnoException).code !== "EADDRINUSE")
      throw e;
    temporary = true;
    origin = await bind(0);
  }
  const closeCli =
    options?.cli && work && link
      ? await serveCli(
          options.data,
          work,
          link,
          () => savingModel || closingHost,
        ).catch(() => undefined)
      : undefined;
  return {
    ticket,
    origin,
    notify,
    async close() {
      closingHost = true;
      closeCli?.();
      for (const s of streams.keys()) s.end();
      streams.clear();
      const closing = api.close();
      await work?.shutdown();
      await closing;
    },
  };
}
