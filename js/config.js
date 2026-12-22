// Free public STUN services only. No TURN relay or paid credentials.
// Direct WebRTC may be unavailable on restrictive NATs/firewalls.
export const SIGNALING_URL = "https://terranet-signaling.farukislamyt.workers.dev";
export const ICE_SERVERS = [
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:stun.l.google.com:19302" }
];

// Public VAPID key for Web Push. The matching private key is stored only as a Cloudflare Worker secret.
export const VAPID_PUBLIC_KEY = "l3IAnBb26N_AwbonxT7zkwqjuNrK4iZszsVCzdZ3cmY.asJi77mEWgS1T3g82z_vwOorDoL1hNE390yCTttJ0jc";
