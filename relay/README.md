# Booth relay pilot

The Worker routes one encrypted party per SQLite-backed Durable Object. Booth keeps ntfy as the default. The host selects a WebSocket endpoint for the next party. The invite carries the endpoint and the room fragment. Keep the invite private.

## Run locally

Use Node 24. From the repository root run

```sh
cd relay
npm install
npm start
```

1. Open http://127.0.0.1:8090/booth.html on the test computer.
2. In Settings, save `ws://127.0.0.1:8787/booth` as the guest relay.
3. Choose **Invite → Open the party**. Copy the link into a separate browser profile on the same computer.
4. Paste a YouTube link in the guest view. Check the host queue and the guest position.
5. Close the host tab. Submit another song, reopen the host URL and check for one copy of each song.

The local server binds to loopback. A phone on Wi-Fi needs a reachable HTTPS host page, WSS endpoint and allowed host origin. This pilot uses local origins only. Clear the relay setting before opening a new ntfy party.

## Verify

Run these from `relay/`. Both tests use temporary local rooms. The browser suite blocks external music requests.

```sh
npm test
npx playwright install chromium
npm run test:browser
```

Set `BOOTH_CHROMIUM` to use an existing Chromium executable. The browser test opens 20 isolated mobile contexts. It checks offline delivery, restored positions, duplicate rejection, removal and closure. The Worker suite shortens the expiry timer to one second for its alarm test.

## Delivery and limits

- The host keeps a random host credential in browser storage. Each guest profile has a separate session key. Changing profiles can bypass a per-session limit.
- Booth uses the existing encrypted envelopes and signed queue snapshots. The relay sees routing metadata. Host and guest credentials travel in the initial WebSocket frame. Use TLS outside loopback.
- The relay retains pending requests, then removes their bodies when the host confirms processing. It keeps receipt IDs for duplicate detection and the latest encrypted snapshot for reconnects. The host browser owns the playable queue.
- Closing a room removes requests and blocks new joins. An alarm clears the room after 12 hours. The local emulator uses temporary storage that resets on restart.
- The pilot caps each room at 64 sockets, 128 pending requests and 4,000 requests in total. It allows six new requests per guest key per minute. Before public use, limit room creation and connection attempts at the edge.
