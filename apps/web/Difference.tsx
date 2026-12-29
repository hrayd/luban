import { useRef, useState } from "react";
export function Difference({ value }: { value: string }) {
  const lines = value.split("\n");
  const changed = (s: string) => /^[+-]\s*\d+ /.test(s);
  const starts = lines.flatMap((s, i) =>
    changed(s) && (!i || !changed(lines[i - 1])) ? [i] : [],
  );
  const box = useRef<HTMLPreElement>(null),
    saved = useRef<number | undefined>(undefined);
  const [index, setIndex] = useState(0);
  function show(i: number) {
    setIndex(i);
    const pre = box.current;
    if (!pre) return;
    pre.children[starts[i]]?.scrollIntoView({
      block: "center",
      inline: "nearest",
    });
  }
  if (!starts.length) return <small>没有可定位的变更，请核对文件。</small>;
  return (
    <details
      className="tool changes"
      onToggle={(e) => {
        const article = e.currentTarget.closest("article");
        if (!article) return;
        if (e.currentTarget.open) {
          saved.current = article.scrollTop;
          show(0);
        } else if (saved.current !== undefined)
          article.scrollTop = saved.current;
      }}
    >
      <summary>查看差异</summary>
      {starts.length > 1 && (
        <div>
          <button disabled={!index} onClick={() => show(index - 1)}>
            上一处
          </button>
          {index + 1} / {starts.length}
          <button
            disabled={index === starts.length - 1}
            onClick={() => show(index + 1)}
          >
            下一处
          </button>
        </div>
      )}
      <pre ref={box}>
        {lines.map((s, i) => (
          <span
            key={i}
            className={
              changed(s) ? (s.startsWith("+") ? "added" : "removed") : ""
            }
          >
            {s + "\n"}
          </span>
        ))}
      </pre>
    </details>
  );
}
