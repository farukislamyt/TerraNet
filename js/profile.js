import { SIGNALING_URL } from "./config.js";
import { showToast } from "./components/toast.js";

const $ = id => document.getElementById(id);
const API = SIGNALING_URL.replace(/\/$/, "");
const KEY = "terranet-profile-v1";
let profileSession = null;
let profile = null;

function savedSession() {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || "null");
    return value && /^TN-[a-f0-9]{12}$/i.test(value.profileId) && typeof value.token === "string" ? value : null;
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
  if (!response.ok) throw new Error(data.error || "Profile request failed.");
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
    button.addEventListener("click", action);
    row.append(button);
  }
  return row;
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
  const friendBox = $("friend-list");
  friendBox.replaceChildren();
  $("friend-count").textContent = String(friends.friends.length);
  if (!friends.friends.length) friendBox.append(element("p", "profile-empty", "No friends added yet."));
  for (const friend of friends.friends) friendBox.append(profileRow(friend));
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
  if (!/^TN-[A-F0-9]{12}$/.test(id)) throw new Error("Enter a valid TerraNet profile ID.");
  const data = await api("/api/friends/request", {
    method: "POST", body: JSON.stringify(authBody({ targetId: id }))
  });
  showToast(data.message || "Friend request sent.");
  $("friend-id-input").value = "";
  await refreshSocial();
}
async function signOut() {
  profileSession = null; profile = null; localStorage.removeItem(KEY);
  $("profile-dashboard").hidden = true;
  $("profile-create-card").hidden = false;
  $("profile-search-results").replaceChildren();
  $("friend-requests").replaceChildren(element("p", "profile-empty", "No pending requests."));
  $("friend-list").replaceChildren(element("p", "profile-empty", "No friends added yet."));
  showToast("Signed out on this device. Your server profile remains saved.");
}
$("create-profile").addEventListener("click", createProfile);
$("save-profile").addEventListener("click", saveProfile);
$("profile-search").addEventListener("click", searchProfiles);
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
$("profile-signout").addEventListener("click", signOut);

profileSession = savedSession();
if (profileSession) {
  loadProfile().catch(error => {
    console.warn("[TerraNet] Profile restore failed:", error);
    showToast("Could not restore profile: " + error.message);
    profileSession = null; localStorage.removeItem(KEY);
    $("profile-create-card").hidden = false;
    $("profile-dashboard").hidden = true;
  });
}
