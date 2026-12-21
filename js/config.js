// Set this to the workers.dev URL shown after deploying cloudflare/wrangler.toml.
// Example: https://terranet-signaling.YOUR-SUBDOMAIN.workers.dev
export const SIGNALING_URL = "https://terranet-signaling.YOUR-SUBDOMAIN.workers.dev";
export const ICE_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" }
];
