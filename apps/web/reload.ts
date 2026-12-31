import type { ImageMaterial, Material } from "./Attachments.js";
import type { ComposerMode, State } from "../../packages/protocol/index.js";

type Folder = State["projects"][number];
type ReloadDrafts = {
  project?: Folder;
  prepared?: Folder;
  drafts: Record<string, string>;
  pictures: Record<string, ImageMaterial[] | undefined>;
  imports: Record<string, Material[]>;
  modes: Record<string, ComposerMode>;
  targets: Record<string, string>;
  restored?: Record<string, string>;
  pending?: { receipt: string; key: string };
};

// Hand the editor to the next document in this tab only. Never write on each
// keystroke or include drafts in pairing, Host state or requests to a model.
export function saveOnReload(snapshot: ReloadDrafts) {
  function save(event: BeforeUnloadEvent) {
    try {
      sessionStorage.setItem("luban.reload", JSON.stringify(snapshot));
    } catch {
      // An accepted image can exceed the tab's storage quota.
      try {
        history.replaceState({ lubanReload: snapshot }, "");
      } catch {
        event.preventDefault();
        event.returnValue = true;
      }
    }
  }
  window.addEventListener("beforeunload", save);
  return () => window.removeEventListener("beforeunload", save);
}

export function takeReloadDrafts(
  hasTicket: boolean,
  accepted?: string,
): ReloadDrafts | undefined {
  if (window.lubanWeb) return;
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem("luban.reload");
    sessionStorage.removeItem("luban.reload");
  } catch {}
  const fallback = history.state?.lubanReload;
  if (fallback) history.replaceState(null, "");
  const [navigation] = performance.getEntriesByType(
    "navigation",
  ) as PerformanceNavigationTiming[];
  if (hasTicket || navigation?.type !== "reload") return;
  try {
    const value: ReloadDrafts = fallback ?? (raw && JSON.parse(raw));
    if (
      !value?.drafts ||
      !value.pictures ||
      !value.imports ||
      !value.modes ||
      !value.targets
    )
      return;
    // A tab opened before multi-image support can still have a single picture.
    for (const [key, images] of Object.entries(value.pictures)) {
      if (images && !Array.isArray(images)) value.pictures[key] = [images];
    }
    if (accepted && value.pending?.receipt === accepted) {
      const source = value.pending.key;
      delete value.drafts[source];
      delete value.pictures[source];
      delete value.imports[source];
      delete value.targets[source];
      delete value.modes[source];
      if (!source) value.prepared = undefined;
      delete value.pending;
    }
    // A page still open on the previous build stored the goal separately.
    // Reconcile receipts first so an accepted send never becomes a new draft.
    for (const [key, mode] of Object.entries(value.modes)) {
      const previous: unknown = mode.goal;
      if (typeof previous !== "string") continue;
      mode.goal = !!previous.trim();
      if (mode.goal && previous !== value.drafts[key])
        value.drafts[key] = [previous, value.drafts[key]]
          .filter(Boolean)
          .join("\n");
    }
    return value;
  } catch {}
}
