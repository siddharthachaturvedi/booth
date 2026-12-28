# Booth

This review branch uses one visible YouTube player. Start a party, show the TV code and let friends request songs, react and vote. Advanced mixing and tab audio capture are disabled in this preview.

**Live:** https://vibemydj.com/

## Who's building Booth

Booth is built by [Abhinav Singh](https://www.linkedin.com/in/abhinavsingh91/) and [Siddhartha Chaturvedi](https://www.linkedin.com/in/sidcai/). It came out of a jam between two friends who love hosting parties and kept running into the same problem: whoever has the aux cord becomes the DJ for the night, and everyone else has to shout requests. Booth lets the host relax and the whole room shape the music.

## Features

- **Host controls** — Press Start to play. Use K to pause or resume. Press Space or Next to advance. Keep the player visible. YouTube controls the stream and its ads.
- **Invite guests.** Open a party to show a QR code. Phones can join without an account. PeerJS introduces the phone and host. If direct connections fail, set a compatible ntfy server in Settings before you invite guests. A shared queue holds 8, 16, 24 or 40 guest requests. The default is 24. You can remove a guest or change the code.
- **Universal links & native YouTube:** Paste links from YouTube Music, YouTube, Spotify, or Apple Music, type for live YouTube suggestions, or connect Google / a free YouTube Data API v3 key to search inside Booth, browse your playlists and Liked Music in **Library**, let guests search by song name on their phones, and save the night's **Played** set list back to YouTube as a playlist.
- **Never go silent:** When the queue runs out, Booth adds one visible `Auto` pick from your played songs or a fallback playlist, and any person's request always jumps ahead of it.
- **Connect TV.** Use HDMI and open the separate display. Crowd shows the queue, reactions and QR code. Cinema adds visuals. Keep the player visible on the laptop. Sound uses its selected output.
- **Spotify.** Tap Share → Copy link on a track. Tap **Paste a Spotify track** on the guest screen. Booth requests a single exact YouTube match. Choose a version when the match is uncertain. You can retry a failed search or paste a YouTube link. Some short links need the full track URL.
- **Take turns.** A new contributor gets a turn before repeat picks. Votes and waiting time break ties. Requests that wait six starts get priority. Guests can move their one vote. The next pick and host pins stay in place. The guest screen shows approximate wait times during playback. Unknown lengths use 3½ minutes.
- **Auto-DJ.** The host sees why a song comes next. Auto-DJ ranks nearby comparable picks using available tempo and key data. It skips unknown tempos. The browser console logs the tempo change without guest details. This does not synchronize beats.

## Run locally

```bash
python3 -m http.server 8000
```

Open http://localhost:8000/ in Chrome. A loopback invite works only on the same computer. Phones need a reachable HTTPS site.

### Optional Google Cast display

The Cast button requires a registered [Custom Web Receiver](https://developers.google.com/cast/docs/web_receiver). Register the HTTPS URL ending in `/booth.html?receiver=1`. Set the `booth-cast-app-id` meta value to the receiver ID on a test branch. Open **Connect TV** in Chrome. Choose a TV. Check the QR code, queue and reactions. Disconnect and reconnect.

Only the party display goes to Cast. The host keeps the player and audio. Use HDMI for TV audio. Test 90 minutes on a physical Sony Google TV before release. Check phone joins on Wi-Fi and cellular. Test supported playback with the player visible.

### Rehearse without external media

Use Node 24 and FFmpeg with libvpx. From a clean checkout run

```sh
npm install --prefix tests --no-save --package-lock=false playwright@1.61.1 jsqr@1.4.0 pngjs@7.0.0
tests/node_modules/.bin/playwright install chromium
node tests/party.cjs
```

Set `BOOTH_CHROME` to use a local Chrome executable. The test opens the site root, decodes the TV QR and uses two mobile browser profiles. It simulates search and runs an original silent video in a player fixture. A loopback server repeats each relay message to test duplicate handling. The test also covers Spotify metadata and search failures, queue capacity, moving a vote, the host link and a simulated Cast handshake. No physical TV participates. Set `BOOTH_DIRECT=1` for a separate test with local signaling and real WebRTC. This requires network interfaces visible to Chrome.

Before wider testing, check the direct connection on a physical phone, including sleep and reconnect. Verify playback with authorized media. See [YouTube’s playback rules](https://developers.google.com/youtube/terms/required-minimum-functionality#autoplay-and-scripted-playbacks) and [developer policies](https://developers.google.com/youtube/terms/developer-policies#additional-prohibitions).

## Search server

The shared search server accepts configured site origins. A preview address may lack access. Guests can still paste a YouTube link.

For people running their own copy, `search/` is a small Cloudflare Worker. It holds one YouTube key, so hosts and guests can search by name with nothing to set up. It fits Cloudflare's free plan.

1. In [Google Cloud](https://console.cloud.google.com), make a project, enable **YouTube Data API v3** and create an API key. Restrict the key to that API. Do not restrict it to websites: the server uses it.
2. In `search/wrangler.toml`, set `BOOTH_ORIGINS` to the address of your Booth page.
3. From `search/`, run `npx wrangler deploy`, then `npx wrangler secret put YT_KEY`.
4. In `booth.html`, set `FINDER` to the address of the Worker.

YouTube gives a project 100 searches a day. The server asks each question once, keeps the answer for four weeks and lists known songs while people type. When the searches are used up, known songs still come up and YouTube links still work. `npm test` runs the server on your computer with a stand-in for YouTube.

## Privacy

- Booth uses YouTube API Services. [YouTube's terms](https://www.youtube.com/t/terms) and [Google's privacy policy](https://policies.google.com/privacy) apply.
- What you type in the search field goes to YouTube for suggestions, and to Booth's search server if there is one. The server also uses your country, to show what is popular there.
- The search server keeps the words and the songs it found for up to 29 days after it last asked YouTube. It does not keep who asked. To share the day's searches fairly, it counts them per network under a code that it deletes after about two days.
- The closing screen links to a fresh host screen. A browser-local counter (`booth.guestStarts`) records party starts from this link. Booth sends no counter data.
- When you paste a link, Booth asks Spotify, Apple, YouTube or noembed.com for the song's name.
- For a song's speed and key, Booth sends its name and artist to [MusicBrainz](https://musicbrainz.org) and [AcousticBrainz](https://acousticbrainz.org). These figures do not come from YouTube.
- Guests' searches go to the host's browser. It answers with songs from the host's public playlists, the queue and this party's played songs, and asks YouTube or the search server for the rest. Private playlists and Liked Music are not shared.
- Names, songs and votes go from the guest's phone to the host's browser, which shows them to the party. PeerJS's public server introduces the two, or the `ntfy` server that the host sets.

## Limits

- Use a laptop for hosting. A browser can require another press on the native player before playback starts.
- Direct connections require a working signaling service and reachable peers. A host can set a private compatible relay before opening a room.
- Some uploaders block embedded playback; Booth skips those automatically.

## License

[MIT](LICENSE). Contributions are accepted under the same license.
