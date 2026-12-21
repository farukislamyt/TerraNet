import { DurableObject } from "cloudflare:workers";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-allow-headers": "Content-Type",
  "access-control-max-age": "86400"
};
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...JSON_HEADERS, ...corsHeaders }
});
const randomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(32)),
  byte => byte.toString(16).padStart(2, "0")).join("");

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
    if (url.pathname === "/api/health" && request.method === "GET") return json({ ok: true, service: "TerraNet Signaling", version: 1 });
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
      return stub.fetch(new Request("https://room.internal/connect?role=" + role + "&token=" + encodeURIComponent(token), { method: "GET", headers: request.headers }));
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
    if (url.pathname === "/connect" && request.headers.get("Upgrade") === "websocket") {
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
