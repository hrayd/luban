const paths = {
  close: "M6 6l12 12M18 6 6 18",
  down: "M6 9l6 6 6-6",
  mark: "M12 2 3 7v10l9 5 9-5v-5l-9 5-4.5-2.5V9.5L12 7l4.5 2.5L12 12v5M12 2l9 5v5M3 7l4.5 2.5M16.5 9.5 21 7",
  edit: "M13 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-7M10 14l1-4 7-7 3 3-7 7z",
  plus: "M12 5v14M5 12h14",
  folder: "M3 19V5h7l2 3h9v11z",
  search: "M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0",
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
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
