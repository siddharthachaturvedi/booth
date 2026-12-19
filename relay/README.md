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
2. Choose **Invite → Open the party**. The local server sets the relay for you.
3. Turn on **Play together**. Choose **Try as a guest**. Paste a YouTube song link.
4. Copy the invitation into a separate browser profile on this computer. Add a second song.
5. Heart the other guest’s song. Check the order on both screens. Tap the same heart to undo.
6. Return to the host and press **Start**. Check the banner on the guest screen when the song starts.
7. Close the host tab. Submit another song, reopen the host URL and check for one copy of each song.

Use a fresh browser profile for each guest. Ordinary tabs in the same profile share one guest identity. No account or API key is necessary for direct YouTube links. YouTube playback needs an internet connection and an embeddable video.

### How the queue works

Play together defaults to off. It is available on the Booth WebSocket relay. Each guest can heart each other guest’s visible, waiting song once. Only the host confirms votes. No heart counts change until the host sends the updated queue.

Booth gives the next guest slot to a person with the fewest turns in this room. More hearts win ties. Earlier requests win equal votes. Host picks keep their slots. Manual moves hold a guest pick in place. Shuffle holds the new order. Switch Play together off and on to release those positions. Pause stops new requests and hearts. The current mix stays in the host’s hands.

The local server binds to loopback. A phone on Wi-Fi needs a reachable HTTPS host page, WSS endpoint and allowed host origin. This pilot uses local origins only. The standalone HTML still uses ntfy by default. To try a hosted Worker, enter its WSS URL ending in `/booth` in Settings before opening the party.

## Verify

Run these from `relay/`. All tests use temporary local rooms. The browser suite blocks external music requests.

```sh
npm test
npx playwright install chromium
npm run test:browser
npm run test:together
```

Set `BOOTH_CHROMIUM` to use an existing Chromium executable. The browser test opens 20 isolated mobile contexts. It checks offline delivery, restored positions, duplicate rejection, removal, 19 concurrent hearts and closure. The three-guest test uses simulated YouTube player events to check turn order, host controls, vote recovery and guest banners. Neither test verifies actual audio or mobile Safari. The Worker suite shortens the expiry timer to one second for its alarm test.

## Delivery and limits

- The host keeps a random host credential in browser storage. Each guest profile has a separate session key. Changing profiles can bypass a per-session limit.
- Booth uses the existing encrypted envelopes and signed queue snapshots. The relay sees routing metadata. Host and guest credentials travel in the initial WebSocket frame. Use TLS outside loopback.
- The relay retains pending requests, then removes their bodies when the host confirms processing. It keeps receipt IDs for duplicate detection and the latest encrypted snapshot for reconnects. The host browser owns the playable queue. Each guest session has a room-specific identifier. The host sends song-specific vote tags in the encrypted snapshot so each guest can check their own vote.
- Closing a room removes requests and blocks new joins. An alarm clears the room after 12 hours. The local emulator uses temporary storage that resets on restart.
- The pilot caps each room at 64 sockets, 128 pending requests and 4,000 requests in total. It permits 24 messages per guest key per minute. The host still limits adds and withdrawals to six per minute. Each song accepts up to 64 hearts. Before public use, limit room creation and connection attempts at the edge.
