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
    const icon = document.createElement("span");
    icon.className = "bottom-nav-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = ({ discover: "⌕", friends: "♧", chats: "◌", files: "▤", profile: "◉" })[page.id];
    const label = document.createElement("span");
    label.className = "bottom-nav-label";
    label.textContent = page.title;
    button.append(icon, label);
    button.addEventListener("click", () => onNavigate(page.id));
    nav.append(button);
  }
  root.append(nav);
}