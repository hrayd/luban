import { unzipSync, strFromU8 } from "fflate";
export function archive(bytes: Uint8Array) {
  let total = 0,
    count = 0;
  const names = new Set<string>();
  const parts = unzipSync(bytes, {
    filter: (f) => {
      if (
        ++count > 1500 ||
        (total += f.originalSize) > 32 * 1024 * 1024 ||
        f.originalSize > 16 * 1024 * 1024 ||
        names.has(f.name) ||
        /(^|[\\/])\.\.([\\/]|$)|^[/\\]|vbaProject|^__proto__$|embeddings\//i.test(
          f.name,
        )
      )
        throw Error("压缩包超限、含宏、嵌入对象或异常路径");
      names.add(f.name);
      return true;
    },
  });
  for (const [key, value] of Object.entries(parts)) {
    if (
      /\.(xml|rels)$/i.test(key) &&
      /<!DOCTYPE|<!ENTITY|macroEnabled|\u0000/i.test(strFromU8(value))
    )
      throw Error("不支持宏、实体或非 UTF-8 XML");
  }
  return parts;
}
