type Folder = { cwd: string };
const parts = (path: string) => path.split(/[\\/]/).filter(Boolean);
export function projectName(cwd: string, folders: Folder[]) {
  const segments = parts(cwd);
  if (!segments.length) return cwd;
  for (let n = 1; n <= segments.length; n++) {
    const tail = segments.slice(-n).join("/");
    if (
      !folders.some(
        (f) => f.cwd !== cwd && parts(f.cwd).slice(-n).join("/") === tail,
      )
    )
      return tail;
  }
  return cwd;
}
