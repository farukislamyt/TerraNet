import { SIGNALING_URL } from "./config.js";
import { showToast } from "./components/toast.js";

const API = SIGNALING_URL.replace(/\/$/, "");
const SESSION_KEY = "terranet-profile-v1";
const $ = id => document.getElementById(id);
let session = null;
let chats = [];
let activeFriend = null;
let pollTimer = null;
let loading = false;

function readSession() {
  try {
    const value = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
    return value && /^TN-[a-f0-9]{20}$/i.test(value.profileId) && typeof value.token === "string" ? value : null;
  } catch { return null; }
}
function authBody(extra = {}) {
  return { profileId: session.profileId, token: session.token, ...extra };
}
async function api(path, options = {}) {
  const response = await fetch(API + path, {
    ...options,
    cache: "no-store",
    headers: { "content-type": "application/json", ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Chat request failed.");
  return data;
}
function node(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}
function initials(name) {
  return (name || "?").trim().split(/\s+/).slice(0, 2).map(part => part[0] || "").join("").toUpperCase();
}
function formatTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
function formatDay(value) {
  const date = new Date(value);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return "Today";
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}
function navigateProfile() {
  history.pushState({ terranetPage: "profile" }, "", "#profile");
  window.dispatchEvent(new PopStateEvent("popstate"));
}
function buildChatUI(root) {
  root.innerHTML = `
    <div class="chat-page">
      <section class="chat-list-view" id="chat-list-view">
        <div class="chat-page-heading">
          <div><p class="eyebrow">YOUR CONNECTIONS</p><h2>Messages</h2><p class="chat-subtitle">Private conversations with your friends.</p></div>
          <button class="secondary-button chat-refresh" id="chat-refresh" type="button" aria-label="Refresh chats">↻</button>
        </div>
        <label class="sr-only" for="chat-search">Search chats</label>
        <input id="chat-search" class="chat-search" type="search" placeholder="Search friends…" autocomplete="off">
        <div id="chat-list" class="chat-list" aria-live="polite"><p class="profile-empty">Loading conversations…</p></div>
      </section>
      <section class="chat-thread-view" id="chat-thread-view" hidden>
        <header class="chat-thread-header">
          <button class="chat-back" id="chat-back" type="button" aria-label="Back to conversations">←</button>
          <div class="chat-avatar" id="chat-avatar">?</div>
          <div class="chat-peer"><strong id="chat-peer-name">Friend</strong><small id="chat-peer-id"></small></div>
        </header>
        <div class="chat-messages" id="chat-messages" aria-live="polite"><p class="profile-empty">Loading messages…</p></div>
        <form class="chat-composer" id="chat-composer">
          <textarea id="chat-message-input" rows="1" maxlength="4000" placeholder="Write a message…" required></textarea>
          <button class="chat-send" id="chat-send" type="submit" aria-label="Send message"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4Z"/></svg></button>
        </form>
        <p class="chat-encryption-note">Messages are stored on TerraNet servers. End-to-end encryption is not enabled yet.</p>
      </section>
    </div>`;
  $("chat-refresh").addEventListener("click", loadChats);
  $("chat-search").addEventListener("input", renderChatList);
  $("chat-back").addEventListener("click", closeChat);
  $("chat-composer").addEventListener("submit", sendMessage);
}
function renderChatList() {
  const box = $("chat-list");
  if (!box) return;
  const query = $("chat-search").value.trim().toLowerCase();
  const filtered = chats.filter(item => item.friend.name.toLowerCase().includes(query));
  box.replaceChildren();
  if (!session) {
    const empty = node("div", "chat-empty");
    empty.append(node("strong", "", "Create your TerraNet profile"));
    empty.append(node("p", "", "Your accepted friends and conversations will appear here."));
    const button = node("button", "primary-button", "Open Profile");
    button.type = "button";
    button.addEventListener("click", navigateProfile);
    empty.append(button);
    box.append(empty);
    return;
  }
  if (!filtered.length) {
    box.append(node("p", "profile-empty", query ? "No matching friends." : "No friends yet. Add and accept friends in Discover or Profile to start chatting."));
    return;
  }
  for (const item of filtered) {
    const row = node("button", "chat-list-item");
    row.type = "button";
    if (activeFriend?.id === item.friend.id) row.classList.add("active");
    const avatar = node("span", "chat-avatar", initials(item.friend.name));
    const details = node("span", "chat-list-details");
    const top = node("span", "chat-list-top");
    top.append(node("strong", "", item.friend.name));
    if (item.lastMessage) top.append(node("time", "", formatTime(item.lastMessage.createdAt)));
    const preview = item.lastMessage
      ? (item.lastMessage.fromId === session.profileId ? "You: " : "") + item.lastMessage.text
      : "Start a conversation";
    const bottom = node("span", "chat-list-bottom");
    bottom.append(node("span", "chat-preview", preview));
    if (item.unread) bottom.append(node("span", "chat-unread", String(item.unread)));
    details.append(top, bottom);
    row.append(avatar, details);
    row.addEventListener("click", () => openChat(item.friend));
    box.append(row);
  }
}
async function loadChats() {
  if (loading) return;
  session = readSession();
  if (!session) { chats = []; renderChatList(); return; }
  loading = true;
  try {
    const data = await api("/api/chats/list", { method: "POST", body: JSON.stringify(authBody()) });
    chats = Array.isArray(data.chats) ? data.chats : [];
    renderChatList();
  } catch (error) {
    $("chat-list").replaceChildren(node("p", "profile-empty", error.message));
  } finally { loading = false; }
}
function openChat(friend) {
  activeFriend = friend;
  $("chat-list-view").hidden = true;
  $("chat-thread-view").hidden = false;
  $("chat-avatar").textContent = initials(friend.name);
  $("chat-peer-name").textContent = friend.name;
  $("chat-peer-id").textContent = friend.id;
  $("chat-message-input").value = "";
  $("chat-message-input").focus();
  loadMessages(true);
}
function closeChat() {
  activeFriend = null;
  $("chat-thread-view").hidden = true;
  $("chat-list-view").hidden = false;
  renderChatList();
  loadChats();
}
function renderMessages(messages, forceBottom = false) {
  const box = $("chat-messages");
  const wasNearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 90;
  box.replaceChildren();
  if (!messages.length) {
    box.append(node("p", "chat-first-message", "Say hello to start your conversation."));
    return;
  }
  let lastDay = "";
  for (const message of messages) {
    const day = formatDay(message.createdAt);
    if (day !== lastDay) {
      box.append(node("div", "chat-day-divider", day));
      lastDay = day;
    }
    const mine = message.fromId === session.profileId;
    const bubble = node("div", mine ? "chat-message mine" : "chat-message");
    bubble.append(node("p", "chat-message-text", message.text));
    bubble.append(node("time", "chat-message-time", formatTime(message.createdAt)));
    box.append(bubble);
  }
  if (forceBottom || wasNearBottom) box.scrollTop = box.scrollHeight;
}
async function loadMessages(forceBottom = false) {
  if (!activeFriend || !session) return;
  try {
    const data = await api("/api/chats/messages", {
      method: "POST",
      body: JSON.stringify(authBody({ friendId: activeFriend.id }))
    });
    renderMessages(data.messages || [], forceBottom);
    loadChats();
  } catch (error) {
    $("chat-messages").replaceChildren(node("p", "profile-empty", error.message));
  }
}
async function sendMessage(event) {
  event.preventDefault();
  if (!activeFriend || !session) return;
  const input = $("chat-message-input");
  const text = input.value.trim();
  if (!text) return;
  const button = $("chat-send");
  button.disabled = true;
  try {
    await api("/api/chats/send", {
      method: "POST",
      body: JSON.stringify(authBody({ friendId: activeFriend.id, text }))
    });
    input.value = "";
    await loadMessages(true);
  } catch (error) { showToast(error.message); }
  finally { button.disabled = false; input.focus(); }
}
function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (document.hidden || location.hash !== "#chats") return;
    if (activeFriend) loadMessages();
    else loadChats();
  }, 5000);
}
export function initChatPage() {
  const root = $("page-chats");
  if (!root) return;
  buildChatUI(root);
  session = readSession();
  loadChats();
  startPolling();
  window.addEventListener("terranet:pagechange", event => {
    if (event.detail?.page === "chats") {
      session = readSession();
      loadChats();
      if (activeFriend) loadMessages();
    }
  });
  window.addEventListener("storage", event => {
    if (event.key === SESSION_KEY) { session = readSession(); loadChats(); }
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && location.hash === "#chats") {
      if (activeFriend) loadMessages();
      else loadChats();
    }
  });
}
