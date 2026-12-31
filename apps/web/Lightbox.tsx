import { useEffect, useRef } from "react";
import { Icon } from "./Icon.js";

// 图片在应用内预览，避免切出 Luban 使用系统查看器。
// 点击蒙层、关闭按钮或按 Esc 关闭。
export function Lightbox({
  image,
  onClose,
}: {
  image: { src: string; name: string } | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (image && el && !el.open) el.showModal();
  }, [image]);
  if (!image) return null;
  return (
    <dialog
      ref={ref}
      className="lightbox"
      aria-label={image.name}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <img src={image.src} alt={image.name} />
      <button className="close" aria-label="关闭" title="关闭" onClick={onClose}>
        <Icon name="close" />
      </button>
    </dialog>
  );
}