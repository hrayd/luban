import { pathToFileURL } from "node:url";
import { answer } from "./response.mjs";
let counter = 0;
globalThis.fetch = async (url, options) => {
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
  if (String(options.body).includes("验证当前模型"))
    return answer("当前模型 " + JSON.parse(options.body).model);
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
      { command: "rm 会议纪要.md" },
      process.platform === "win32" ? "powershell" : "bash",
    );
  return answer("已保留原件");
};
process.parentPort.once("message", async ({ data }) => {
  await import(pathToFileURL(process.argv[2]).href);
  process.parentPort.emit("message", { data });
});
