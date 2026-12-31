import type { Picture } from "../../packages/protocol/index.js";
import { Icon } from "./Icon.js";
import { request } from "./client.js";
import { useLayoutEffect, useRef } from "react";

export type Material = {
  name: string;
  token?: string;
  thumbnail?: string;
  excerpt?: string;
  /** 从会话历史恢复、无原件 token 时按会话与文件名打开。 */
  id?: string;
};
export type ImageMaterial = Material & Picture;

export function Attachments({
  files,
  images,
  remove,
  viewImage,
  busy,
  error,
}: {
  files: Material[];
  images?: ImageMaterial[];
  remove: (item: Material) => void;
  viewImage: (item: ImageMaterial) => void;
  busy: boolean;
  error: (message: string) => void;
}) {
  const items: (Material | ImageMaterial)[] = [...files, ...(images ?? [])];
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (strip.current) strip.current.scrollLeft = strip.current.scrollWidth;
  }, [items.length]);
  if (!items.length) return null;
  return (
    <div className="attachments" ref={strip}>
      {items.map((item, index) => {
        const image = "mimeType" in item;
        const src = image
          ? `data:${item.mimeType};base64,${item.data}`
          : item.thumbnail;
        return (
          <div className="attachment" key={item.token ?? "clipboard-" + index}>
            <button
              className="preview"
              aria-label={"打开 " + item.name}
              title={item.name}
              onClick={() => {
                if (image) {
                  viewImage(item);
                  return;
                }
                const open = item.token
                  ? request("/material/open", { token: item.token })
                  : item.id
                    ? request("/material/history-open", {
                        id: item.id,
                        name: item.name,
                      })
                    : undefined;
                open?.catch((e) => error(String(e)));
              }}
            >
              {src ? (
                <img className={image ? "picture" : ""} src={src} alt="" />
              ) : item.excerpt?.trim() ? (
                <span className="excerpt">{item.excerpt}</span>
              ) : (
                <b>{item.name.split(".").pop()?.toUpperCase()}</b>
              )}
              <span className="filename">
                <Icon name={image ? "image" : "file"} />
                <span>{item.name}</span>
              </span>
            </button>
            <button
              className="detach"
              disabled={busy}
              title="移除"
              aria-label={image ? "移除图片 " + item.name : "移除 " + item.name}
              onClick={() => remove(item)}
            >
              <Icon name="close" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
