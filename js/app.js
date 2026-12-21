import { initTheme } from "./core/theme.js";
import { showToast } from "./components/toast.js";
import { TerraPeer } from "./core/peer.js";
import { renderQr, scanQr } from "./core/qr.js";

initTheme();
const byId = (id) => document.getElementById(id);
const dot = byId("connection-dot");
const connectionLabel = byId("connection-label");
const networkState = byId("network-state");
const peerState = byId("peer-state");
const messageLog = byId("message-log");
const emptyMessages = byId("empty-messages");
let connected = false;
let peer;
let stopScanner = null;
let scanTarget = "remote-offer";

function showConnectionQr(code) {
  const output = byId("local-qr");
  try {
    renderQr(output, code);
    const caption = document.createElement("p");
    caption.textContent = "Scan this code with the other TerraNet device.";
    output.append(caption);
  } catch (error) {
    output.textContent = "This connection code is too large for one QR image. Use Copy connection code instead.";
    showToast(error.message || "Could not generate QR code.");
  }
}

function closeScanner() {
  stopScanner?.();
  stopScanner = null;
  if (byId("qr-scanner").open) byId("qr-scanner").close();
}

async function openScanner(target) {
  scanTarget = target;
  const dialog = byId("qr-scanner");
  const help = byId("scanner-help");
  const video = byId("scanner-video");
  try {
    if (!("BarcodeDetector" in window)) {
      throw new Error("QR camera scanning is not supported in this browser. Paste the code manually instead.");
    }
    dialog.showModal();
    help.textContent = "Allow camera access and point it at the other device’s TerraNet QR code.";
    stopScanner = await scanQr(video, (value) => {
      try {
        const data = JSON.parse(value);
        const expected = scanTarget === "remote-offer" ? "offer" : "answer";
        if (data?.app !== "TerraNet" || data.version !== 1 || data.type !== expected || typeof data.sdp !== "string") {
          throw new Error("This QR code is not a TerraNet " + expected + " code.");
        }
        byId(scanTarget).value = value;
        closeScanner();
        showToast(expected === "offer" ? "Offer QR scanned. Create the answer." : "Answer QR scanned. Apply the answer.");
      } catch (error) {
        help.textContent = error.message || "Invalid TerraNet QR code.";
      }
    }, (message) => {
      help.textContent = message;
    });
  } catch (error) {
    closeScanner();
    showToast(error.message || "Could not start QR scanner.");
  }
}

function updateConnection() {
  const online = navigator.onLine;
  connectionLabel.textContent = online ? "Network available" : "Offline";
  networkState.textContent = online ? "Available" : "Offline";
  dot.style.background = online ? "#62d6a6" : "#e0ad58";
}
window.addEventListener("online", updateConnection);
window.addEventListener("offline", updateConnection);
updateConnection();

function setPeerState(state) {
  const labels = {
    new: "Preparing connection",
    connecting: "Connecting…",
    connected: "Peer connected",
    disconnected: "Peer disconnected",
    failed: "Connection failed",
    closed: "Not connected",
    error: "Channel error"
  };
  connected = state === "connected";
  peerState.dataset.state = state;
  peerState.querySelector("span").textContent = labels[state] || state;
  byId("peer-summary").textContent = connected ? "Connected" : (labels[state] || "Disconnected");
  byId("message-input").disabled = !connected;
  byId("send-message").disabled = !connected;
  byId("disconnect-peer").disabled = !peer || state === "closed";
  if (connected) {
    byId("message-input").placeholder = "Write a message…";
    showToast("Peer-to-peer connection established");
  } else {
    byId("message-input").placeholder = "Connect a device before sending a message…";
  }
}

function addMessage({ text, time = Date.now(), outgoing }) {
  emptyMessages?.remove();
  const item = document.createElement("article");
  item.className = "message-item " + (outgoing ? "outgoing" : "incoming");
  const body = document.createElement("p");
  body.textContent = text;
  const meta = document.createElement("time");
  meta.dateTime = new Date(time).toISOString();
  meta.textContent = new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) +
    (outgoing ? " · You" : " · Peer");
  item.append(body, meta);
  messageLog.append(item);
  messageLog.scrollTop = messageLog.scrollHeight;
}

function createPeer() {
  if (!("RTCPeerConnection" in window)) {
    throw new Error("This browser does not support WebRTC. Try a recent version of Chrome, Edge, or Firefox.");
  }
  peer = new TerraPeer({
    onState: setPeerState,
    onMessage: (message) => addMessage(message)
  });
}

byId("create-offer").addEventListener("click", async () => {
  const button = byId("create-offer");
  button.disabled = true;
  button.textContent = "Preparing offer…";
  try {
    createPeer();
    const code = await peer.createOffer();
    byId("local-code").value = code;
    showConnectionQr(code);
    byId("remote-answer").value = "";
    byId("copy-code").disabled = false;
    showToast("Offer ready. Share it with the other device.");
  } catch (error) {
    showToast(error.message || "Could not create an offer.");
  } finally {
    button.disabled = false;
    button.textContent = "Create offer";
  }
});

byId("accept-offer").addEventListener("click", async () => {
  const button = byId("accept-offer");
  const offer = byId("remote-offer").value.trim();
  if (!offer) return showToast("Paste the offer code first.");
  button.disabled = true;
  button.textContent = "Creating answer…";
  try {
    createPeer();
    const answer = await peer.acceptOffer(offer);
    byId("local-code").value = answer;
    showConnectionQr(answer);
    byId("copy-code").disabled = false;
    showToast("Answer ready. Send it back to Device A.");
  } catch (error) {
    showToast(error.message || "Could not accept that offer.");
  } finally {
    button.disabled = false;
    button.textContent = "Create answer";
  }
});

byId("apply-answer").addEventListener("click", async () => {
  const answer = byId("remote-answer").value.trim();
  if (!answer) return showToast("Paste the answer code first.");
  try {
    if (!peer) throw new Error("Create an offer on this device first.");
    await peer.acceptAnswer(answer);
    showToast("Answer received. Connecting to peer…");
  } catch (error) {
    showToast(error.message || "Could not apply the answer.");
  }
});

byId("copy-code").addEventListener("click", async () => {
  const code = byId("local-code").value;
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code);
    showToast("Connection code copied");
  } catch {
    byId("local-code").focus();
    byId("local-code").select();
    showToast("Select and copy the connection code");
  }
});

byId("disconnect-peer").addEventListener("click", () => {
  peer?.close();
  peer = null;
  byId("local-code").value = "";
  byId("remote-offer").value = "";
  byId("remote-answer").value = "";
  byId("copy-code").disabled = true;
  showToast("Peer disconnected");
});

byId("message-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = byId("message-input");
  const message = input.value.trim();
  if (!message || !connected || !peer) return;
  try {
    peer.send(message);
    addMessage({ text: message, outgoing: true });
    input.value = "";
    input.focus();
  } catch (error) {
    showToast(error.message || "Message could not be sent.");
  }
});

byId("scan-offer").addEventListener("click", () => openScanner("remote-offer"));
byId("scan-answer").addEventListener("click", () => openScanner("remote-answer"));
byId("close-scanner").addEventListener("click", closeScanner);
byId("qr-scanner").addEventListener("click", (event) => {
  if (event.target === byId("qr-scanner")) closeScanner();
});
byId("qr-scanner").addEventListener("close", () => {
  stopScanner?.();
  stopScanner = null;
});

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
