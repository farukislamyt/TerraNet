import { initTheme } from "./core/theme.js";
import { showToast } from "./components/toast.js";
import { SIGNALING_URL, ICE_SERVERS } from "./config.js";
initTheme();
const $ = id => document.getElementById(id);
const KEY = "terranet-network-session-v1";
const base = SIGNALING_URL.replace(/\/$/, "");
let session = null, ws = null, pc = null, channel = null, retryTimer = null;
let retries = 0, peerReady = false, makingOffer = false, candidates = [], leaving = false;
let iceRestartAttempts = 0;
const configured = () => base.startsWith("https://") && !base.includes("YOUR-SUBDOMAIN");
function status(text, state = "neutral") {
  $("network-status").textContent = text; $("network-status").dataset.state = state;
  $("peer-state").textContent = text; $("peer-state").dataset.state = state;
}
function showSession(active) { $("home-view").hidden = active; $("active-view").hidden = !active; }
function save() { if (session) localStorage.setItem(KEY, JSON.stringify(session)); }
function clear() { localStorage.removeItem(KEY); session = null; }
function restore() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || "null");
    return s && /^[a-f0-9]{64}$/i.test(s.roomId) && ["host","guest"].includes(s.role) && typeof s.sessionToken === "string" ? s : null;
  } catch { return null; }
}
async function api(path, options = {}) {
  if (!configured()) throw new Error("Cloudflare signaling is not configured. Deploy the Worker and set js/config.js.");
  const res = await fetch(base + path, { ...options, cache: "no-store",
    headers: { "content-type": "application/json", ...(options.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Signaling request failed (" + res.status + ").");
  return data;
}
function renderSession() {
  showSession(true);
  $("active-network-id").textContent = session.roomId;
  $("network-role").textContent = session.role === "host" ? "Network creator" : "Network member";
  $("network-message").textContent = session.role === "host"
    ? "Share this Network ID with one device. Keep this page open while they join."
    : "You joined this network. Your session will be restored after refresh.";
  $("copy-network-id").hidden = session.role !== "host";
}
function socketUrl() {
  const u = new URL(base + "/api/rooms/" + session.roomId + "/connect");
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  u.searchParams.set("role", session.role); u.searchParams.set("token", session.sessionToken);
  return u.toString();
}
function closePeer() {
  candidates = []; makingOffer = false;
  try { channel?.close(); } catch {} channel = null;
  try { pc?.close(); } catch {} pc = null;
}
function signal(type, payload) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, payload }));
}
function makePeer() {
  closePeer();
  pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  pc.addEventListener("icecandidate", e => {
    if (e.candidate) {
      const raw = e.candidate.candidate || "";
      const type = raw.match(/ typ (host|srflx|prflx|relay)\b/)?.[1] || "unknown";
      console.info("[TerraNet] ICE candidate:", type, e.candidate.protocol);
      signal("candidate", e.candidate.toJSON());
    } else {
      console.info("[TerraNet] ICE candidate gathering complete.");
    }
  });
  pc.addEventListener("icecandidateerror", e => {
    console.warn("[TerraNet] ICE candidate error:", {
      url: e.url, code: e.errorCode, text: e.errorText, address: e.address
    });
  });
  pc.addEventListener("icegatheringstatechange", () => {
    console.info("[TerraNet] ICE gathering:", pc?.iceGatheringState);
  });
  pc.addEventListener("iceconnectionstatechange", () => {
    console.info("[TerraNet] ICE connection:", pc?.iceConnectionState);
  });
  pc.addEventListener("signalingstatechange", () => {
    console.info("[TerraNet] WebRTC signaling:", pc?.signalingState);
  });
  pc.addEventListener("connectionstatechange", () => {
    if (!pc) return;
    if (pc.connectionState === "connected") {
      iceRestartAttempts = 0;
      status("Connected", "connected");
      $("network-message").textContent = "Both devices are connected. Your Network is active.";
    } else if (pc.connectionState === "connecting") status("Establishing connection…", "connecting");
    else if (pc.connectionState === "disconnected") status("Connection interrupted — reconnecting…", "warning");
    else if (pc.connectionState === "failed") {
      status("Direct connection failed — checking network path…", "error");
      if (session?.role === "host" && peerReady && iceRestartAttempts < 2) {
        iceRestartAttempts++;
        setTimeout(() => startOffer(true), 1400);
      } else if (iceRestartAttempts >= 2) {
        status("Could not connect directly. This network may require TURN, which is disabled to keep TerraNet free.", "error");
      }
    }
  });
  return pc;
}
async function flushCandidates() {
  if (!pc?.remoteDescription) return;
  for (const c of candidates.splice(0)) { try { await pc.addIceCandidate(c); } catch (e) { console.warn(e); } }
}
async function startOffer(restart = false) {
  if (!session || session.role !== "host" || !peerReady || makingOffer) return;
  makingOffer = true;
  try {
    const conn = makePeer();
    channel = conn.createDataChannel("terranet-presence");
    channel.addEventListener("open", () => status("Connected", "connected"));
    await conn.setLocalDescription(await conn.createOffer(restart ? { iceRestart: true } : undefined));
    signal("offer", conn.localDescription);
    status("Establishing connection…", "connecting");
  } catch (e) { status("Could not start connection", "error"); showToast(e.message); }
  finally { makingOffer = false; }
}
async function handleSignal(type, payload) {
  if (type === "offer" && session.role === "guest") {
    const queuedCandidates = candidates;
    const conn = makePeer();
    candidates = queuedCandidates;
    await conn.setRemoteDescription(payload);
    await conn.setLocalDescription(await conn.createAnswer());
    await flushCandidates();
    signal("answer", conn.localDescription);
    status("Establishing connection…", "connecting");
  } else if (type === "answer" && session.role === "host" && pc) {
    await pc.setRemoteDescription(payload); await flushCandidates();
  } else if (type === "candidate" && payload) {
    if (!pc?.remoteDescription) candidates.push(payload);
    else { try { await pc.addIceCandidate(payload); } catch (e) { console.warn(e); } }
  }
}
function reconnect() {
  if (!session || leaving || retryTimer) return;
  const delay = Math.min(1000 * (2 ** retries++), 15000);
  status("Signaling disconnected — reconnecting…", "warning");
  retryTimer = setTimeout(() => { retryTimer = null; connect(); }, delay);
}
function connect() {
  if (!session || leaving || !navigator.onLine) return;
  if (ws && [WebSocket.OPEN, WebSocket.CONNECTING].includes(ws.readyState)) return;
  try { ws = new WebSocket(socketUrl()); } catch { reconnect(); return; }
  ws.addEventListener("open", () => {
    retries = 0; status("Network session active — waiting for peer", "waiting");
    $("network-message").textContent = "Session restored. Waiting for the other device.";
  });
  ws.addEventListener("message", async e => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    try {
      if (m.type === "session-ready" || m.type === "waiting") status("Waiting for another device…", "waiting");
      else if (m.type === "peer-ready") {
        peerReady = true; status("Peer found — establishing connection…", "connecting");
        if (session.role === "host") await startOffer();
      } else if (m.type === "peer-offline") {
        peerReady = false; closePeer(); status("Peer offline — waiting to reconnect", "warning");
      } else if (m.type === "room-closed") {
        leaving = true; peerReady = false; closePeer(); clear(); ws?.close(); showSession(false);
        status("Network closed"); showToast("The network creator closed this Network.");
      } else if (["offer","answer","candidate"].includes(m.type)) await handleSignal(m.type, m.payload);
    } catch (err) { console.error(err); status("Connection negotiation failed", "error"); }
  });
  ws.addEventListener("close", () => { peerReady = false; closePeer(); if (!leaving && session) reconnect(); });
  ws.addEventListener("error", () => status("Signaling unavailable — retrying…", "warning"));
}
async function createNetwork() {
  $("create-network").disabled = true;
  try {
    const d = await api("/api/rooms", { method: "POST", body: "{}" });
    session = { roomId: d.roomId, sessionToken: d.sessionToken, role: "host" };
    iceRestartAttempts = 0; save(); leaving = false; renderSession(); status("Network created — waiting for someone to join", "waiting"); connect();
  } catch (e) { showToast(e.message); }
  finally { $("create-network").disabled = false; }
}
async function joinNetwork() {
  const id = $("network-id-input").value.trim();
  if (!/^[a-f0-9]{64}$/i.test(id)) return showToast("Enter the complete 64-character Network ID.");
  $("join-network").disabled = true;
  try {
    const old = restore();
    const token = old?.role === "guest" && old.roomId === id ? old.sessionToken : null;
    const d = await api("/api/rooms/" + id + "/join", { method: "POST", body: JSON.stringify({ sessionToken: token }) });
    session = { roomId: id, sessionToken: d.sessionToken, role: "guest" };
    iceRestartAttempts = 0; save(); leaving = false; renderSession(); status("Joining network…", "connecting"); connect();
  } catch (e) { showToast(e.message); }
  finally { $("join-network").disabled = false; }
}
async function leaveNetwork() {
  if (!session) return;
  leaving = true; clearTimeout(retryTimer); retryTimer = null;
  try { await api("/api/rooms/" + session.roomId, { method: "DELETE",
    body: JSON.stringify({ role: session.role, sessionToken: session.sessionToken }) }); }
  catch (e) { console.warn("Leave request:", e); }
  peerReady = false; closePeer(); ws?.close(1000, "User left"); ws = null; clear(); showSession(false);
  $("network-id-input").value = ""; status("Not connected"); leaving = false; showToast("You left the Network.");
}
$("create-network").addEventListener("click", createNetwork);
$("join-network").addEventListener("click", joinNetwork);
$("leave-network").addEventListener("click", leaveNetwork);
$("copy-network-id").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(session.roomId); showToast("Network ID copied."); }
  catch { showToast("Copy the Network ID manually."); }
});
$("network-id-input").addEventListener("keydown", e => { if (e.key === "Enter") joinNetwork(); });
$("theme-toggle").addEventListener("click", () => {
  const light = document.body.classList.toggle("light"); localStorage.setItem("terranet-theme", light ? "light" : "dark");
});
$("menu-toggle").addEventListener("click", () => $("sidebar").classList.toggle("open"));
$("year").textContent = new Date().getFullYear();
window.addEventListener("online", () => { $("connection-label").textContent = "Internet available"; connect(); });
window.addEventListener("offline", () => { $("connection-label").textContent = "Internet offline"; status("Offline — Network session saved", "warning"); });
$("connection-label").textContent = navigator.onLine ? "Internet available" : "Internet offline";
session = restore();
if (session) {
  renderSession();
  if (configured()) { status("Restoring previous Network…", "connecting"); connect(); }
  else status("Saved session — signaling not configured", "warning");
}
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(console.warn));
}
