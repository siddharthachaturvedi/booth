# Booth

This review branch uses one visible YouTube player. Start a party, show the TV code and let friends request songs, react and vote. Advanced mixing and tab audio capture are disabled in this preview.

**Live:** https://vibemydj.com/

## Who's building Booth

Booth is built by [Abhinav Singh](https://www.linkedin.com/in/abhinavsingh91/) and [Siddhartha Chaturvedi](https://www.linkedin.com/in/sidcai/). It came out of a jam between two friends who love hosting parties and kept running into the same problem: whoever has the aux cord becomes the DJ for the night, and everyone else has to shout requests. Booth lets the host relax and the whole room shape the music.

## Features

- **Host controls** — Press Start to play. Use K to pause or resume. Press Space or Next to advance. Keep the player visible. YouTube controls the stream and its ads.
- **Guests by QR code:** Open a party to show a QR code (also shown on **Full screen**). Guests add songs from their phones with per-guest turn limits, sent straight from phone to host. PeerJS's free public server introduces the two; for networks that block direct lines, set your own `ntfy` server in Settings. You can remove a guest or change the code at any time. The other phones follow by themselves.
- **Universal links & native YouTube:** Paste links from YouTube Music, YouTube, Spotify, or Apple Music, type for live YouTube suggestions, or connect Google / a free YouTube Data API v3 key to search inside Booth, browse your playlists and Liked Music in **Library**, let guests search by song name on their phones, and save the night's **Played** set list back to YouTube as a playlist.
- **Never go silent:** When the queue runs out, Booth adds one visible `Auto` pick from your played songs or a fallback playlist, and any person's request always jumps ahead of it.
- **Auto-DJ** — Among equally voted tracks, metadata can help choose the next fit. Move a song to the top to keep it next.
- **TV** — Crowd shows the queue and reactions. Cinema provides visuals without microphone or tab audio.
- **The crowd:** guests add songs, vote songs up, send reactions to the TV and share a YouTube playlist. You can turn votes and reactions off. Votes never move the next song. Guests' searches go through your laptop, so they also find songs from your public playlists.

## Run locally

```bash
python3 -m http.server 8000
```

Open http://localhost:8000/ in Chrome. A loopback invite works only on the same computer. Phones need a reachable HTTPS site.

### Rehearse without external media

Use Node 24 and FFmpeg with libvpx. From a clean checkout run

```sh
npm install --prefix tests --no-save --package-lock=false playwright@1.61.1 jsqr@1.4.0 pngjs@7.0.0
tests/node_modules/.bin/playwright install chromium
node tests/party.cjs
```

Set `BOOTH_CHROME` to use a local Chrome executable. The test opens the site root, decodes the TV QR and uses two mobile browser profiles. It simulates search and runs an original silent video in a player fixture. A loopback server repeats each relay message to test duplicate handling. Set `BOOTH_DIRECT=1` for a separate test with local signaling and real WebRTC. This requires network interfaces visible to Chrome.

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
