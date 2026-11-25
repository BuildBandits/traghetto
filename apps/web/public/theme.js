// Applies the saved theme before first paint. External file so the CSP needs no inline scripts.
try {
  const t = localStorage.getItem("theme");
  const dark =
    t === "dark" || (t !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
} catch {
  // Storage unavailable: fall back to the light theme.
}
