import { Type } from "typebox";
import {
  defineTool,
  type SessionManager,
} from "@earendil-works/pi-coding-agent";

export const intentKind = "luban.intent.v1";
export type Intent = {
  goal?: { id: string; message: string; length: number; original?: string };
  status?: "active" | "blocked" | "paused" | "completed";
  permission?: import("../../packages/protocol/index.js").ComposerMode["permission"];
  plan?: boolean;
  planId?: string;
};

export function readIntent(manager: SessionManager): Intent {
  const entry = manager
    .getBranch()
    .findLast((e) => e.type === "custom" && e.customType === intentKind);
  return entry?.type === "custom" ? (entry.data as Intent) : {};
}

export function bindGoal(manager: SessionManager, id: string, body: string) {
  const first = manager
    .getBranch()
    .findLast((e) => e.type === "message" && e.message.role === "user");
  if (!first) throw Error("目标消息不可用");
  const goal = {
    id,
    message: first.id,
    length: body.length,
    original: body.startsWith("/skill:") ? body : undefined,
  };
  return goal;
}

export function originalGoal(
  manager: SessionManager,
  goal: NonNullable<Intent["goal"]>,
) {
  const entry = manager.getEntry(goal.message);
  if (entry?.type !== "message" || entry.message.role !== "user") return;
  const body = entry.message.content;
  const text =
    typeof body === "string"
      ? body
      : body
          .filter((c) => c.type === "text")
          .map((c) => c.text)
          .join("");
  return goal.original ?? text.slice(0, goal.length);
}

export const planMarker = "[[LUBAN_PLAN_READY]]";
export function planText(text: string) {
  const trimmed = text.trimEnd();
  const lines = trimmed.split(/\r?\n/);
  if (lines.pop() !== planMarker) return;
  const body = lines.join("\n").trimEnd();
  if (!body.trim() || body.includes(planMarker) || /[?？]$/.test(body)) return;
  if ((body.match(/^\s*(?:```|~~~)/gm)?.length ?? 0) % 2 !== 0) return;
  return body;
}

export function submissionError(manager: SessionManager) {
  const last = manager
    .getBranch()
    .findLast((e) => e.type === "message" && e.message.role === "assistant");
  if (last?.type !== "message" || last.message.role !== "assistant")
    return "missing_call";
  if (last.message.stopReason === "length") return "truncated_call";
  if (last.message.content.filter((c) => c.type === "toolCall").length !== 1)
    return "multiple_tool_calls";
}

export function planTool(manager: SessionManager, run: string) {
  return defineTool({
    name: "submit_plan",
    label: "提交计划",
    description:
      "单独提交完整计划供用户评审。提交后等待用户决定，不能开始执行。",
    parameters: Type.Object({
      plan: Type.String({ description: "完整 Markdown 计划" }),
    }),
    async execute(_, { plan }, signal) {
      if (signal?.aborted) throw Error("已停止");
      const problem = submissionError(manager) || !plan.trim();
      return {
        content: [
          {
            type: "text" as const,
            text: problem ? "请单独提交非空的完整计划。" : plan,
          },
        ],
        details: { run, submitted: !problem },
        terminate: !problem,
      };
    },
  });
}
