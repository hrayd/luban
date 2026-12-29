import { useEffect, useState } from "react";
import type { ProjectItem } from "../../packages/protocol/index.js";
import { request } from "./client.js";

type Result = { key: string; items: ProjectItem[]; failed?: boolean };
function useListing(
  prefix: string | undefined,
  keyword: string,
  id: string | undefined,
  project: string | undefined,
  parent: string,
) {
  const [result, set] = useState<Result>();
  const key = JSON.stringify([prefix, keyword, id, project, parent]);
  useEffect(() => {
    if (prefix === undefined) {
      set(undefined);
      return;
    }
    const controller = new AbortController();
    const fetchItems = () => {
      request(
        "/references",
        { prefix, keyword, id, project, parent },
        controller.signal,
      )
        .then(({ items }) => {
          if (!controller.signal.aborted) set({ key, items });
        })
        .catch(() => {
          if (!controller.signal.aborted) set({ key, items: [], failed: true });
        });
    };
    const timer = keyword ? setTimeout(fetchItems, 180) : undefined;
    if (!keyword) fetchItems();
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [prefix, keyword, id, project, parent, key]);
  return result?.key === key ? result : undefined;
}

export function useReferences(
  query: string | undefined,
  id: string | undefined,
  project: string | undefined,
  parent: string,
) {
  const path = query?.replaceAll("\\", "/") ?? "";
  const split = path.lastIndexOf("/") + 1;
  const prefix = path.slice(0, split);
  const keyword = path.slice(split).normalize().toLowerCase();
  const local = useListing(
    query === undefined ? undefined : prefix,
    "",
    id,
    project,
    parent,
  );
  const search = !!keyword && !!local?.items.some((item) => item.directory);
  const deep = useListing(
    search ? prefix : undefined,
    keyword,
    id,
    project,
    parent,
  );
  const items =
    local?.items.filter((item) =>
      item.path
        .slice(prefix.length)
        .normalize()
        .toLowerCase()
        .startsWith(keyword),
    ) ?? [];
  return {
    prefix,
    keyword,
    items,
    descendants: deep?.items ?? [],
    reading: query !== undefined && !local,
    searching: search && !deep,
    failed: local?.failed,
    searchFailed: deep?.failed,
    empty: local?.items.length === 0,
  };
}
