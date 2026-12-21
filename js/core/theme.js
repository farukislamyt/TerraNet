export function initTheme() {
  const saved = localStorage.getItem("terranet-theme");
  const prefersLight = window.matchMedia?.("(prefers-color-scheme: light)").matches;
  document.body.classList.toggle("light", saved ? saved === "light" : Boolean(prefersLight));
}