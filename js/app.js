import { initTheme } from "./core/theme.js";
import { showToast } from "./components/toast.js";

initTheme();
const byId = (id) => document.getElementById(id);
const dot = byId("connection-dot");
const connectionLabel = byId("connection-label");
const networkState = byId("network-state");

function updateConnection() {
  const online = navigator.onLine;
  connectionLabel.textContent = online ? "Internet available" : "Offline";
  networkState.textContent = online ? "Online" : "Offline";
  dot.style.background = online ? "#62d6a6" : "#e0ad58";
}
window.addEventListener("online", updateConnection);
window.addEventListener("offline", updateConnection);
updateConnection();

byId("year").textContent = new Date().getFullYear();
byId("theme-toggle").addEventListener("click", () => {
  const light = document.body.classList.toggle("light");
  localStorage.setItem("terranet-theme", light ? "light" : "dark");
  showToast(light ? "Light theme enabled" : "Dark theme enabled");
});
byId("menu-toggle").addEventListener("click", (event) => {
  const open = byId("sidebar").classList.toggle("open");
  event.currentTarget.setAttribute("aria-expanded", String(open));
});
document.querySelectorAll(".nav-link").forEach((link) => {
  link.addEventListener("click", () => {
    document.querySelectorAll(".nav-link").forEach((item) => item.classList.remove("active"));
    link.classList.add("active");
    byId("sidebar").classList.remove("open");
    byId("menu-toggle").setAttribute("aria-expanded", "false");
  });
});
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch((error) => {
      console.error("TerraNet service worker registration failed:", error);
    });
  });
}
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", (event) => {
    if (event.data?.type === "APP_UPDATED") showToast("TerraNet is ready with the latest version");
  });
}