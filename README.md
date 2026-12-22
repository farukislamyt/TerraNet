# TerraNet

TerraNet is an anonymous, local-first device connection project. Phase 1 focuses only on creating a network, joining a network, establishing a direct WebRTC connection, restoring a saved session after refresh, and leaving a network.

## Phase 1 architecture

- **Frontend:** Static PWA hosted on GitHub Pages.
- **Signaling:** Cloudflare Worker with a Durable Object per network.
- **Device identity:** Anonymous random session token; no account or registration.
- **Session persistence:** Network ID, role, and session token are stored in the browser's local storage.
- **Peer connection:** WebRTC with STUN-assisted ICE negotiation. Signaling carries only the offer, answer, and ICE candidates.
- **Data path:** Once connected, WebRTC establishes a direct peer transport. The signaling service is not a media or data relay.

A TURN service is not included in this phase. Some restrictive networks may still prevent a direct WebRTC connection.

## Deploy the Cloudflare signaling service

You need a Cloudflare account with Workers and Durable Objects available, and Node.js/npm installed locally.

1. Open a terminal at the repository root.
2. Authenticate Wrangler:

   ```sh
   npx wrangler login
   ```

3. Deploy the Worker:

   ```sh
   cd cloudflare
   npx wrangler deploy
   ```

4. Copy the deployed `workers.dev` URL shown by Wrangler. It should look like:

   `https://terranet-signaling.<your-account-subdomain>.workers.dev`

5. Open `js/config.js` and replace the placeholder in `SIGNALING_URL` with that exact URL.
6. Commit and push the updated `js/config.js`. GitHub Actions will publish the frontend.

Check the Worker deployment by opening:

`https://terranet-signaling.<your-account-subdomain>.workers.dev/api/health`

It should return JSON with `"ok": true`.

## Use TerraNet

1. Open the GitHub Pages site on Device A and select **Create Network**.
2. Share the displayed Network ID privately with Device B.
3. Device B selects **Connect Network**, enters the Network ID, and joins.
4. Both devices should change to **Connected** after WebRTC negotiation succeeds.
5. Refresh either page to restore its saved anonymous session and reconnect.
6. Select **Leave Network** to end the session and remove the local saved session.

A network supports one creator and one joining device in this first phase. The creator leaving closes the network.

## Session and privacy notes

- Session tokens are random, high-entropy bearer credentials stored in browser local storage. Anyone who obtains a session token could impersonate that device; do not share browser storage or tokens.
- The Network ID is intended to be shared with the joining device. It is not a substitute for peer identity verification.
- Signaling is protected by HTTPS/WSS when deployed on workers.dev.
- WebRTC encrypts its peer transport, but Phase 1 does not provide a separate identity-verification or safety-number workflow.
- Browser local storage is scoped to the browser profile and site. Clearing site data or using a different browser/device removes the saved session.
- Refreshing rebuilds the WebRTC connection; the original transport itself does not survive a page reload.
- STUN assists connection discovery. It does not relay traffic. A TURN service may be needed on networks that block direct peer connectivity.

## Current scope

Included: Create Network, Connect Network, anonymous session tokens, WebSocket signaling, WebRTC connection establishment, automatic session restoration/reconnect, and Leave Network.

Not included yet: messaging, audio/video calls, file transfer, multi-peer rooms, TURN relay, account identity, and peer identity verification.


## Anonymous profiles and friends

- Each profile receives an automatically generated ID in the form `TN-XXXXXXXXXXXXXXXXXXXX`.
- Profile names are 2–32 characters.
- **Public** profiles appear in name search.
- **Private** profiles are hidden from public search and can receive requests only from someone who knows the exact profile ID.
- Friend requests must be accepted or declined. Accepted requests add both profiles to each other's friend lists.
- The profile session token is stored in this browser's local storage. Signing out removes it from this device but does not delete the server-side profile.
- No email, phone number, password, or external account is required.

The Cloudflare Worker uses a shared `TerraDirectory` Durable Object for profile and friend data. The initial directory is centralized and subject to Cloudflare's free-plan usage limits; it is not unlimited.


## PWA push notifications

- The service worker displays Web Push notifications while the PWA is backgrounded or the device is locked, where supported by the browser and operating system.
- Users must create/restore a TerraNet profile and explicitly enable notifications on each device.
- Friend requests and accepted friend requests trigger push notifications.
- Push delivery depends on browser push services, network availability, OS notification settings, and battery policies. Delivery is not guaranteed at an exact time.
- A background PWA cannot guarantee that an active WebRTC connection or future audio/video call remains alive while the device sleeps. Native Android/iOS apps are required for stronger background call execution.

### Configure the Worker secret once

Set the Cloudflare Worker secret named VAPID_PRIVATE_KEY to the private key supplied by the project maintainer. Never commit this value to GitHub or put it in frontend JavaScript. The matching public key is already included in js/config.js.
