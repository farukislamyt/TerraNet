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
let replyTarget = null;
let editTarget = null;
let allMessages = [];
let messageSearch = "";
let chatSearchTimer = null;
let searchMatches = new Map();
const APP_BASE = new URL("./", document.baseURI).pathname;
function chatRouteId() {
  const relative = location.pathname.startsWith(APP_BASE) ? location.pathname.slice(APP_BASE.length) : "";
  return relative.match(/^chats\/(TN-[a-f0-9]{20})\/?$/i)?.[1]?.toUpperCase()
    || location.hash.match(/^#chats\/(TN-[a-f0-9]{20})$/i)?.[1]?.toUpperCase()
    || null;
}
function isChatsRoute() {
  const relative = location.pathname.startsWith(APP_BASE) ? location.pathname.slice(APP_BASE.length) : "";
  return /^chats(?:\/|$)/i.test(relative) || location.hash.startsWith("#chats");
}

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
        <input id="chat-search" class="chat-search" type="search" placeholder="Search people or messages…" autocomplete="off">
        <div id="chat-list" class="chat-list" aria-live="polite"><p class="profile-empty">Loading conversations…</p></div>
      </section>
      <section class="chat-thread-view" id="chat-thread-view" hidden>
        <header class="chat-thread-header">
          <button class="chat-back" id="chat-back" type="button" aria-label="Back to conversations">←</button>
          <div class="chat-avatar" id="chat-avatar">?</div>
          <div class="chat-peer"><strong id="chat-peer-name">Friend</strong><small id="chat-peer-status">TerraNet friend</small></div>
          <div class="chat-menu-wrap">
            <button class="chat-menu-trigger" id="chat-menu-trigger" type="button" aria-label="Conversation options" aria-expanded="false" aria-controls="chat-menu">⋮</button>
            <div class="chat-menu" id="chat-menu" hidden>
              <button type="button" data-chat-action="copy-id">Copy profile ID</button>
              <button type="button" data-chat-action="refresh">Refresh messages</button>
              <button type="button" data-chat-action="close">Close conversation</button>
              <div class="chat-menu-note">Messages are stored on TerraNet servers. End-to-end encryption is not enabled yet.</div>
            </div>
          </div>
        </header>
        <div class="chat-messages" id="chat-messages" aria-live="polite"><p class="profile-empty">Loading messages…</p></div>
        <div class="chat-compose-context" id="chat-compose-context" hidden></div>
        <form class="chat-composer" id="chat-composer">
          <textarea id="chat-message-input" rows="1" maxlength="4000" placeholder="Write a message…" required></textarea>
          <button class="chat-send" id="chat-send" type="submit" aria-label="Send message"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4Z"/></svg></button>
        </form>
      </section>
    </div>`;
  $("chat-refresh").addEventListener("click", loadChats);
  $("chat-search").addEventListener("input", () => {
    clearTimeout(chatSearchTimer);
    const query = $("chat-search").value.trim();
    searchMatches.clear();
    if (!query) { renderChatList(); return; }
    renderChatList();
    chatSearchTimer = setTimeout(() => searchChats(query), 280);
  });
  $("chat-back").addEventListener("click", closeChat);
  $("chat-menu-trigger").addEventListener("click", () => {
    const menu = $("chat-menu");
    menu.hidden = !menu.hidden;
    $("chat-menu-trigger").setAttribute("aria-expanded", String(!menu.hidden));
  });
  $("chat-menu").addEventListener("click", async event => {
    const action = event.target.closest("[data-chat-action]")?.dataset.chatAction;
    if (!action) return;
    $("chat-menu").hidden = true;
    $("chat-menu-trigger").setAttribute("aria-expanded", "false");
    if (action === "refresh") await loadMessages(true);
    if (action === "close") closeChat();
    if (action === "copy-id" && activeFriend) {
      try { await navigator.clipboard.writeText(activeFriend.id); showToast("Profile ID copied"); }
      catch { showToast("Copy is not available in this browser."); }
    }
  });
  document.addEventListener("click", event => {
    if (!event.target.closest(".chat-menu-wrap") && $("chat-menu") && !$("chat-menu").hidden) {
      $("chat-menu").hidden = true;
      $("chat-menu-trigger")?.setAttribute("aria-expanded", "false");
    }
  });
  $("chat-composer").addEventListener("submit", sendMessage);
  $("chat-message-input").addEventListener("input", resizeComposer);
}
function renderChatList() {
  const box = $("chat-list");
  if (!box) return;
  const query = $("chat-search").value.trim().toLowerCase();
  const filtered = chats.filter(item => item.friend.name.toLowerCase().includes(query) || searchMatches.has(item.friend.id));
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
    if (item.unread > 0) row.classList.add("has-unread");
    const avatar = node("span", "chat-avatar", initials(item.friend.name));
    const details = node("span", "chat-list-details");
    const top = node("span", "chat-list-top");
    top.append(node("strong", "", item.friend.name));
    if (item.lastMessage) top.append(node("time", "", formatTime(item.lastMessage.createdAt)));
    const match = searchMatches.get(item.friend.id);
    const preview = match
      ? "Match: " + match.text
      : item.lastMessage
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
async function searchChats(query) {
  if (!session || query.length < 2) return;
  try {
    const data = await api("/api/chats/search", { method: "POST", body: JSON.stringify(authBody({ query })) });
    if ($("chat-search")?.value.trim() !== query) return;
    searchMatches = new Map((data.results || []).map(item => [item.friend.id, item.message]));
    renderChatList();
  } catch (error) { showToast(error.message); }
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
    const routeId = chatRouteId();
    if (routeId && !activeFriend) {
      const match = chats.find(item => item.friend.id === routeId);
      if (match) openChat(match.friend, false);
    }
  } catch (error) {
    $("chat-list").replaceChildren(node("p", "profile-empty", error.message));
  } finally { loading = false; }
}
function updatePeerStatus(lastActiveAt) {
  const status = $("chat-peer-status");
  if (!status) return;
  const elapsed = Date.now() - Number(lastActiveAt || 0);
  if (elapsed >= 0 && elapsed < 90000) status.textContent = "Online";
  else if (lastActiveAt) status.textContent = "Last seen " + formatTime(lastActiveAt);
  else status.textContent = "Status unavailable";
}
function openChat(friend, updateRoute = true) {
  activeFriend = friend;
  if (updateRoute) history.pushState({ terranetPage: "chats", chatId: friend.id }, "", APP_BASE + "chats/" + friend.id);
  $("chat-list-view").hidden = true;
  $("chat-thread-view").hidden = false;
  $("chat-avatar").textContent = initials(friend.name);
  $("chat-peer-name").textContent = friend.name;
  $("chat-menu").hidden = true;
  $("chat-menu-trigger").setAttribute("aria-expanded", "false");
  updatePeerStatus(friend.lastActiveAt);
  $("chat-message-input").value = "";
  resizeComposer();
  $("chat-message-input").focus();
  loadMessages(true);
}
function closeChat() {
  activeFriend = null;
  history.pushState({ terranetPage: "chats" }, "", APP_BASE + "chats");
  $("chat-thread-view").hidden = true;
  $("chat-menu").hidden = true;
  $("chat-list-view").hidden = false;
  renderChatList();
  loadChats();
}
function setComposeContext() {
  const box = $("chat-compose-context");
  if (!box) return;
  if (!replyTarget && !editTarget) { box.hidden = true; box.replaceChildren(); return; }
  box.hidden = false;
  box.replaceChildren();
  const label = node("span", "", editTarget ? "Editing message" : "Replying to " + (replyTarget.fromName || "message"));
  const preview = node("small", "", editTarget ? editTarget.text : replyTarget.text);
  const cancel = node("button", "chat-context-cancel", "Cancel");
  cancel.type = "button";
  cancel.addEventListener("click", () => {
    replyTarget = null; editTarget = null;
    $("chat-message-input").value = "";
    $("chat-message-input").placeholder = "Write a message…";
    setComposeContext();
  });
  box.append(label, preview, cancel);
}
function messageAction(action, message, extra = {}) {
  api("/api/chats/message-action", {
    method: "POST",
    body: JSON.stringify(authBody({ friendId: activeFriend.id, messageId: message.id, action, ...extra }))
  }).then(() => loadMessages()).catch(error => showToast(error.message));
}
function renderMessages(messages, forceBottom = false) {
  const box = $("chat-messages");
  if (!box) return;
  const wasNearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 90;
  allMessages = messages || [];
  const query = messageSearch;
  const visible = query ? allMessages.filter(message => (message.text || "").toLowerCase().includes(query) || (message.replyTo?.text || "").toLowerCase().includes(query)) : allMessages;
  box.replaceChildren();
  if (!visible.length) {
    box.append(node("p", "chat-first-message", query ? "No messages match your search." : "Say hello to start your conversation."));
    return;
  }
  let lastDay = "";
  for (const message of visible) {
    const day = formatDay(message.createdAt);
    if (day !== lastDay) {
      box.append(node("div", "chat-day-divider", day));
      lastDay = day;
    }
    const mine = message.fromId === session.profileId;
    const bubble = node("article", mine ? "chat-message mine" : "chat-message");
    if (message.deletedAt) {
      bubble.classList.add("message-deleted");
      bubble.append(node("p", "chat-message-text", "This message was deleted"));
    } else {
      if (message.replyTo) {
        const quote = node("div", "chat-reply-quote");
        quote.append(node("strong", "", message.replyTo.fromName || "Message"));
        quote.append(node("span", "", message.replyTo.text || ""));
        bubble.append(quote);
      }
      bubble.append(node("p", "chat-message-text", message.text));
      const meta = node("div", "chat-message-meta");
      if (message.editedAt) meta.append(node("span", "chat-edited", "edited"));
      meta.append(node("time", "chat-message-time", formatTime(message.createdAt)));
      if (mine) meta.append(node("span", "chat-message-status", message.status === "read" ? "✓✓ Read" : message.status === "delivered" ? "✓✓ Delivered" : "✓ Sent"));
      bubble.append(meta);
      if (message.reactions && Object.keys(message.reactions).length) {
        const reactions = node("div", "chat-reactions");
        for (const [emoji, users] of Object.entries(message.reactions)) {
          const chip = node("button", users.includes(session.profileId) ? "chat-reaction active" : "chat-reaction", emoji + " " + users.length);
          chip.type = "button";
          chip.addEventListener("click", () => messageAction("react", message, { emoji }));
          reactions.append(chip);
        }
        bubble.append(reactions);
      }
      const actions = node("div", "chat-message-actions");
      const reply = node("button", "", "Reply");
      reply.type = "button";
      reply.addEventListener("click", () => {
        replyTarget = { id: message.id, fromName: message.fromName || (mine ? "You" : activeFriend.name), text: message.text };
        editTarget = null;
        $("chat-message-input").value = "";
        $("chat-message-input").placeholder = "Write a reply…";
        setComposeContext();
        $("chat-message-input").focus();
      });
      actions.append(reply);
      const copy = node("button", "", "Copy");
      copy.type = "button";
      copy.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(message.text || ""); showToast("Message copied"); }
        catch { showToast("Copy is not available in this browser."); }
      });
      actions.append(copy);
      for (const emoji of ["👍", "❤️", "😂"]) {
        const react = node("button", "", emoji);
        react.type = "button";
        react.setAttribute("aria-label", "React " + emoji);
        react.addEventListener("click", () => messageAction("react", message, { emoji }));
        actions.append(react);
      }
      if (mine) {
        const edit = node("button", "", "Edit");
        edit.type = "button";
        edit.addEventListener("click", () => {
          editTarget = message; replyTarget = null;
          $("chat-message-input").value = message.text;
          $("chat-message-input").placeholder = "Edit your message…";
          setComposeContext();
          $("chat-message-input").focus();
        });
        const del = node("button", "", "Delete");
        del.type = "button";
        del.addEventListener("click", () => {
          if (confirm("Delete this message?")) messageAction("delete", message);
        });
        actions.append(edit, del);
      }
      bubble.append(actions);
    }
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
    if (data.friend?.lastActiveAt) { activeFriend.lastActiveAt = data.friend.lastActiveAt; updatePeerStatus(activeFriend.lastActiveAt); }
    renderMessages(data.messages || [], forceBottom);
    // Reading is acknowledged separately so the sender can observe Delivered
    // before the recipient actually opens the conversation.
    if ((data.messages || []).some(message => message.fromId !== session.profileId && !message.deletedAt)) {
      api("/api/chats/read", {
        method: "POST",
        body: JSON.stringify(authBody({ friendId: activeFriend.id }))
      }).catch(error => console.warn("Read receipt update failed:", error));
    }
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
    if (editTarget) {
      await api("/api/chats/message-action", {
        method: "POST",
        body: JSON.stringify(authBody({ friendId: activeFriend.id, messageId: editTarget.id, action: "edit", text }))
      });
    } else {
      await api("/api/chats/send", {
        method: "POST",
        body: JSON.stringify(authBody({ friendId: activeFriend.id, text, replyToId: replyTarget?.id || null }))
      });
    }
    input.value = "";
    input.placeholder = "Write a message…";
    replyTarget = null; editTarget = null; setComposeContext();
    await loadMessages(true);
  } catch (error) { showToast(error.message); }
  finally { button.disabled = false; input.focus(); }
}
function resizeComposer() {
  const input = $("chat-message-input");
  if (!input) return;
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 120) + "px";
}
function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (document.hidden || !isChatsRoute()) return;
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
      const routeId = event.detail?.chatId || chatRouteId();
      if (routeId) {
        const found = chats.find(item => item.friend.id === routeId);
        if (found) openChat(found.friend, false);
      } else if (activeFriend) { activeFriend = null; $("chat-thread-view").hidden = true; $("chat-list-view").hidden = false; }
    }
  });
  window.addEventListener("storage", event => {
    if (event.key === SESSION_KEY) { session = readSession(); loadChats(); }
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && isChatsRoute()) {
      if (activeFriend) loadMessages();
      else loadChats();
    }
  });
}
