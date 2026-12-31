import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Line } from "../../packages/protocol/index.js";

function turnsOf(lines: Line[]) {
  const turns: { start: number; reply?: number }[] = [];
  lines.forEach((line, index) => {
    const turn = turns.at(-1);
    if (line.role === "你") turns.push({ start: index });
    else if (
      turn &&
      line.role === "Luban" &&
      !line.tool &&
      !line.commentary &&
      line.text.trim()
    )
      turn.reply = index;
  });
  return turns;
}

export function TurnNavigation({
  lines,
  running,
  follow,
}: {
  lines: Line[];
  running: boolean;
  follow: RefObject<boolean>;
}) {
  const turns = turnsOf(lines);
  return turns.length > 3 ? (
    <Rail {...{ lines, turns, running, follow }} />
  ) : null;
}

function Rail({
  lines,
  turns,
  running,
  follow,
}: {
  lines: Line[];
  turns: ReturnType<typeof turnsOf>;
  running: boolean;
  follow: RefObject<boolean>;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const [hover, setHover] = useState<number>();
  const [preview, setPreview] = useState<{ top: number; reply: string }>();
  const count = turns.length;

  useLayoutEffect(() => {
    const list = rail.current!;
    const article = list.parentElement!.nextElementSibling as HTMLElement;

    const starts = article.querySelectorAll<HTMLElement>("[data-turn]");
    function track() {
      const top = article.getBoundingClientRect().top + 24;
      if (
        article.scrollTop + article.clientHeight >=
        article.scrollHeight - 1
      ) {
        setCurrent(count - 1);
        return;
      }
      let low = 0,
        high = starts.length;
      while (low + 1 < high) {
        const mid = (low + high) >> 1;
        if (starts[mid].getBoundingClientRect().top <= top) low = mid;
        else high = mid;
      }
      setCurrent(low);
    }
    const observer = new ResizeObserver(track);
    observer.observe(article);
    article.addEventListener("scroll", track);
    track();
    return () => {
      observer.disconnect();
      article.removeEventListener("scroll", track);
    };
  }, [count]);

  useLayoutEffect(() => {
    const list = rail.current!;
    if (hover !== undefined || list.matches(":hover, :has(:focus-visible)"))
      return;
    const mark = list.children[current] as HTMLElement | undefined;
    if (
      mark &&
      (mark.offsetTop < list.scrollTop ||
        mark.offsetTop + mark.offsetHeight > list.scrollTop + list.clientHeight)
    )
      list.scrollTop = mark.offsetTop - list.clientHeight / 2;
  }, [current, hover]);

  const turn = hover === undefined ? undefined : turns[hover];
  const question = turn && lines[turn.start];
  useLayoutEffect(() => {
    const list = rail.current!;
    const mark = hover === undefined ? null : list.children[hover];
    if (!mark || !question) {
      setPreview(undefined);
      return;
    }
    const pane = list.parentElement!;
    const article = pane.nextElementSibling!;
    const answer = article.querySelector<HTMLElement>(
      `[data-reply="${turn?.reply}"]`,
    );
    const reply =
      answer?.innerText.replace(/\s+/g, " ").trim() ||
      question.outcome ||
      (running && hover === count - 1 ? "正在回复…" : "");
    function position() {
      const rect = mark!.getBoundingClientRect();
      const top = rect.top + rect.height / 2 - pane.getBoundingClientRect().top;
      setPreview({
        top: Math.max(60, Math.min(top, pane.clientHeight - 60)),
        reply,
      });
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(list);
    list.addEventListener("scroll", position);
    return () => {
      observer.disconnect();
      list.removeEventListener("scroll", position);
    };
  }, [hover, lines, running, count, question, turn?.reply]);

  function jump(start: number) {
    const article = rail.current!.parentElement!
      .nextElementSibling as HTMLElement;
    const target = article.querySelector<HTMLElement>(`[data-turn="${start}"]`);
    if (!target) return;
    setHover(undefined);
    const top =
      article.scrollTop +
      target.getBoundingClientRect().top -
      article.getBoundingClientRect().top -
      16;
    follow.current = top >= article.scrollHeight - article.clientHeight - 1;
    article.toggleAttribute("data-reading", !follow.current);
    article.scrollTo({
      top,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }

  return (
    <nav className="turnNav" aria-label="会话轮次">
      <div
        className="turnRail"
        ref={rail}
        onMouseLeave={() => setHover(undefined)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setHover(undefined);
            e.stopPropagation();
          }
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const button = e.target as HTMLElement;
            const next =
              e.key === "ArrowUp"
                ? button.previousElementSibling
                : button.nextElementSibling;
            if (next instanceof HTMLElement) next.focus();
          }
        }}
      >
        {turns.map(({ start }, i) => (
          <button
            key={start}
            aria-label={`第 ${i + 1} 轮`}
            aria-current={i === current ? "step" : undefined}
            aria-describedby={
              hover === i && preview ? "turnPreview" : undefined
            }
            tabIndex={i === current ? 0 : -1}
            onMouseEnter={() => setHover(i)}
            onFocus={(e) => {
              if (e.target.matches(":focus-visible")) setHover(i);
            }}
            onBlur={() => setHover(undefined)}
            onClick={() => jump(start)}
          >
            <span
              style={{
                width:
                  hover === undefined
                    ? 6
                    : ([26, 20, 14, 9][Math.abs(i - hover)] ?? 6),
              }}
              className={i === hover ? "pointed" : undefined}
            />
          </button>
        ))}
      </div>
      {question && preview && (
        <div role="tooltip" id="turnPreview" style={{ top: preview.top }}>
          <div>
            {question.text.trim() ||
              question.attachments
                ?.map((a) => (a.kind === "image" ? "图片" : a.name))
                .join("、") ||
              "附件"}
          </div>
          {preview.reply && <p>{preview.reply}</p>}
        </div>
      )}
    </nav>
  );
}
