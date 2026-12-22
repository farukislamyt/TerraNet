import { renderPageHeader } from "./page-header.js";
import { renderBottomNav } from "./bottom-nav.js";
import { initTheme } from "../core/theme.js";
import { SIGNALING_URL } from "../config.js";

initTheme();

const $ = id => document.getElementById(id);
const pages = [
  { id: "discover", title: "Discover", icon: "compass" },
  { id: "friends", title: "Friends", icon: "users" },
  { id: "chats", title: "Chats", icon: "message-circle" },
  { id: "files", title: "Files", icon: "folder" },
  { id: "profile", title: "Profile", icon: "user-round" }
];

const main = document.querySelector(".main-content");
const discover = document.createElement("section");
discover.id = "page-discover";
discover.className = "app-page";
const friends = document.createElement("section");
friends.id = "page-friends";
friends.className = "app-page";
const chats = document.createElement("section");
chats.id = "page-chats";
chats.className = "app-page";
const files = document.createElement("section");
files.id = "page-files";
files.className = "app-page";
const profilePage = document.createElement("section");
profilePage.id = "page-profile";
profilePage.className = "app-page";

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
main.replaceChildren(discover, friends, chats, files, profilePage);

chats.innerHTML = '<div class="empty-page"><span class="empty-page-icon">✉</span><h2>Chats</h2><p>Private messages, audio calls and video calls will be available here.</p><span class="coming-soon">Coming soon</span></div>';
files.innerHTML = '<div class="empty-page"><span class="empty-page-icon">▤</span><h2>Files</h2><p>Share documents, photos and videos directly with your friends.</p><span class="coming-soon">Coming soon</span></div>';

let currentPage = "discover";
const headerRoot = $("page-header-root");
const navRoot = $("bottom-nav-root");

let connectionState = "checking";
let healthCheckRunning = false;


function showPage(id, push = true) {
  if (!pages.some(page => page.id === id)) id = "discover";
  currentPage = id;
  window.dispatchEvent(new CustomEvent("terranet:pagechange", { detail: { page: id } }));
  for (const page of pages) {
    const view = $("page-" + page.id);
    view.hidden = page.id !== id;
  }
  const meta = pages.find(page => page.id === id);
  renderPageHeader(headerRoot, {
    title: meta.title,
    showBack: id !== "discover",
    onBack: () => showPage("discover")
  });
  paintConnectionStatus();
  renderBottomNav(navRoot, pages, id, next => showPage(next));
  document.title = meta.title + " — TerraNet";
  if (push) history.pushState({ terranetPage: id }, "", "#" + id);
  window.scrollTo({ top: 0, behavior: "instant" });
}

window.addEventListener("popstate", event => {
  const hash = location.hash.slice(1);
  showPage(pages.some(page => page.id === hash) ? hash : "discover", false);
});
const initial = location.hash.slice(1);
showPage(pages.some(page => page.id === initial) ? initial : "discover", false);


function paintConnectionStatus() {
  const status = $("connection-status");
  const label = $("connection-label");
  if (!status || !label) return;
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
