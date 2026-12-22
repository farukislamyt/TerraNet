const ICONS = {
  discover: '<circle cx="11" cy="11" r="7"></circle><path d="m16 16 4 4"></path><path d="M11 7v8M7 11h8" opacity=".0"></path>',
  friends: '<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="10" cy="7" r="4"></circle><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"></path>',
  chats: '<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z"></path>',
  files: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><path d="M14 2v6h6M8 13h8M8 17h8"></path>',
  profile: '<circle cx="12" cy="8" r="4"></circle><path d="M5 21v-2a7 7 0 0 1 14 0v2"></path>'
};

function createIcon(name, className = "bottom-nav-icon") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "21");
  svg.setAttribute("height", "21");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", className);
  svg.innerHTML = ICONS[name] || ICONS.files;
  return svg;
}

export function renderBottomNav(root, pages, activeId, onNavigate) {
  root.replaceChildren();
  const nav = document.createElement("nav");
  nav.className = "bottom-navigation";
  nav.setAttribute("aria-label", "Main navigation");
  for (const page of pages) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bottom-nav-item" + (page.id === activeId ? " active" : "");
    button.setAttribute("aria-label", page.title);
    button.setAttribute("aria-current", page.id === activeId ? "page" : "false");
    const icon = createIcon(page.id);
    const label = document.createElement("span");
    label.className = "bottom-nav-label";
    label.textContent = page.title;
    button.append(icon, label);
    button.addEventListener("click", () => onNavigate(page.id));
    nav.append(button);
  }
  root.append(nav);
}
