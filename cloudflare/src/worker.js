import { DurableObject } from "cloudflare:workers";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
  "access-control-allow-headers": "Content-Type",
  "access-control-max-age": "86400"
};
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...JSON_HEADERS, ...corsHeaders, "cache-control": "no-store" }
});
const randomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(32)),
  byte => byte.toString(16).padStart(2, "0")).join("");
const randomId = () => "TN-" + Array.from(crypto.getRandomValues(new Uint8Array(10)),
  byte => byte.toString(16).padStart(2, "0")).join("").toUpperCase();

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
    if (url.pathname === "/api/health" && request.method === "GET") {
      return json({ ok: true, service: "TerraNet Signaling", version: 3, push: "webpush-aes128gcm" });
    }
    if (url.pathname === "/api/push/public-key" && request.method === "GET") {
      return json({ publicKey: "BJdyAJwW9ujfwMG6J8U-85MKo7jayuImbM7FQs3Wd3JmasJi77mEWgS1T3g82z_vwOorDoL1hNE390yCTttJ0jc" });
    }
    if (url.pathname.startsWith("/api/profile") || url.pathname.startsWith("/api/profiles") ||
        url.pathname.startsWith("/api/friends") || url.pathname.startsWith("/api/chats/") || url.pathname.startsWith("/api/push/")) {
      const directory = env.DIRECTORY.get(env.DIRECTORY.idFromName("global"));
      return directory.fetch(new Request("https://directory.internal" + url.pathname + url.search, request));
    }
    if (url.pathname === "/api/rooms" && request.method === "POST") {
      const roomId = env.ROOMS.newUniqueId().toString(), hostToken = randomToken();
      const stub = env.ROOMS.get(env.ROOMS.idFromString(roomId));
      const response = await stub.fetch("https://room.internal/create", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ hostToken })
      });
      if (!response.ok) return json({ error: "Could not create network." }, 500);
      return json({ roomId, sessionToken: hostToken, role: "host" }, 201);
    }
    const match = url.pathname.match(/^\/api\/rooms\/([a-f0-9]{64})(?:\/(join|connect))?$/i);
    if (!match) return json({ error: "Not found." }, 404);
    const [, roomId, action] = match, stub = env.ROOMS.get(env.ROOMS.idFromString(roomId));
    if (action === "join" && request.method === "POST") {
      let body = {};
      try { body = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
      const response = await stub.fetch("https://room.internal/join", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionToken: body.sessionToken || null })
      });
      return json(await response.json(), response.status);
    }
    if (action === "connect" && request.headers.get("Upgrade") === "websocket") {
      const role = url.searchParams.get("role"), token = url.searchParams.get("token");
      if (!["host", "guest"].includes(role) || !token) return json({ error: "Invalid session." }, 400);
      return stub.fetch(request);
    }
    if (request.method === "DELETE") {
      let body = {};
      try { body = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
      const response = await stub.fetch("https://room.internal/leave", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
      });
      return json(await response.json(), response.status);
    }
    return json({ error: "Method not allowed." }, 405);
  }
};

export class TerraRoom extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.ctx = ctx; }
  async readRoom() {
    const [hostToken, guestToken, closed] = await Promise.all([
      this.ctx.storage.get("hostToken"), this.ctx.storage.get("guestToken"), this.ctx.storage.get("closed")
    ]);
    return { hostToken, guestToken, closed };
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/create" && request.method === "POST") {
      const { hostToken } = await request.json();
      if (await this.ctx.storage.get("hostToken")) return json({ error: "Network already exists." }, 409);
      await this.ctx.storage.put({ hostToken, guestToken: null, createdAt: Date.now(), closed: false });
      return json({ ok: true });
    }
    if (url.pathname === "/join" && request.method === "POST") {
      const room = await this.readRoom();
      if (!room.hostToken || room.closed) return json({ error: "Network not found or closed." }, 404);
      const body = await request.json();
      let guestToken = room.guestToken;
      if (body.sessionToken) {
        if (!guestToken || body.sessionToken !== guestToken) return json({ error: "This saved session is no longer valid." }, 403);
      } else {
        if (guestToken) return json({ error: "This network already has a guest. Ask the host to reopen it." }, 409);
        guestToken = randomToken();
        await this.ctx.storage.put("guestToken", guestToken);
      }
      return json({ ok: true, sessionToken: guestToken, role: "guest" });
    }
    if (url.pathname === "/leave" && request.method === "POST") {
      const { role, sessionToken } = await request.json(), room = await this.readRoom();
      if (!room.hostToken || !["host", "guest"].includes(role) || !sessionToken || room[role + "Token"] !== sessionToken) {
        return json({ error: "Invalid session." }, 403);
      }
      if (role === "host") {
        for (const socket of this.ctx.getWebSockets()) {
          try { socket.send(JSON.stringify({ type: "room-closed" })); socket.close(1000, "Host left network"); } catch {}
        }
        await this.ctx.storage.deleteAll();
      } else {
        await this.ctx.storage.put("guestToken", null);
        this.broadcast({ type: "peer-offline" }, "guest");
      }
      return json({ ok: true });
    }
    if (url.pathname.endsWith("/connect") && request.headers.get("Upgrade") === "websocket") {
      const role = url.searchParams.get("role"), token = url.searchParams.get("token"), room = await this.readRoom();
      if (!room.hostToken || room.closed || !["host", "guest"].includes(role) || room[role + "Token"] !== token) {
        return json({ error: "Network session is invalid or closed." }, 403);
      }
      for (const old of this.ctx.getWebSockets(role)) {
        try { old.close(4001, "Session resumed on another connection"); } catch {}
      }
      const pair = new WebSocketPair(), [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, [role]);
      server.serializeAttachment({ role });
      server.send(JSON.stringify({ type: "session-ready", role }));
      const other = role === "host" ? "guest" : "host";
      if (this.ctx.getWebSockets(other).length) this.broadcast({ type: "peer-ready" });
      else server.send(JSON.stringify({ type: "waiting" }));
      return new Response(null, { status: 101, webSocket: client });
    }
    return json({ error: "Not found." }, 404);
  }
  broadcast(payload, exceptRole = null) {
    const packet = JSON.stringify(payload);
    for (const socket of this.ctx.getWebSockets()) {
      if (exceptRole && socket.deserializeAttachment()?.role === exceptRole) continue;
      try { socket.send(packet); } catch {}
    }
  }
  webSocketMessage(socket, message) {
    const role = socket.deserializeAttachment()?.role;
    if (!role) return;
    let data;
    try {
      const raw = typeof message === "string" ? message : new TextDecoder().decode(message);
      if (raw.length > 256000) return;
      data = JSON.parse(raw);
    } catch { return; }
    if (data.type === "ping") { try { socket.send(JSON.stringify({ type: "pong" })); } catch {} return; }
    if (!["offer", "answer", "candidate"].includes(data.type)) return;
    const other = role === "host" ? "guest" : "host", packet = JSON.stringify({ type: data.type, payload: data.payload });
    for (const peer of this.ctx.getWebSockets(other)) { try { peer.send(packet); } catch {} }
  }
  webSocketClose(socket, code, reason) {
    const role = socket.deserializeAttachment()?.role;
    if (role && code !== 4001) this.broadcast({ type: "peer-offline" }, role);
    try {
      if (code >= 1000 && code < 5000 && ![1004,1005,1006,1015].includes(code)) socket.close(code, reason);
      else socket.close();
    } catch {}
  }
  webSocketError(socket) { try { socket.close(1011, "WebSocket error"); } catch {} }
}


export class TerraChat extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.ctx = ctx; }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === "/migration-status" && request.method === "GET") {
      return json({ migrated: Boolean(await this.ctx.storage.get("legacy-migrated")) });
    }
    if (path === "/import" && request.method === "POST") {
      if (await this.ctx.storage.get("legacy-migrated")) return json({ ok: true, skipped: true });
      const body = await request.json();
      let imported = 0;
      for (const message of (Array.isArray(body.messages) ? body.messages : [])) {
        if (!message?.id || !Number.isFinite(message.createdAt)) continue;
        const key = "message:" + String(message.createdAt).padStart(13, "0") + ":" + message.id;
        await this.ctx.storage.put(key, message);
        imported++;
      }
      if (body.readMarkers && typeof body.readMarkers === "object") {
        for (const [profileId, readAt] of Object.entries(body.readMarkers)) {
          if (typeof profileId === "string" && Number.isFinite(readAt)) {
            await this.ctx.storage.put("read:" + profileId, readAt);
          }
        }
      }
      if (body.complete === true) await this.ctx.storage.put("legacy-migrated", true);
      return json({ ok: true, imported, complete: body.complete === true });
    }
    if (path === "/search" && request.method === "GET") {
      const query = (url.searchParams.get("q") || "").trim().toLowerCase();
      if (query.length < 2 || query.length > 100) return json({ results: [] });
      const profileId = url.searchParams.get("profileId") || "";
      const stored = await this.ctx.storage.list({ prefix: "message:", reverse: true, limit: 1000 });
      const results = [];
      for (const message of stored.values()) {
        if (message.fromId !== profileId && message.toId !== profileId) continue;
        if ((message.text || "").toLowerCase().includes(query) || (message.replyTo?.text || "").toLowerCase().includes(query)) {
          results.push({ id: message.id, text: message.deletedAt ? "This message was deleted" : (message.text || "").slice(0, 180), createdAt: message.createdAt, fromId: message.fromId });
          if (results.length >= 20) break;
        }
      }
      return json({ results });
    }
    if (path === "/summary" && request.method === "POST") {
      const body = await request.json();
      const stored = await this.ctx.storage.list({ prefix: "message:", reverse: true, limit: 1 });
      const last = stored.size ? Array.from(stored.values())[0] : null;
      const readAt = (await this.ctx.storage.get("read:" + body.profileId)) || 0;
      const recent = await this.ctx.storage.list({ prefix: "message:", reverse: true, limit: 100 });
      let unread = 0;
      for (const message of recent.values()) {
        if (message.fromId !== body.profileId && message.createdAt > readAt) unread++;
      }
      return json({ lastMessage: last ? {
        text: last.deletedAt ? "This message was deleted" : last.text,
        fromId: last.fromId, createdAt: last.createdAt
      } : null, unread });
    }
    if (path === "/messages" && request.method === "POST") {
      const body = await request.json(), now = Date.now();
      const stored = await this.ctx.storage.list({ prefix: "message:", reverse: true, limit: 100 });
      const entries = Array.from(stored.entries()).reverse();
      const messages = [];
      for (const [key, message] of entries) {
        if (message.toId === body.profileId && !message.deliveredAt) {
          message.deliveredAt = now;
          await this.ctx.storage.put(key, message);
        }
        messages.push(message);
      }
      const friendReadAt = (await this.ctx.storage.get("read:" + body.friendId)) || 0;
      for (const message of messages) {
        if (message.fromId === body.profileId) {
          message.status = friendReadAt >= message.createdAt ? "read" : message.deliveredAt ? "delivered" : "sent";
        }
      }
      return json({ messages });
    }
    if (path === "/read" && request.method === "POST") {
      const body = await request.json();
      const readAt = Date.now();
      await this.ctx.storage.put("read:" + body.profileId, readAt);
      return json({ ok: true, readAt });
    }
    if (path === "/send" && request.method === "POST") {
      const body = await request.json(), message = body.message;
      if (body.replyToId) {
        const existing = await this.ctx.storage.list({ prefix: "message:", reverse: true, limit: 1000 });
        const reply = Array.from(existing.values()).find(item => item.id === body.replyToId && !item.deletedAt);
        if (!reply) return json({ error: "The message you are replying to is no longer available." }, 404);
        message.replyTo = { id: reply.id, fromId: reply.fromId, fromName: reply.fromName, text: (reply.text || "").slice(0, 180) };
      }
      const key = "message:" + String(message.createdAt).padStart(13, "0") + ":" + message.id;
      await this.ctx.storage.put(key, message);
      return json({ ok: true, message }, 201);
    }
    if (path === "/action" && request.method === "POST") {
      const body = await request.json();
      const stored = await this.ctx.storage.list({ prefix: "message:", reverse: true, limit: 1000 });
      let targetKey = null, target = null;
      for (const [key, value] of stored) if (value.id === body.messageId) { targetKey = key; target = value; break; }
      if (!target) return json({ error: "Message not found." }, 404);
      if (body.action === "edit") {
        if (target.fromId !== body.actorId) return json({ error: "You can only edit your own messages." }, 403);
        const text = typeof body.text === "string" ? body.text.trim() : "";
        if (!text || text.length > 4000) return json({ error: "Message must contain 1–4,000 characters." }, 400);
        target.text = text; target.editedAt = Date.now();
      } else if (body.action === "delete") {
        if (target.fromId !== body.actorId) return json({ error: "You can only delete your own messages." }, 403);
        target.deletedAt = Date.now(); target.text = ""; target.replyTo = null; target.reactions = {};
      } else if (body.action === "react") {
        const emoji = typeof body.emoji === "string" ? body.emoji : "";
        if (!["👍", "❤️", "😂", "😮", "😢", "🙏"].includes(emoji)) return json({ error: "Reaction is not supported." }, 400);
        target.reactions ||= {};
        const users = Array.isArray(target.reactions[emoji]) ? target.reactions[emoji] : [];
        target.reactions[emoji] = users.includes(body.actorId) ? users.filter(id => id !== body.actorId) : [...users, body.actorId];
        if (!target.reactions[emoji].length) delete target.reactions[emoji];
      } else return json({ error: "Unsupported message action." }, 400);
      await this.ctx.storage.put(targetKey, target);
      return json({ ok: true, message: target });
    }
    return json({ error: "Not found." }, 404);
  }
}

export class TerraDirectory extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.ctx = ctx; this.env = env; }
  async hash(token) {
    const bytes = new TextEncoder().encode(token);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  }
  async readJson(request) {
    try { return await request.json(); } catch { return null; }
  }

  base64urlDecode(value) {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
    return Uint8Array.from(atob(padded), char => char.charCodeAt(0));
  }
  base64urlEncode(value) {
    return btoa(String.fromCharCode(...new Uint8Array(value)))
      .replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  }
  async hkdfExtract(salt, inputKey) {
    const key = await crypto.subtle.importKey("raw", salt, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return new Uint8Array(await crypto.subtle.sign("HMAC", key, inputKey));
  }
  async hkdfExpand(prk, info, length) {
    const key = await crypto.subtle.importKey("raw", prk, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const blocks = [];
    let previous = new Uint8Array(0), counter = 1, size = 0;
    while (size < length) {
      const input = new Uint8Array(previous.length + info.length + 1);
      input.set(previous); input.set(info, previous.length); input[input.length - 1] = counter++;
      previous = new Uint8Array(await crypto.subtle.sign("HMAC", key, input));
      blocks.push(previous); size += previous.length;
    }
    const output = new Uint8Array(length);
    let offset = 0;
    for (const block of blocks) {
      const take = Math.min(block.length, length - offset);
      output.set(block.subarray(0, take), offset); offset += take;
      if (offset === length) break;
    }
    return output;
  }
  async encryptPushPayload(subscription, payload) {
    const uaPublic = this.base64urlDecode(subscription.keys.p256dh);
    const authSecret = this.base64urlDecode(subscription.keys.auth);
    if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error("Invalid Web Push subscription keys.");

    const subscriberKey = await crypto.subtle.importKey(
      "raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []
    );
    const serverKeys = await crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]
    );
    const sharedSecret = new Uint8Array(await crypto.subtle.deriveBits(
      { name: "ECDH", public: subscriberKey }, serverKeys.privateKey, 256
    ));
    const serverPublic = new Uint8Array(await crypto.subtle.exportKey("raw", serverKeys.publicKey));

    const enc = new TextEncoder();
    const keyInfoPrefix = enc.encode("WebPush: info\0");
    const keyInfo = new Uint8Array(keyInfoPrefix.length + uaPublic.length + serverPublic.length);
    keyInfo.set(keyInfoPrefix); keyInfo.set(uaPublic, keyInfoPrefix.length);
    keyInfo.set(serverPublic, keyInfoPrefix.length + uaPublic.length);
    const inputKeyMaterial = await this.hkdfExpand(
      await this.hkdfExtract(authSecret, sharedSecret), keyInfo, 32
    );

    const salt = crypto.getRandomValues(new Uint8Array(16));
    const prk = await this.hkdfExtract(salt, inputKeyMaterial);
    const cek = await this.hkdfExpand(prk, enc.encode("Content-Encoding: aes128gcm\0"), 16);
    const nonce = await this.hkdfExpand(prk, enc.encode("Content-Encoding: nonce\0"), 12);
    const plaintext = enc.encode(JSON.stringify(payload));
    const padded = new Uint8Array(plaintext.length + 1);
    padded.set(plaintext); padded[padded.length - 1] = 2;

    const aesKey = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
    const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce, tagLength: 128 }, aesKey, padded
    ));

    const header = new Uint8Array(16 + 4 + 1 + serverPublic.length);
    header.set(salt, 0);
    new DataView(header.buffer).setUint32(16, 4096, false);
    header[20] = serverPublic.length;
    header.set(serverPublic, 21);
    const body = new Uint8Array(header.length + ciphertext.length);
    body.set(header); body.set(ciphertext, header.length);
    return body;
  }
  async vapidToken(endpoint) {
    const privateD = this.env.VAPID_PRIVATE_KEY;
    if (!privateD) throw new Error("Push notifications are not configured on the Worker.");
    const audience = new URL(endpoint).origin;
    const now = Math.floor(Date.now() / 1000);
    const b64 = value => this.base64urlEncode(value);
    const enc = value => btoa(JSON.stringify(value)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
    const header = enc({ typ: "JWT", alg: "ES256" });
    const payload = enc({ aud: audience, exp: now + 12 * 60 * 60, sub: "mailto:farukislamyt@gmail.com" });
    const unsigned = header + "." + payload;
    const key = await crypto.subtle.importKey("jwk", {
      kty: "EC", crv: "P-256",
      x: "l3IAnBb26N_AwbonxT7zkwqjuNrK4iZszsVCzdZ3cmY",
      y: "asJi77mEWgS1T3g82z_vwOorDoL1hNE390yCTttJ0jc",
      d: privateD, ext: true, key_ops: ["sign"]
    }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned)
    );
    return unsigned + "." + b64(signature);
  }
  async notifyProfile(profile, eventType, details = {}) {
    const subscriptions = Array.isArray(profile.pushSubscriptions) ? profile.pushSubscriptions : [];
    if (!subscriptions.length || !this.env.VAPID_PRIVATE_KEY) return;
    const messages = {
      "friend-request": {
        title: "New friend request",
        body: (details.name || "Someone") + " sent you a TerraNet friend request.",
        tag: "terranet-friend-request"
      },
      "friend-accepted": {
        title: "Friend request accepted",
        body: (details.name || "A TerraNet user") + " accepted your friend request.",
        tag: "terranet-friend-accepted"
      },
      "chat-message": {
        title: "New message from " + (details.name || "a friend"),
        body: details.preview || "You received a new TerraNet message.",
        tag: "terranet-chat-" + (details.fromId || "message")
      }
    };
    const message = messages[eventType];
    if (!message) return;
    const expired = [];
    await Promise.all(subscriptions.map(async subscription => {
      try {
        const token = await this.vapidToken(subscription.endpoint);
        const body = await this.encryptPushPayload(subscription, {
          ...message, url: eventType === "chat-message" ? "./#chats/" + (details.fromId || "") : "./#friends", timestamp: Date.now()
        });
        const response = await fetch(subscription.endpoint, {
          method: "POST",
          headers: {
            "TTL": "86400",
            "Urgency": "high",
            "Content-Type": "application/octet-stream",
            "Content-Encoding": "aes128gcm",
            "Authorization": "vapid t=" + token + ", k=BJdyAJwW9ujfwMG6J8U-85MKo7jayuImbM7FQs3Wd3JmasJi77mEWgS1T3g82z_vwOorDoL1hNE390yCTttJ0jc"
          },
          body
        });
        if (response.status === 404 || response.status === 410) expired.push(subscription.endpoint);
        else if (!response.ok) console.warn("TerraNet push service returned HTTP", response.status);
      } catch (error) {
        console.warn("TerraNet push delivery failed:", error);
      }
    }));
    if (expired.length) {
      profile.pushSubscriptions = subscriptions.filter(item => !expired.includes(item.endpoint));
      await this.ctx.storage.put("profile:" + profile.id, profile);
    }
  }

  async chatStore(conversationId) {
    const id = this.env.CHATS.idFromName(conversationId);
    return this.env.CHATS.get(id);
  }
  async ensureChatMigration(conversationId, stub) {
    const status = await stub.fetch("https://chat.internal/migration-status");
    const data = await status.json();
    if (data.migrated) return;
    const prefix = "message:" + conversationId + ":";
    let startAfter;
    while (true) {
      const options = { prefix, limit: 100 };
      if (startAfter) options.startAfter = startAfter;
      const batch = await this.ctx.storage.list(options);
      const messages = Array.from(batch.values());
      if (messages.length) {
        const response = await stub.fetch("https://chat.internal/import", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ messages })
        });
        if (!response.ok) throw new Error("Could not migrate existing chat history.");
        startAfter = Array.from(batch.keys()).at(-1);
      }
      if (messages.length < 100) break;
    }
    const readMarkers = {};
    for (const profileId of conversationId.split("_")) {
      const readAt = await this.ctx.storage.get("chatread:" + conversationId + ":" + profileId);
      if (Number.isFinite(readAt)) readMarkers[profileId] = readAt;
    }
    const completed = await stub.fetch("https://chat.internal/import", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ readMarkers, complete: true })
    });
    if (!completed.ok) throw new Error("Could not finalize chat-history migration.");
  }
  async authenticate(body) {
    if (!body || typeof body.profileId !== "string" || typeof body.token !== "string") return null;
    const record = await this.ctx.storage.get("profile:" + body.profileId.toUpperCase());
    if (!record || record.tokenHash !== await this.hash(body.token)) return null;
    record.lastActiveAt = Date.now();
    await this.ctx.storage.put("profile:" + record.id, record);
    return record;
  }
  async fetch(request) {
    const url = new URL(request.url), path = url.pathname;
    if (path === "/api/push/subscribe" && request.method === "POST") {
      const body = await this.readJson(request), record = await this.authenticate(body);
      if (!record) return json({ error: "Profile session is invalid." }, 401);
      const subscription = body.subscription;
      if (!subscription || typeof subscription.endpoint !== "string" || !subscription.endpoint.startsWith("https://") ||
          typeof subscription.keys?.p256dh !== "string" || typeof subscription.keys?.auth !== "string") {
        return json({ error: "Invalid push subscription." }, 400);
      }
      const list = Array.isArray(record.pushSubscriptions) ? record.pushSubscriptions : [];
      record.pushSubscriptions = list.filter(item => item.endpoint !== subscription.endpoint);
      record.pushSubscriptions.push({ endpoint: subscription.endpoint, keys: subscription.keys });
      await this.ctx.storage.put("profile:" + record.id, record);
      return json({ ok: true });
    }
    if (path === "/api/push/subscribe" && request.method === "DELETE") {
      const body = await this.readJson(request), record = await this.authenticate(body);
      if (!record) return json({ error: "Profile session is invalid." }, 401);
      const endpoint = body.endpoint;
      record.pushSubscriptions = (record.pushSubscriptions || []).filter(item => item.endpoint !== endpoint);
      await this.ctx.storage.put("profile:" + record.id, record);
      return json({ ok: true });
    }
    if (path === "/api/profile" && request.method === "POST") {
      const body = await this.readJson(request);
      const name = typeof body?.name === "string" ? body.name.trim() : "";
      const visibility = body?.visibility;
      if (name.length < 2 || name.length > 32 || !["public", "private"].includes(visibility)) {
        return json({ error: "Enter a name of 2–32 characters and choose a visibility." }, 400);
      }
      let id;
      do { id = randomId(); } while (await this.ctx.storage.get("profile:" + id));
      const token = randomToken();
      const profile = { id, name, visibility, createdAt: Date.now(), updatedAt: Date.now(), friends: [], tokenHash: await this.hash(token) };
      await this.ctx.storage.put("profile:" + id, profile);
      return json({ profile: { id, name, visibility, createdAt: profile.createdAt }, token }, 201);
    }
    if (path === "/api/profile/me" && request.method === "POST") {
      const record = await this.authenticate(await this.readJson(request));
      if (!record) return json({ error: "Profile session is invalid. Create a new profile or restore your saved ID." }, 401);
      return json({ profile: { id: record.id, name: record.name, visibility: record.visibility, createdAt: record.createdAt } });
    }
    if (path === "/api/profile" && request.method === "PUT") {
      const body = await this.readJson(request), record = await this.authenticate(body);
      if (!record) return json({ error: "Profile session is invalid." }, 401);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (name.length < 2 || name.length > 32 || !["public", "private"].includes(body.visibility)) {
        return json({ error: "Enter a name of 2–32 characters and choose a visibility." }, 400);
      }
      record.name = name; record.visibility = body.visibility; record.updatedAt = Date.now();
      await this.ctx.storage.put("profile:" + record.id, record);
      return json({ profile: { id: record.id, name, visibility: record.visibility, createdAt: record.createdAt } });
    }
    if (path === "/api/profiles" && request.method === "GET") {
      const rawQuery = url.searchParams.get("q");
      const query = typeof rawQuery === "string" ? rawQuery.trim().toLowerCase() : "";
      if (query.length === 1 || query.length > 32) {
        return json({ error: "Search must contain 2–32 characters, or be empty to browse all public profiles." }, 400);
      }
      const profiles = [];
      let cursor;
      while (true) {
        const options = { prefix: "profile:", limit: 1000 };
        if (cursor) options.startAfter = cursor;
        const records = await this.ctx.storage.list(options);
        for (const [key, record] of records) {
          if (record.visibility === "public" && (!query || record.name.toLowerCase().includes(query))) {
            profiles.push({ id: record.id, name: record.name, visibility: "public" });
          }
          cursor = key;
        }
        if (records.size < 1000) break;
      }
      profiles.sort((a, b) => a.name.localeCompare(b.name));
      return json({ profiles, total: profiles.length });
    }
    if (path === "/api/friends/request" && request.method === "POST") {
      const body = await this.readJson(request), sender = await this.authenticate(body);
      if (!sender) return json({ error: "Profile session is invalid." }, 401);
      const targetId = typeof body.targetId === "string" ? body.targetId.toUpperCase() : "";
      if (!/^TN-[A-F0-9]{20}$/.test(targetId)) return json({ error: "Enter a valid TerraNet profile ID." }, 400);
      if (targetId === sender.id) return json({ error: "You cannot add your own profile." }, 400);
      const target = await this.ctx.storage.get("profile:" + targetId);
      if (!target) return json({ error: "Profile ID not found." }, 404);
      if (sender.friends.some(friend => friend.id === targetId)) return json({ error: "You are already friends." }, 409);
      const requests = await this.ctx.storage.list({ prefix: "request:" });
      for (const item of requests.values()) {
        if (item.status === "pending" && item.fromId === sender.id && item.toId === targetId) {
          return json({ error: "Friend request already sent." }, 409);
        }
        if (item.status === "pending" && item.fromId === targetId && item.toId === sender.id) {
          return json({ error: "This person has already sent you a request. Check your inbox." }, 409);
        }
      }
      const requestId = randomToken().slice(0, 24);
      await this.ctx.storage.put("request:" + requestId, {
        requestId, fromId: sender.id, fromName: sender.name, toId: targetId,
        status: "pending", createdAt: Date.now()
      });
      await this.notifyProfile(target, "friend-request", { name: sender.name });
      return json({ ok: true, message: "Friend request sent to " + target.name + "." }, 201);
    }
    if (path === "/api/friends/inbox" && request.method === "POST") {
      const record = await this.authenticate(await this.readJson(request));
      if (!record) return json({ error: "Profile session is invalid." }, 401);
      const requests = await this.ctx.storage.list({ prefix: "request:" });
      const inbox = Array.from(requests.values())
        .filter(item => item.toId === record.id && item.status === "pending")
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(item => ({ requestId: item.requestId, fromId: item.fromId, fromName: item.fromName, createdAt: item.createdAt }));
      return json({ requests: inbox });
    }
    if (path === "/api/friends/respond" && request.method === "POST") {
      const body = await this.readJson(request), record = await this.authenticate(body);
      if (!record) return json({ error: "Profile session is invalid." }, 401);
      if (!["accept", "reject"].includes(body.action)) return json({ error: "Invalid response." }, 400);
      const requestRecord = await this.ctx.storage.get("request:" + body.requestId);
      if (!requestRecord || requestRecord.toId !== record.id || requestRecord.status !== "pending") {
        return json({ error: "Friend request is no longer available." }, 404);
      }
      requestRecord.status = body.action === "accept" ? "accepted" : "rejected";
      requestRecord.respondedAt = Date.now();
      await this.ctx.storage.put("request:" + body.requestId, requestRecord);
      if (body.action === "accept") {
        const sender = await this.ctx.storage.get("profile:" + requestRecord.fromId);
        if (sender && !record.friends.some(friend => friend.id === sender.id)) {
          record.friends.push({ id: sender.id, addedAt: Date.now() });
          sender.friends.push({ id: record.id, addedAt: Date.now() });
          await this.ctx.storage.put("profile:" + sender.id, sender);
        }
        await this.ctx.storage.put("profile:" + record.id, record);
        if (sender) await this.notifyProfile(sender, "friend-accepted", { name: record.name });
      }
      return json({ ok: true });
    }

    if (path === "/api/chats/search" && request.method === "POST") {
      const body = await this.readJson(request), record = await this.authenticate(body);
      if (!record) return json({ error: "Profile session is invalid." }, 401);
      const query = typeof body.query === "string" ? body.query.trim().slice(0, 100) : "";
      if (query.length < 2) return json({ results: [] });
      const results = [];
      for (const item of (record.friends || [])) {
        const friend = await this.ctx.storage.get("profile:" + item.id);
        if (!friend || !(friend.friends || []).some(entry => entry.id === record.id)) continue;
        const conversationId = [record.id, friend.id].sort().join("_");
        const stub = await this.chatStore(conversationId);
        await this.ensureChatMigration(conversationId, stub);
        const response = await stub.fetch("https://chat.internal/search?q=" + encodeURIComponent(query) + "&profileId=" + encodeURIComponent(record.id));
        const data = await response.json();
        for (const message of (data.results || [])) results.push({ friend: { id: friend.id, name: friend.name }, message });
      }
      results.sort((a, b) => b.message.createdAt - a.message.createdAt);
      return json({ results: results.slice(0, 50) });
    }
    if (path === "/api/chats/list" && request.method === "POST") {
      const record = await this.authenticate(await this.readJson(request));
      if (!record) return json({ error: "Profile session is invalid." }, 401);
      const chats = await Promise.all((record.friends || []).map(async item => {
        const friend = await this.ctx.storage.get("profile:" + item.id);
        if (!friend) return null;
        const conversationId = [record.id, friend.id].sort().join("_");
        const stub = await this.chatStore(conversationId);
        await this.ensureChatMigration(conversationId, stub);
        const response = await stub.fetch("https://chat.internal/summary", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ profileId: record.id })
        });
        const summary = await response.json();
        return { friend: { id: friend.id, name: friend.name, lastActiveAt: friend.lastActiveAt || null }, ...summary };
      }));
      const visible = chats.filter(Boolean);
      visible.sort((a, b) => (b.lastMessage?.createdAt || 0) - (a.lastMessage?.createdAt || 0));
      return json({ chats: visible });
    }
    if (path === "/api/chats/messages" && request.method === "POST") {
      const body = await this.readJson(request), record = await this.authenticate(body);
      if (!record) return json({ error: "Profile session is invalid." }, 401);
      const friendId = typeof body.friendId === "string" ? body.friendId.toUpperCase() : "";
      if (!(record.friends || []).some(friend => friend.id === friendId)) return json({ error: "You can only chat with accepted friends." }, 403);
      const friend = await this.ctx.storage.get("profile:" + friendId);
      if (!friend || !(friend.friends || []).some(item => item.id === record.id)) return json({ error: "Friend connection was not found." }, 403);
      const conversationId = [record.id, friendId].sort().join("_");
      const stub = await this.chatStore(conversationId);
      await this.ensureChatMigration(conversationId, stub);
      const response = await stub.fetch("https://chat.internal/messages", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ profileId: record.id, friendId })
      });
      return json({ ...(await response.json()), friend: { id: friend.id, name: friend.name, lastActiveAt: friend.lastActiveAt || null } }, response.status);
    }
    if (path === "/api/chats/read" && request.method === "POST") {
      const body = await this.readJson(request), reader = await this.authenticate(body);
      if (!reader) return json({ error: "Profile session is invalid." }, 401);
      const friendId = typeof body.friendId === "string" ? body.friendId.toUpperCase() : "";
      if (!(reader.friends || []).some(item => item.id === friendId)) return json({ error: "You can only read chats with accepted friends." }, 403);
      const friend = await this.ctx.storage.get("profile:" + friendId);
      if (!friend || !(friend.friends || []).some(item => item.id === reader.id)) return json({ error: "Friend connection was not found." }, 403);
      const conversationId = [reader.id, friendId].sort().join("_");
      const stub = await this.chatStore(conversationId);
      await this.ensureChatMigration(conversationId, stub);
      const response = await stub.fetch("https://chat.internal/read", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ profileId: reader.id })
      });
      return json(await response.json(), response.status);
    }
    if (path === "/api/chats/message-action" && request.method === "POST") {
      const body = await this.readJson(request), actor = await this.authenticate(body);
      if (!actor) return json({ error: "Profile session is invalid." }, 401);
      const friendId = typeof body.friendId === "string" ? body.friendId.toUpperCase() : "";
      if (!(actor.friends || []).some(item => item.id === friendId)) return json({ error: "You can only manage messages with accepted friends." }, 403);
      const friend = await this.ctx.storage.get("profile:" + friendId);
      if (!friend || !(friend.friends || []).some(item => item.id === actor.id)) return json({ error: "Friend connection was not found." }, 403);
      const conversationId = [actor.id, friendId].sort().join("_");
      const stub = await this.chatStore(conversationId);
      await this.ensureChatMigration(conversationId, stub);
      const response = await stub.fetch("https://chat.internal/action", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, actorId: actor.id })
      });
      return json(await response.json(), response.status);
    }
    if (path === "/api/chats/send" && request.method === "POST") {
      const body = await this.readJson(request), sender = await this.authenticate(body);
      if (!sender) return json({ error: "Profile session is invalid." }, 401);
      const friendId = typeof body.friendId === "string" ? body.friendId.toUpperCase() : "";
      const text = typeof body.text === "string" ? body.text.trim() : "";
      if (!text || text.length > 4000) return json({ error: "Message must contain 1–4,000 characters." }, 400);
      if (!(sender.friends || []).some(item => item.id === friendId)) return json({ error: "You can only message accepted friends." }, 403);
      const recipient = await this.ctx.storage.get("profile:" + friendId);
      if (!recipient || !(recipient.friends || []).some(item => item.id === sender.id)) return json({ error: "Friend connection was not found." }, 403);
      const conversationId = [sender.id, friendId].sort().join("_");
      const createdAt = Date.now();
      const message = {
        id: randomToken().slice(0, 24), conversationId, fromId: sender.id, fromName: sender.name,
        toId: recipient.id, text, replyTo: null, reactions: {}, createdAt
      };
      const stub = await this.chatStore(conversationId);
      await this.ensureChatMigration(conversationId, stub);
      const response = await stub.fetch("https://chat.internal/send", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ message, replyToId: body.replyToId || null })
      });
      const result = await response.json();
      if (!response.ok) return json(result, response.status);
      await this.notifyProfile(recipient, "chat-message", {
        name: sender.name, fromId: sender.id,
        preview: text.length > 100 ? text.slice(0, 97) + "…" : text
      });
      return json(result, 201);
    }
    if (path === "/api/friends/list" && request.method === "POST") {
      const record = await this.authenticate(await this.readJson(request));
      if (!record) return json({ error: "Profile session is invalid." }, 401);
      const friends = [];
      for (const item of record.friends) {
        const friend = await this.ctx.storage.get("profile:" + item.id);
        if (friend) friends.push({ id: friend.id, name: friend.name, visibility: friend.visibility, addedAt: item.addedAt });
      }
      return json({ friends });
    }
    return json({ error: "Not found." }, 404);
  }
}
