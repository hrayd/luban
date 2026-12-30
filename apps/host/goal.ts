import { submissionError } from "./intent.js";
import {
  defineTool,
  type AgentSession,
  type ContextEvent,
  type AgentBeforeSettleEvent,
  type AgentBeforeSettleEventResult,
  type ResourceLoader,
  type SessionManager,
} from "@earendil-works/pi-coding-agent";
import { statSync } from "node:fs";
import { resolve, relative } from "node:path";
import { target } from "./tools.js";
import { Type, type Static } from "typebox";

const schema = Type.Object({
  status: Type.Union([Type.Literal("completed"), Type.Literal("blocked")]),
  result: Type.String({
    description: "给用户的最终答复或阻塞原因及需要的信息",
  }),
});
export const deliveryKind = "luban.goal-result.v1";
export type Delivery = {
  entry: string;
  status: "completed" | "blocked";
  run: string;
};
export class Goal {
  delivery(): Delivery | undefined {
    if (this.paused || this.stopped()) return;
    const end = this.manager.getBranch().findLast((e) => e.type === "message");
    if (
      !end ||
      end.message.role !== "toolResult" ||
      end.message.toolName !== "finish_goal" ||
      end.message.isError
    )
      return;
    const d = end.message.details as Partial<Delivery> | undefined;
    if (
      d?.run !== this.token ||
      !(d.status === "completed" || d.status === "blocked")
    )
      return;
    return { entry: end.id, run: this.token, status: d.status };
  }

  // Count extra requests separately from failed tool batches.
  private reminders = 0;
  private failures = 0;
  paused?: string;
  pause(reason: string) {
    if (this.paused || this.stopped()) return;
    this.paused = reason;
    this.interrupt();
  }
  private readonly calls = new Map<string, Record<string, unknown>>();
  private readonly reads = new Set<string>();
  private readonly office = new Set<string>();
  observe(m: AgentSession["messages"][number]) {
    if (m.role === "assistant")
      for (const c of m.content)
        if (c.type === "toolCall") this.calls.set(c.id, c.arguments);
    if (m.role !== "toolResult") return;
    const args = this.calls.get(m.toolCallId);
    this.calls.delete(m.toolCallId);
    if (
      m.isError ||
      (m.toolName === "finish_goal" &&
        (m.details as { status?: string })?.status === "invalid")
    ) {
      if (++this.failures >= 3)
        this.pause("目标已暂停，连续操作未取得进展。请核对后继续。");
      return;
    }
    if (!args) return;
    const d = m.details as
      | {
          output?: string;
          truncated?: boolean;
          truncation?: { truncated?: boolean };
        }
      | undefined;
    const path = m.toolName === "office_write" ? d?.output : args.path;
    if (typeof path !== "string") return;
    const file = resolve(this.cwd, path);
    if (["write", "edit", "office_write"].includes(m.toolName)) {
      this.failures = 0;
      this.reads.delete(file);
      if (m.toolName === "office_write") this.office.add(file);
    } else if (
      (m.toolName === "office_read" ||
        (m.toolName === "read" && !this.office.has(file))) &&
      !d?.truncated &&
      !d?.truncation?.truncated
    ) {
      if (!this.reads.has(file)) this.failures = 0;
      this.reads.add(file);
    }
  }
  private verify(args: Static<typeof schema>) {
    const reason = submissionError(this.manager);
    if (reason)
      return {
        reason,
        message:
          reason === "truncated_call"
            ? "声明被截断，请精简后单独重提。"
            : "请单独重提目标结果，复用仍有效的验证。",
      };
    if (!args.result.trim())
      return {
        reason: "empty_result",
        message: "请仅补充非空答复并重提，无需重复已完成的操作。",
      };
    if (args.status === "blocked") return;
    for (const file of this.office) {
      const path = relative(this.cwd, file);
      try {
        if (!statSync(target(this.cwd, path)).isFile()) throw Error();
      } catch {
        return {
          reason: "output_unavailable",
          message: "办公文件已不可用，请核对成果：" + path,
        };
      }
      if (!this.reads.has(file))
        return {
          reason: "missing_readback",
          message: "请先回读另存的办公文件：" + path,
        };
    }
  }
  constructor(
    readonly manager: SessionManager,
    readonly stopped: () => boolean,
    readonly token: string,
    readonly cwd: string,
    readonly interrupt: () => void,
  ) {}
  beforeSettle(
    event: AgentBeforeSettleEvent,
  ): AgentBeforeSettleEventResult | undefined {
    if (
      this.paused ||
      this.stopped() ||
      event.outcome !== "completed" ||
      event.context.pendingMessages.length
    )
      return;
    const last = event.context.contextMessages.at(-1);
    if (last?.role !== "assistant" || last.stopReason !== "stop") return;
    if (this.reminders >= 2) {
      this.paused = "目标已暂停，尚未确认完成。请核对进度后继续。";
      return;
    }
    this.reminders++;
    return {
      entries: [
        ...event.entries,
        {
          type: "custom_message",
          customType: "luban.goal-check",
          details: { run: this.token },
          display: false,
          content:
            "对照原目标和补充核实剩余工作。复用仍有效的结果，只做缺少的步骤。已完成或确需用户介入时，单独调用 finish_goal。",
        },
      ],
      continue: true,
    };
  }
  tool() {
    return defineTool({
      name: "finish_goal",
      label: "提交目标结果",
      description:
        "单独调用。提交最终答复，或说明阻塞原因和需要用户提供的信息。",
      parameters: schema,
      execute: async (_id, args, signal) => {
        if (this.paused || this.stopped() || signal?.aborted)
          throw Error("已停止");
        const problem = this.verify(args);
        return {
          content: [
            { type: "text" as const, text: problem?.message ?? args.result },
          ],
          details: {
            run: this.token,
            status: problem ? "invalid" : args.status,
            ...(problem && { reason: problem.reason }),
          },
          terminate: !problem,
        };
      },
    });
  }
}

// Keep the resource loader isolated. No package discovery or external factories.
export function goalExtensions(
  goal?: Goal,
  getOriginal?: () => string | undefined,
  hasReminders = false,
): ReturnType<ResourceLoader["getExtensions"]>["extensions"] {
  if (!goal && !getOriginal && !hasReminders) return [];
  const path = "<inline:luban-goal>";
  const handlers = new Map<string, ((e: unknown) => Promise<unknown>)[]>();
  if (goal)
    handlers.set("agent_before_settle", [
      async (e) => goal.beforeSettle(e as AgentBeforeSettleEvent),
    ]);
  handlers.set("context", [
    async (e) => {
      // The first user entry is bound after session creation. A later step
      // of this same run may already be using a compacted context.
      const original = getOriginal?.();
      const incoming = (e as ContextEvent).messages;
      const messages = incoming.filter(
        (m) =>
          m.role !== "custom" ||
          m.customType !== "luban.goal-check" ||
          (goal && (m.details as { run?: string })?.run === goal.token),
      );
      if (
        original &&
        !messages.some(
          (m) =>
            m.role === "user" &&
            (typeof m.content === "string"
              ? m.content
              : m.content.find((b) => b.type === "text")?.text
            )?.startsWith(original),
        )
      ) {
        const at = messages.findLastIndex((m) => m.role === "user");
        messages.splice(at < 0 ? 0 : at, 0, {
          role: "custom",
          customType: "luban.goal-original",
          display: false,
          content: "原始用户目标：" + original,
          timestamp: Date.now(),
        });
      }
      return { messages };
    },
  ]);
  return [
    {
      path,
      resolvedPath: path,
      sourceInfo: {
        path,
        scope: "temporary",
        origin: "top-level",
        source: "inline",
      },
      handlers,
      tools: new Map(),
      commands: new Map(),
      flags: new Map(),
      messageRenderers: new Map(),
      shortcuts: new Map(),
    },
  ];
}
