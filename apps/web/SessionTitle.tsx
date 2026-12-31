import { useEffect, useMemo, useState } from "react";
import type { Entry } from "../../packages/protocol/index.js";

const duration = 900;

export function SessionTitle({ entry }: { entry: Entry }) {
  const { title, titleGeneratedAt: start } = entry;
  if (
    !start ||
    start < performance.timeOrigin ||
    Date.now() - start >= duration ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return title;
  return <Reveal key={entry.id + start} title={title} start={start} />;
}

// Share the same timeline across the header, project and recent sessions.
function Reveal({ title, start }: { title: string; start: number }) {
  const letters = useMemo(
    () => Array.from(new Intl.Segmenter().segment(title), (s) => s.segment),
    [title],
  );
  const step = Math.min(65, duration / letters.length);
  const count = () => 1 + Math.floor(Math.max(0, Date.now() - start) / step);
  const [visible, setVisible] = useState(count);
  useEffect(() => {
    let frame: number;
    function tick() {
      const n = count();
      setVisible(n);
      if (n < letters.length) frame = requestAnimationFrame(tick);
    }
    tick();
    return () => cancelAnimationFrame(frame);
  }, [start, step, letters.length]);
  return letters.slice(0, visible).join("");
}
