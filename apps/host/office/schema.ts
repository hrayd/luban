import { Type as T, type Static } from "typebox";
const str = T.String({ minLength: 1 }),
  opt = T.Optional(str),
  names = T.Array(str, { minItems: 1 });
const query = {
  sheet: opt,
  range: T.Optional(T.String({ description: "A1:E20，首行为列名" })),
  join: T.Optional(T.Object({ path: str, sheet: opt, key: str })),
  filter: T.Optional(
    T.Object({
      column: str,
      op: T.Union(["eq", "gt", "lt", "empty"].map((x) => T.Literal(x))),
      value: T.Optional(T.Union([T.String(), T.Number()])),
    }),
  ),
  uniqueBy: T.Optional(names),
  groupBy: T.Optional(names),
  sum: T.Optional(names),
  sort: T.Optional(str),
  descending: T.Optional(T.Boolean()),
};
const pages = T.Array(T.Integer({ minimum: 1 }), {
  minItems: 1,
  maxItems: 200,
});
export const read = T.Object(
  {
    path: str,
    ...query,
    pages: T.Optional(pages),
    render: T.Optional(T.Boolean()),
  },
  { additionalProperties: false },
);
export const write = T.Object(
  {
    output: str,
    path: opt,
    ...query,
    rows: T.Optional(
      T.Array(
        T.Array(
          T.Union([
            T.String(),
            T.Number(),
            T.Boolean(),
            T.Null(),
            T.Object({ date: str }),
            T.Object({ formula: str }),
          ]),
        ),
      ),
    ),
    formats: T.Optional(T.Array(T.String())),
    widths: T.Optional(T.Array(T.Number({ minimum: 3, maximum: 100 }))),
    markdown: opt,
    header: opt,
    footer: opt,
    find: opt,
    replace: T.Optional(T.String()),
    sources: T.Optional(
      T.Array(T.Object({ path: str, pages: T.Optional(pages) }), {
        minItems: 1,
        maxItems: 12,
      }),
    ),
  },
  { additionalProperties: false },
);
export type Request = Static<typeof read> & Partial<Static<typeof write>>;
export type Job = { args: Partial<Request>; files: Record<string, Uint8Array> };
export type Result = { text: string; bytes?: Uint8Array; image?: Uint8Array };
