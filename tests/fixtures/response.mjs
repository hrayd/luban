export function answer(text, args, name = "write") {
  const delta = args
    ? {
        tool_calls: [
          {
            index: 0,
            id: "call1",
            type: "function",
            function: { name, arguments: JSON.stringify(args) },
          },
        ],
      }
    : { content: text };
  const chunks = [{ role: "assistant" }, delta, {}].map(
    (d, i) =>
      "data: " +
      JSON.stringify({
        id: "1",
        object: "chat.completion.chunk",
        model: "deepseek-flash",
        created: 1,
        choices: [
          {
            index: 0,
            delta: d,
            finish_reason: i === 2 ? (args ? "tool_calls" : "stop") : null,
          },
        ],
      }) +
      "\n\n",
  );
  return new Response(chunks.join("") + "data: [DONE]\n\n", {
    headers: { "content-type": "text/event-stream" },
  });
}
