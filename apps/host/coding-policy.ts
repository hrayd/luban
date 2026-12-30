import {
  clampThinkingLevel,
  getSupportedThinkingLevels,
} from "@earendil-works/pi-ai/compat";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { Builtin } from "./connection.js";

// Experiment factors are supplied directly by the evaluation harness, never by a client.
export type CodingTrial = "A" | "B" | "C" | "D";
const baseline = { thinkingLevel: "off" as const, append: [] as string[] };
const officeSkill = /^\/skill:(xlsx|docx|pdf|weekly-report)(?:\s|$)/;

export function codingPolicy(
  trial: CodingTrial | undefined,
  model: Builtin,
  active: Pick<ToolDefinition, "name" | "promptGuidelines">[],
  text: string,
) {
  if (
    !trial ||
    trial === "A" ||
    !active.length ||
    officeSkill.test(text.trimStart())
  )
    return baseline;
  let thinkingLevel: "off" | "low" | "medium" = "off";
  if (trial === "C" || trial === "D") {
    const levels = getSupportedThinkingLevels(model);
    const current = levels.indexOf(clampThinkingLevel(model, "off"));
    // Asking Pi to clamp an unsupported medium can raise it to high.
    for (const level of ["medium", "low"] as const) {
      if (levels.indexOf(level) > current) {
        thinkingLevel = level;
        break;
      }
    }
  }
  return {
    thinkingLevel,
    append: trial === "B" || trial === "D" ? toolGuidance(active) : [],
  };
}

export function toolGuidance(
  active: Pick<ToolDefinition, "name" | "promptGuidelines">[],
) {
  const guidelines = new Set<string>();
  for (const tool of active) {
    if (!["read", "write", "edit"].includes(tool.name)) continue;
    for (const rule of tool.promptGuidelines ?? [])
      if (rule.trim()) guidelines.add(rule.trim());
  }
  return guidelines.size
    ? [
        "以下规范适用于源码与普通文本。处理办公文件时遵循对应技能和办公工具限制。",
        ...guidelines,
      ]
    : [];
}
