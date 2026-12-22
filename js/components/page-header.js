export function renderPageHeader(root, { title, showBack = true, onBack = () => {} }) {
  root.replaceChildren();
  const header = document.createElement("header");
  header.className = "page-header";
  const left = document.createElement("div");
  left.className = "page-header-left";
  const back = document.createElement("button");
  back.className = "page-back-button";
  back.type = "button";
  back.setAttribute("aria-label", "Go back");
  back.textContent = "←";
  back.hidden = !showBack;
  back.addEventListener("click", onBack);
  const heading = document.createElement("h1");
  heading.className = "page-title";
  heading.textContent = title;
  left.append(back, heading);
  const actions = document.createElement("div");
  actions.className = "page-header-actions";
  const connection = document.createElement("span");
  connection.className = "connection";
  connection.innerHTML = '<i id="connection-dot"></i><span id="connection-label">Checking network</span>';
  const theme = document.createElement("button");
  theme.className = "icon-button";
  theme.id = "theme-toggle";
  theme.type = "button";
  theme.setAttribute("aria-label", "Toggle theme");
  theme.textContent = "◐";
  theme.addEventListener("click", () => {
    const light = document.body.classList.toggle("light");
    localStorage.setItem("terranet-theme", light ? "light" : "dark");
  });
  actions.append(connection, theme);
  header.append(left, actions);
  root.append(header);
}