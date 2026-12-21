// Free public STUN services only. No TURN relay or paid credentials.
// Direct WebRTC may be unavailable on restrictive NATs/firewalls.
export const SIGNALING_URL = "https://terranet-signaling.farukislamyt.workers.dev";
export const ICE_SERVERS = [
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:stun.l.google.com:19302" }
];
