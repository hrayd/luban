const paths = {
  plan: "M9 17c0-3-3-3-3-7a6 6 0 1 1 12 0c0 4-3 4-3 7zm1 3h4m-3 2h2M2 10h1m18 0h1M4 3l1 1m14 0 1-1M12 1v1",
  goal: "M21 11a9 9 0 1 1-8-8m4 9a5 5 0 1 1-5-5m0 5 5-5V4l4-3v3h3l-4 3h-3",
  reset: "M3 4v6h6M3.5 10a9 9 0 1 1 1.8 8",
  browser:
    "M11 20H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v3H2M14 21l7-7m-6 0h6v6",
  moon: "M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z",
  right: "M9 6l6 6-6 6",
  chat: "M21 11.5a9 9 0 0 1-13 8L3 21l1.5-5a9 9 0 1 1 16.5-4.5ZM8 12h.1m3.9 0h.1m3.9 0h.1",
  rename:
    "M4 20l4.5-1L20 7.5a2.5 2.5 0 0 0-3.5-3.5L5 15.5 4 20ZM14 6.5l3.5 3.5M13 20h7",
  compact: "M4 12h16M12 2v6m-3-3 3 3 3-3M12 22v-6m-3 3 3-3 3 3",
  trash: "M3 6h18M9 6V3h6v3M5 6l1 13q0 2 2 2h8q2 0 2-2l1-13M10 10v7m4-7v7",
  more: "M5 12h.5M12 12h.5M19 12h.5",
  back: "M20 12H4m7-7-7 7 7 7",
  models: "M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4",
  sun: "M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
  skills:
    "M10 4c1.2 6 2 7 8 8-6 1-6.8 2-8 8-1.2-6-2-7-8-8 6-1 6.8-2 8-8zM19 2v6m-3-3h6",
  close: "M6 6l12 12M18 6 6 18",
  down: "M6 9l6 6 6-6",
  mark: "M12 2 3 7v10l9 5 9-5v-5l-9 5-4.5-2.5V9.5L12 7l4.5 2.5L12 12v5M12 2l9 5v5M3 7l4.5 2.5M16.5 9.5 21 7",
  edit: "M13 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-7M10 14l1-4 7-7 3 3-7 7z",
  plus: "M12 5v14M5 12h14",
  folder: "M3 19V5h7l2 3h9v11z",
  search: "M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0",
  image: "M3 4h18v16H3zM3 16l6-6 5 5 3-3 4 4M16 8h.01",
  file: "M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h4",
  up: "M12 20V4m-7 7 7-7 7 7",
  stop: "M6 6h12v12H6z",
  menu: "M3 5h18v14H3zM9 5v14",
  check: "M4 12l5 5L20 6",
  settings:
    "M3 7h5m4 0h9M3 17h10m4 0h4M12 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  terminal: "M4 5l7 7-7 7m9 0h7",
  clip: "M8 13l7-7a3 3 0 0 1 4 4l-9 9a5 5 0 0 1-7-7l9-9M7 14l9-9",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "more" ? 3 : 1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
