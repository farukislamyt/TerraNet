const HEADER_ICONS = {
  back: '<path d="m15 18-6-6 6-6"></path><path d="M20 12H9"></path>',
  sun: '<circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"></path>',
  moon: '<path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z"></path>'
};

function makeHeaderIcon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "20");
  svg.setAttribute("height", "20");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = HEADER_ICONS[name];
  return svg;
}

export function renderPageHeader(root, {
  title,
  showBack = false,
  onBack = () => {},
  showConnection = false,
  showTheme = true
}) {
  root.replaceChildren();
  const header = document.createElement("header");
  header.className = "page-header";

  const left = document.createElement("div");
  left.className = "page-header-left";

  if (showBack) {
    const back = document.createElement("button");
    back.className = "page-back-button";
    back.type = "button";
    back.setAttribute("aria-label", "Go back");
    back.append(makeHeaderIcon("back"));
    back.addEventListener("click", onBack);
    left.append(back);
  }

  const heading = document.createElement("h1");
  heading.className = "page-title";
  heading.textContent = title;
  left.append(heading);

  const actions = document.createElement("div");
  actions.className = "page-header-actions";

  if (showConnection) {
    const connection = document.createElement("span");
    connection.className = "connection";
    connection.dataset.role = "server-status";
    connection.dataset.state = "checking";
    connection.setAttribute("role", "status");
    connection.setAttribute("aria-live", "polite");
    connection.innerHTML = '<i></i><span>Connecting</span>';
    actions.append(connection);
  }

  if (showTheme) {
    const theme = document.createElement("button");
    theme.className = "icon-button";
    theme.type = "button";
    theme.setAttribute("aria-label", "Toggle theme");
    theme.dataset.role = "theme-toggle";
    theme.append(makeHeaderIcon(document.body.classList.contains("light") ? "moon" : "sun"));
    theme.addEventListener("click", () => {
      const light = document.body.classList.toggle("light");
      localStorage.setItem("terranet-theme", light ? "light" : "dark");
      document.querySelectorAll('[data-role="theme-toggle"]').forEach(button => {
        button.replaceChildren(makeHeaderIcon(light ? "moon" : "sun"));
      });
    });
    actions.append(theme);
  }

  header.append(left, actions);
  root.append(header);
}