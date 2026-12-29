// Only the desktop window needs insets for native window controls.
window.addEventListener("DOMContentLoaded", () => {
  if (process.platform === "darwin" || process.platform === "win32")
    document.documentElement.dataset.frame = process.platform;
});
