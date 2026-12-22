import { SIGNALING_URL, VAPID_PUBLIC_KEY } from "./config.js";
import { showToast } from "./components/toast.js";

const $ = id => document.getElementById(id);
const API = SIGNALING_URL.replace(/\/$/, "");
const KEY = "terranet-profile-v1";
let profileSession = null;
let profile = null;
let knownFriendIds = new Set();

function savedSession() {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || "null");
    return value && /^TN-[a-f0-9]{20}$/i.test(value.profileId) && typeof value.token === "string" ? value : null;
  } catch { return null; }
}
function saveSession() { localStorage.setItem(KEY, JSON.stringify(profileSession)); }
function authBody(extra = {}) { return { profileId: profileSession.profileId, token: profileSession.token, ...extra }; }
async function api(path, options = {}) {
  const response = await fetch(API + path, {
    ...options, cache: "no-store",
    headers: { "content-type": "application/json", ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "Profile request failed.");
    error.status = response.status;
    throw error;
  }
  return data;
}
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function profileRow(item, actionText, action) {
  const row = element("div", "profile-list-row");
  const details = element("div", "profile-list-details");
  details.append(element("strong", "", item.name || "Unknown profile"));
  details.append(element("small", "", item.id));
  row.append(details);
  if (actionText) {
    const button = element("button", "secondary-button", actionText);
    button.type = "button";
    button.addEventListener("click", () => action(button));
    row.append(button);
  }
  return row;
}

function decodeVapidKey(value) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from(raw, char => char.charCodeAt(0));
}
async function refreshNotificationButton() {
  const button = $("enable-notifications");
  if (!button) return;
  if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    button.disabled = true;
    button.textContent = "Not supported";
    $("notification-help").textContent = "This browser does not support Web Push notifications.";
    return;
  }
  try {
    const registration = await navigator.serviceWorker.register("./sw.js");
    const subscription = await registration.pushManager.getSubscription();
    if (subscription && Notification.permission === "granted") {
      button.textContent = "Enabled";
      $("notification-help").textContent = "Push notifications are enabled on this device.";
    } else if (Notification.permission === "denied") {
      button.textContent = "Blocked";
      $("notification-help").textContent = "Notifications are blocked. Allow them in your browser's site settings.";
    } else {
      button.textContent = "Enable";
      $("notification-help").textContent = "Get friend requests and updates when TerraNet is in the background.";
    }
  } catch {
    button.textContent = "Retry";
  }
}
async function enableNotifications() {
  const button = $("enable-notifications");
  if (!profileSession || !profile) return showToast("Create or restore your profile first.");
  if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    return showToast("Web Push is not supported by this browser.");
  }
  if (!("PushManager" in window)) return showToast("Push notifications are not supported.");
  button.disabled = true;
  try {
    const permission = Notification.permission === "default"
      ? await Notification.requestPermission()
      : Notification.permission;
    if (permission !== "granted") {
      throw new Error(permission === "denied"
        ? "Notifications are blocked. Allow them in browser site settings."
        : "Notification permission was not granted.");
    }
    const registration = await navigator.serviceWorker.register("./sw.js");
    const ready = await navigator.serviceWorker.ready;
    const current = await ready.pushManager.getSubscription();
    const subscription = current || await ready.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: decodeVapidKey(VAPID_PUBLIC_KEY)
    });
    await api("/api/push/subscribe", {
      method: "POST",
      body: JSON.stringify(authBody({ subscription: subscription.toJSON() }))
    });
    button.textContent = "Enabled";
    $("notification-help").textContent = "Push notifications are enabled on this device.";
    showToast("Notifications enabled on this device.");
  } catch (error) {
    showToast(error.message || "Could not enable notifications.");
    await refreshNotificationButton();
  } finally {
    button.disabled = false;
  }
}

function renderProfile() {
  $("profile-create-card").hidden = true;
  $("profile-dashboard").hidden = false;
  $("profile-display-name").textContent = profile.name;
  $("profile-display-id").textContent = profile.id;
  $("profile-visibility-badge").textContent = profile.visibility === "public" ? "Public" : "Private";
  $("profile-visibility-badge").dataset.visibility = profile.visibility;
  $("profile-edit-name").value = profile.name;
  $("profile-edit-visibility").value = profile.visibility;
  refreshNotificationButton();
}
async function refreshSocial() {
  const [inbox, friends] = await Promise.all([
    api("/api/friends/inbox", { method: "POST", body: JSON.stringify(authBody()) }),
    api("/api/friends/list", { method: "POST", body: JSON.stringify(authBody()) })
  ]);
  const requestBox = $("friend-requests");
  requestBox.replaceChildren();
  $("request-count").textContent = String(inbox.requests.length);
  if (!inbox.requests.length) requestBox.append(element("p", "profile-empty", "No pending requests."));
  for (const request of inbox.requests) {
    const row = profileRow({ id: request.fromId, name: request.fromName });
    const actions = element("div", "request-actions");
    for (const [label, action, cls] of [["Accept", "accept", "accept-button"], ["Decline", "reject", "reject-button"]]) {
      const button = element("button", "secondary-button " + cls, label);
      button.type = "button";
      button.addEventListener("click", async () => {
        try {
          await api("/api/friends/respond", {
            method: "POST", body: JSON.stringify(authBody({ requestId: request.requestId, action }))
          });
          showToast(action === "accept" ? "Friend request accepted." : "Friend request declined.");
          await refreshSocial();
        } catch (error) { showToast(error.message); }
      });
      actions.append(button);
    }
    row.append(actions);
    requestBox.append(row);
  }
  knownFriendIds = new Set(friends.friends.map(friend => friend.id));
  const friendBox = $("friend-list");
  friendBox.replaceChildren();
  $("friend-count").textContent = String(friends.friends.length);
  if (!friends.friends.length) friendBox.append(element("p", "profile-empty", "No friends added yet."));
  for (const friend of friends.friends) friendBox.append(profileRow(friend));
  renderDiscoverProfiles(discoverProfiles);
}
async function loadProfile() {
  const data = await api("/api/profile/me", { method: "POST", body: JSON.stringify(authBody()) });
  profile = data.profile;
  renderProfile();
  await refreshSocial();
}
async function createProfile() {
  const name = $("profile-name-input").value.trim();
  const visibility = $("profile-visibility-input").value;
  if (name.length < 2) return showToast("Name must be at least 2 characters.");
  $("create-profile").disabled = true;
  try {
    const data = await api("/api/profile", { method: "POST", body: JSON.stringify({ name, visibility }) });
    profileSession = { profileId: data.profile.id, token: data.token };
    saveSession(); profile = data.profile; renderProfile(); await refreshSocial();
    showToast("Your TerraNet profile is ready.");
  } catch (error) { showToast(error.message); }
  finally { $("create-profile").disabled = false; }
}
async function saveProfile() {
  const name = $("profile-edit-name").value.trim();
  const visibility = $("profile-edit-visibility").value;
  if (name.length < 2) return showToast("Name must be at least 2 characters.");
  $("save-profile").disabled = true;
  try {
    const data = await api("/api/profile", { method: "PUT", body: JSON.stringify(authBody({ name, visibility })) });
    profile = data.profile; renderProfile(); showToast("Profile updated.");
  } catch (error) { showToast(error.message); }
  finally { $("save-profile").disabled = false; }
}
const sentRequests = new Set();

function renderDiscoverProfiles(items) {
  const box = $("discover-profiles");
  if (!box) return;
  const query = $("discover-search").value.trim().toLowerCase();
  const visible = items.filter(item => item.id !== profile?.id &&
    (!query || item.name.toLowerCase().includes(query)));
  $("discover-count").textContent = visible.length + (visible.length === 1 ? " public profile" : " public profiles");
  box.replaceChildren();
  if (!visible.length) {
    box.append(element("p", "profile-empty", query ? "No matching public profiles." : "No public profiles are available yet."));
    return;
  }
  for (const item of visible) {
    const alreadyFriend = knownFriendIds.has(item.id);
    const requested = sentRequests.has(item.id);
    const buttonText = alreadyFriend ? "Friends" : requested ? "Request sent" : profileSession ? "Add friend" : "Create profile";
    const row = profileRow(item, buttonText, async button => {
      if (!profileSession) {
        showToast("Create your profile in the Profile tab to add friends.");
        return;
      }
      button.disabled = true;
      try {
        await sendRequest(item.id);
        sentRequests.add(item.id);
        button.textContent = "Request sent";
      } catch (error) {
        showToast(error.message);
        button.disabled = false;
      }
    });
    const action = row.querySelector("button");
    if (action && (alreadyFriend || requested || !profileSession)) action.disabled = true;
    box.append(row);
  }
}
let discoverProfiles = [];
async function loadDiscoverProfiles() {
  const box = $("discover-profiles");
  if (!box) return;
  box.replaceChildren(element("p", "profile-empty", "Loading public profiles…"));
  try {
    const data = await api("/api/profiles");
    discoverProfiles = Array.isArray(data.profiles) ? data.profiles : [];
    renderDiscoverProfiles(discoverProfiles);
  } catch (error) {
    box.replaceChildren(element("p", "profile-empty", error.message || "Could not load public profiles."));
  }
}

async function searchProfiles() {
  const query = $("profile-search-input").value.trim();
  if (query.length < 2) return showToast("Enter at least 2 characters to search.");
  const box = $("profile-search-results");
  box.replaceChildren(element("p", "profile-empty", "Searching…"));
  try {
    const data = await api("/api/profiles?q=" + encodeURIComponent(query));
    box.replaceChildren();
    const results = data.profiles.filter(item => item.id !== profile.id);
    if (!results.length) box.append(element("p", "profile-empty", "No public profiles found."));
    for (const item of results) {
      box.append(profileRow(item, "Add friend", async () => {
        try { await sendRequest(item.id); }
        catch (error) { showToast(error.message); }
      }));
    }
  } catch (error) { box.replaceChildren(element("p", "profile-empty", error.message)); }
}
async function sendRequest(targetId) {
  const id = targetId.trim().toUpperCase();
  if (!/^TN-[A-F0-9]{20}$/.test(id)) throw new Error("Enter a valid TerraNet profile ID.");
  const data = await api("/api/friends/request", {
    method: "POST", body: JSON.stringify(authBody({ targetId: id }))
  });
  showToast(data.message || "Friend request sent.");
  $("friend-id-input").value = "";
  await refreshSocial();
}
$("create-profile").addEventListener("click", createProfile);
$("enable-notifications").addEventListener("click", enableNotifications);
$("save-profile").addEventListener("click", saveProfile);
$("profile-search").addEventListener("click", searchProfiles);
$("discover-refresh")?.addEventListener("click", loadDiscoverProfiles);
$("discover-search")?.addEventListener("input", () => renderDiscoverProfiles(discoverProfiles));
window.addEventListener("terranet:pagechange", event => {
  if (event.detail?.page === "discover") loadDiscoverProfiles();
});
$("profile-search-input").addEventListener("keydown", e => { if (e.key === "Enter") searchProfiles(); });
$("send-friend-id").addEventListener("click", async () => {
  try { await sendRequest($("friend-id-input").value); }
  catch (error) { showToast(error.message); }
});
$("friend-id-input").addEventListener("keydown", async e => {
  if (e.key === "Enter") {
    try { await sendRequest(e.currentTarget.value); }
    catch (error) { showToast(error.message); }
  }
});
$("copy-profile-id").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(profile.id); showToast("Profile ID copied."); }
  catch { showToast("Copy your profile ID manually."); }
});

profileSession = savedSession();
loadDiscoverProfiles();
if (profileSession) {
  loadProfile().catch(error => {
    console.warn("[TerraNet] Profile restore failed:", error);
    showToast("Could not restore profile: " + error.message);
    if (error.status === 401) {
      profileSession = null;
      localStorage.removeItem(KEY);
      $("profile-create-card").hidden = false;
      $("profile-dashboard").hidden = true;
    }
  });
}
