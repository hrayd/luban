import { pathToFileURL } from "node:url";
import { answer } from "./response.mjs";
import { existsSync } from "node:fs";
import { join } from "node:path";
let counter = 0;
const localFetch = globalThis.fetch;
const tlsOrigin = /^--fixture-tls=(https:\/\/127\.0\.0\.1:\d+)$/.exec(process.argv[3])?.[1];
globalThis.fetch = async (url, options) => {
  if (tlsOrigin && new URL(url).origin === tlsOrigin) return localFetch(url, options);
  if (!String(url).startsWith("https://api.deepseek.com")) throw Error();
  if (String(url) === "https://api.deepseek.com/models") {
    const auth = new Headers(options.headers).get("authorization");
    if (!auth || auth.includes("invalid-token"))
      return new Response(null, { status: 401 });
    return Response.json({
      data: [
        { id: "deepseek-flash" },
        { id: "deepseek-v4-pro" },
        { id: "fiction-chat-new" },
        { id: "fiction-embedding" },
      ],
    });
  }
  if (JSON.parse(options.body).messages?.[0]?.content?.startsWith?.("Create a concise title for a Luban conversation"))
    return answer(String(options.body).includes("验证当前模型") ? "模型连接核对" : "");
  if (String(options.body).includes("验证当前模型"))
    return answer("当前模型 " + JSON.parse(options.body).model);
  if (String(options.body).includes("pg-integration")) {
    const {tools, messages}=JSON.parse(options.body)
    const names=tools.map(t=>t.function.name)
    if(!names.includes("finish_goal")){
      if(names.includes("write")||names.includes("bash"))throw Error("Plan tool leak")
      if(!names.includes("submit_plan"))throw Error("missing plan tool")
      const revised=JSON.stringify(messages.at(-1)).includes("修改意见")
      return answer("",{plan:revised?"核对编号并汇总，另存后复查。":"核对编号并汇总。"},"submit_plan")
    }
    if(!JSON.stringify(messages).includes("另存后复查")||!JSON.stringify(messages.at(-1)).includes("执行刚才确认的计划"))throw Error("unconfirmed")
    return answer("",{status:"completed",result:"核对完成，合计 42 件。"},"finish_goal")
  }
  if (String(options.body).includes("office-regression")) {
    if (String(options.body).includes("fixture-guidance"))
      throw Error("leaked project context");
    switch (++counter) {
      case 1:
        return answer(
          "",
          {
            output: "输入.xlsx",
            rows: [
              ["编号", "数量"],
              ["A17", 42],
            ],
          },
          "office_write",
        );
      case 2:
        return answer("", { path: "输入.xlsx" }, "office_read");
      case 3: {
        const last = JSON.parse(options.body).messages.at(-1);
        if (!JSON.stringify(last).includes("A17"))
          throw Error("failed readback");
        return answer(
          "",
          { output: "核对.docx", markdown: "# 核对\nA17 共 42 件" },
          "office_write",
        );
      }
      default:
        return answer("办公复验结束");
    }
  }
  if (String(options.body).includes("coding-check")) {
    if (JSON.parse(options.body).reasoning_effort !== "low")
      throw Error("CLI did not inherit the saved thinking level");
    if (!String(options.body).includes("fixture-guidance"))
      throw Error("missing project context");
    const shell = process.platform === "win32" ? "powershell" : "bash";
    switch (++counter) {
      case 1:
      case 3:
        return answer("", { command: "node check.cjs" }, shell);
      case 2:
        return answer(
          "",
          {
            path: "check.cjs",
            edits: [{ oldText: "exit(1)", newText: "exit(0)" }],
          },
          "edit",
        );
      default:
        return answer("测试复验完成");
    }
  }
  if (String(options.body).includes("保持运行"))
    return new Promise((_, reject) => options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true }));
  counter++;
  if (counter === 1)
    return answer("", { path: "会议纪要.md", content: "绿组待确认" });
  if (counter === 2)
    return answer(
      "**纪要已生成**\n\n|组|状态|\n|---|---|\n|甲|待定|\n\n![图](https://example.invalid/image)\n\n<script>window.executed=true</script>",
    );
  if (counter === 3)
    return answer(
      "",
      { command: "echo ok > result.txt" },
      process.platform === "win32" ? "powershell" : "bash",
    );
  return answer("命令已完成");
};
process.parentPort.once("message", async ({ data }) => {
  if (existsSync(join(data.data, "test-enable-cli"))) data.cli = "fixture-cli";
  await import(pathToFileURL(process.argv[2]).href);
  process.parentPort.emit("message", { data });
});
