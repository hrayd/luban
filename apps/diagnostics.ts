import { failures } from "./host/outcome.js";
import { randomUUID } from "node:crypto";
import { release } from "node:os";

// Construct from runtime metadata and flags only. Never serialize state or errors.
export function report(
  version: string,
  flags: {
    failure?: "启动失败" | "意外退出" | "数据目录不可写" | "组件版本不匹配";
    request?: string;
    system?: string;
    pi?: string;
    cli?: boolean;
    folders?: boolean;
    history?: boolean;
    session?: boolean;
    connection?: boolean;
    configured?: boolean;
    persistent?: boolean;
    interrupted?: boolean;
  },
) {
  const safe = (v?: string) => (v && /^\d+(\.\d+){1,3}$/.test(v) ? v : "未知");
  const request =
    flags.request === "成功" ||
    !flags.request ||
    Object.values(failures).includes(flags.request)
      ? flags.request
      : failures.unknown;
  const errors: string[] = [];
  if (flags.failure) errors.push(flags.failure);
  if (flags.folders) errors.push("目录配置异常");
  if (flags.history) errors.push("会话索引异常");
  if (flags.session) errors.push("会话格式异常");
  if (flags.connection) errors.push("模型配置不可读");
  if (flags.interrupted) errors.push("上次运行中断");
  if (request && request !== "成功") errors.push("最近模型请求失败");
  return {
    Luban: safe(version),
    系统: [
      process.platform,
      process.arch,
      safe(flags.system ?? release().split("-")[0]),
    ].join(" "),
    Electron: safe(process.versions.electron),
    Node: safe(process.versions.node),
    Pi: safe(flags.pi),
    本机服务: flags.failure ? "已停止" : "运行中",
    命令行: flags.failure ? "未检查" : flags.cli ? "服务就绪" : "未启用",
    模型配置: flags.failure
      ? "未检查"
      : flags.connection
        ? "已保护"
        : !flags.configured
          ? "未配置"
          : flags.persistent
            ? "已保存"
            : "仅本次",
    最近模型请求: request ?? "本次启动尚无结果",
    错误分类: errors.join("、") || "无",
    时间: new Date().toISOString(),
    追踪标识: randomUUID(),
  };
}
