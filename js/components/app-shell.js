import { renderPageHeader } from "./page-header.js";
import { renderBottomNav } from "./bottom-nav.js";
import { initTheme } from "../core/theme.js";
import { SIGNALING_URL } from "../config.js";
import { initChatPage } from "../chat.js";

initTheme();

const $ = id => document.getElementById(id);
const APP_BASE = new URL("./", document.baseURI).pathname;
const pages = [
  { id: "discover", title: "Discover", icon: "compass", showConnection: true },
  { id: "friends", title: "Friends", icon: "users" },
  { id: "chats", title: "Chats", icon: "message-circle" },
  { id: "files", title: "Files", icon: "folder" },
  { id: "profile", title: "Profile", icon: "user-round" }
];

const main = document.querySelector(".main-content");
const createPage = id => {
  const section = document.createElement("section");
  section.id = "page-" + id;
  section.className = "app-page";
  const headerRoot = document.createElement("div");
  headerRoot.className = "page-header-root";
  section.append(headerRoot);
  return { section, headerRoot };
};

const pageRoots = Object.fromEntries(pages.map(page => [page.id, createPage(page.id)]));
const discover = pageRoots.discover.section;
const friends = pageRoots.friends.section;
const chats = pageRoots.chats.section;
const files = pageRoots.files.section;
const profilePage = pageRoots.profile.section;

const createCard = $("profile-create-card");
const dashboard = $("profile-dashboard");
const socialGrid = dashboard.querySelector(".profile-grid");
const searchCard = socialGrid.children[0];
const friendsCard = socialGrid.children[1];

const directory = document.createElement("section");
directory.className = "discover-directory profile-card";
directory.innerHTML = `
  <div class="directory-heading">
    <div><p class="eyebrow">PUBLIC COMMUNITY</p><h2>Discover people</h2><p class="directory-subtitle">Browse public TerraNet profiles and send friend requests.</p></div>
    <button class="secondary-button directory-refresh" id="discover-refresh" type="button" aria-label="Refresh public profiles" title="Refresh">↻</button>
  </div>
  <label class="field-label" for="discover-search">SEARCH PUBLIC PROFILES</label>
  <input id="discover-search" class="directory-search" type="search" maxlength="32" placeholder="Search by name…" autocomplete="off">
  <div class="directory-meta"><span id="discover-count">Loading public profiles…</span><span>Public profiles only</span></div>
  <div id="discover-profiles" class="directory-list" aria-live="polite"><p class="profile-empty">Loading profiles…</p></div>
`;

discover.append(directory);
friends.append(friendsCard);
socialGrid.remove();
profilePage.append(createCard, dashboard, searchCard);
main.replaceChildren(...pages.map(page => pageRoots[page.id].section));

initChatPage();
files.innerHTML = '<div class="empty-page"><span class="empty-page-icon">▤</span><h2>Files</h2><p>Share documents, photos and videos directly with your friends.</p><span class="coming-soon">Coming soon</span></div>';

let currentPage = "discover";
const navRoot = $("bottom-nav-root");

let connectionState = "checking";
let healthCheckRunning = false;

for (const page of pages) {
  const roots = pageRoots[page.id];
  renderPageHeader(roots.headerRoot, {
    title: page.title,
    showBack: page.id !== "discover",
    onBack: () => showPage("discover"),
    showConnection: Boolean(page.showConnection),
    showTheme: true
  });
}

function showPage(id, push = true, chatId = null) {
  if (!pages.some(page => page.id === id)) id = "discover";
  currentPage = id;
  window.dispatchEvent(new CustomEvent("terranet:pagechange", { detail: { page: id, chatId } }));
  for (const page of pages) {
    const view = pageRoots[page.id].section;
    view.hidden = page.id !== id;
  }
  paintConnectionStatus();
  renderBottomNav(navRoot, pages, id, next => showPage(next));
  document.title = pages.find(page => page.id === id).title + " — TerraNet";
  if (push) {
    const url = id === "chats" ? APP_BASE + "chats" + (chatId ? "/" + chatId : "") : "#" + id;
    history.pushState({ terranetPage: id, chatId }, "", url);
  }
  window.scrollTo({ top: 0, behavior: "instant" });
}

function routeFromLocation() {
  const fallbackRoute = new URLSearchParams(location.search).get("__route");
  if (fallbackRoute) {
    const cleanRoute = fallbackRoute.replace(/^\\/+/, "");
    history.replaceState(history.state, "", APP_BASE + cleanRoute);
  }
  const relativePath = location.pathname.startsWith(APP_BASE)
    ? location.pathname.slice(APP_BASE.length)
    : "";
  const pathMatch = relativePath.match(/^chats(?:\\/(TN-[a-f0-9]{20}))?\\/?$/i);
  if (pathMatch) return { page: "chats", chatId: pathMatch[1]?.toUpperCase() || null };
  const legacyMatch = location.hash.match(/^#chats(?:\\/(TN-[a-f0-9]{20}))?$/i);
  if (legacyMatch) return { page: "chats", chatId: legacyMatch[1]?.toUpperCase() || null };
  const id = location.hash.slice(1);
  return { page: pages.some(page => page.id === id) ? id : "discover", chatId: null };
}
window.addEventListener("popstate", () => {
  const route = routeFromLocation();
  showPage(route.page, false, route.chatId);
});
const initial = routeFromLocation();
showPage(initial.page, false, initial.chatId);

function paintConnectionStatus() {
  const status = document.querySelector('.page-header-root [data-role="server-status"]');
  if (!status) return;
  const label = status.querySelector("span");
  const labels = { checking: "Connecting", connected: "Connected", failed: "Connection failed" };
  status.dataset.state = connectionState;
  status.title = connectionState === "connected" ? "TerraNet server is reachable" : connectionState === "checking" ? "Checking TerraNet server connection" : "TerraNet server is unreachable";
  label.textContent = labels[connectionState];
}

async function checkServerConnection() {
  if (healthCheckRunning) return;
  if (!navigator.onLine) { connectionState = "failed"; paintConnectionStatus(); return; }
  healthCheckRunning = true;
  connectionState = "checking";
  paintConnectionStatus();
  const controller = new AbortController();
  let timeout;
  try {
    const timeoutPromise = new Promise((_, reject) => {
      timeout = window.setTimeout(() => {
        controller.abort();
        reject(new Error("Health check timed out after 10 seconds"));
      }, 10000);
    });
    const requestPromise = fetch(`${SIGNALING_URL}/api/health`, {
      method: "GET",
      cache: "no-store",
      credentials: "omit",
      mode: "cors",
      signal: controller.signal,
      headers: { accept: "application/json" }
    });
    const response = await Promise.race([requestPromise, timeoutPromise]);
    if (!response.ok) throw new Error(`Health check returned HTTP ${response.status}`);
    const health = await response.json();
    if (health?.ok !== true || health?.service !== "TerraNet Signaling") {
      throw new Error("Unexpected TerraNet health response");
    }
    connectionState = "connected";
  } catch (error) {
    connectionState = "failed";
    console.warn("TerraNet server health check failed:", error);
  } finally {
    window.clearTimeout(timeout);
    healthCheckRunning = false;
    paintConnectionStatus();
  }
}

window.addEventListener("online", checkServerConnection);
window.addEventListener("offline", () => { connectionState = "failed"; paintConnectionStatus(); });
window.addEventListener("focus", checkServerConnection);
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkServerConnection(); });
paintConnectionStatus();
checkServerConnection();
window.setInterval(checkServerConnection, 30000);
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(console.warn));
}