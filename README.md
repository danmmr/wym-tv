Caveat: this is entirely vibe coded and it was made for me, as existing options did not meet my needs fully. I had no intention of sharing it (which explains some of the quirks) but a friend suggested that I put it out there as open source so that others can build upon it.

So, I have been working on this for a few months (off and on) and initially it was just going to be a way to display on my fire TV what was currently playing on my WIIM device along with some minimal functionality. It escalated quickly from there. As noted above, this was designed solely for me and so, I have it only working with a local Plex Server* (hence another reason to open source) and some items are hard coded (there is a config file). My hope is that someone out there will find this useful as is and that others will vastly improve it. I should also note that this probably works on android TV but have not tested it.

*plex auth is available but not needed if your plex server has been configured to allow LAN access without auth (needed if you want to be able to use your plex server if your internet is down)

Here are key features:

- Begin AI Text:

TL;DR: WyM TV turns a Fire TV Stick into a remote and browser for a WiiM audio device backed by a local Plex music library. The stick doesn't play the audio. It hands the WiiM a queue and the WiiM streams from Plex (closing the app does not interrupt music playing)

Features

- Everything is local

- Browse Artists, Albums, Recently Added, Playlists and Collections on the TV

- Search the full catalog by album or artist, from the Now Playing menu

- Feeling Lucky — plays a random album

- Library Radio — random tracks from anywhere in your library

- Deep Cuts — random tracks you've never played

- Style Radio — pick one of your library's style tags and hear a station of it

- Recently Added shuffle

- Radio stations auto-refill, so they never run out

- Album button — plays the full album the current track came from

- Artist button — everything in the library by whoever is playing

- Track listings, with play-from-any-track, and queue a track or album to play next

- Live queue view: jump to any track, toggle shuffle

- Seek with the D-pad on the progress bar

- Correct per-track artists on compilations

- Quality badge on Now Playing — HI-RES, LOSSLESS or LOSSY at a glance (lossy tracks show their kbps, e.g. `LOSSY · 320`)

- Screensaver with five shader views, after 2 minutes idle on Now Playing

- Digital art frame (the screensaver's last view), plus a cover-art slideshow when nothing is playing

- Playback Failures list: tracks the WiiM couldn't load or cut short

- UI tints to a color pulled from the current album art

- Exits fully when backgrounded — no CPU, GPU or memory held on the stick

- MIT licensed

Needs a WiiM/LinkPlay device, a Plex server with music, and a Fire TV Stick with ADB debugging, on the same LAN.

- End AI Text 






# WyM TV

A Fire TV remote and browser for WiiM audio devices, backed by a local Plex music library.

WyM TV (package `com.wymtv`, display name **WyM TV**) is a React Native 0.73 app built for the Amazon Fire TV Stick. It shows what a WiiM unit is playing, controls it, and lets you browse the Plex music library on a TV screen with the Fire TV remote. Playback itself never runs on the stick: the app pushes a native **play queue** into the WiiM over UPnP, and the WiiM streams the files straight from Plex. The app can be closed at any time and the music keeps going.

- Deploy: `./deploy.sh`
- Requires: a WiiM/LinkPlay device, a Plex Media Server with a music library, and a Fire TV Stick with ADB debugging enabled, all on the same LAN.
- License: [MIT](LICENSE) (code) · [CC BY 4.0](src/assets/LICENSE) (`src/assets/landing.jpg`, no longer shown in the app)

### From a fresh clone

```bash
npm install                 # also creates the two config files from their examples
$EDITOR src/config/hosts.data.json   # your LAN addresses
./deploy.sh                 # build + install
```

`npm install` runs `scripts/setup-config.js`, which copies `hosts.data.example.json` and `plex.example.ts` into place as the gitignored `hosts.data.json` and `plex.ts` — but only when they do not already exist, so it never overwrites your values. That means a clean clone typechecks, lints and passes its tests immediately; the placeholder addresses just do not point at a real Plex server or stick. `deploy.sh` does not stop on them: it warns that it cannot reach Plex and builds anyway, so put your own addresses in before deploying. Run it again any time with `npm run setup`.

See [Configuration](#configuration) for what goes in them.

Requires Node 18-20 and Java 17 — both are version *ceilings*: the React Native 0.73 CLI breaks on Node 21+, and Gradle 8.x will not build with a newer JDK. `deploy.sh` finds a qualifying Node and JDK itself if the ones on your PATH do not qualify, and tells you what to install if it cannot.

New here? **[QUICKSTART.md](QUICKSTART.md)** walks the whole path from clone to music on the TV. This README is the reference.

---

## Contents

1. [How it works](#how-it-works)
2. [Remote control key map](#remote-control-key-map)
3. [Screens](#screens)
4. [Feature reference](#feature-reference)
5. [Configuration](#configuration)
6. [Build, test and deploy](#build-test-and-deploy)
7. [Troubleshooting](#troubleshooting)
8. [Architecture notes](#architecture-notes)
9. [Release notes](#release-notes)

---

## How it works

Three boxes, and the app is only one of them:

| Box | Role |
| --- | --- |
| Fire TV Stick | Runs WyM TV: the UI, the browsing, the queue building |
| WiiM device | Holds the play queue and does the actual playback |
| Plex Media Server | Serves the library metadata, the cover art and the audio files |

The app talks to the WiiM over two interfaces: the LinkPlay HTTP API (`https://<ip>/httpapi.asp?command=...`) for transport, volume, status and presets, and the WiiMu **PlayQueue** UPnP/SOAP service (`http://<ip>:49152/upnp/control/PlayQueue1`) for creating, appending to and jumping within the queue.

Every queue the app creates is pushed under one fixed name, `WiiMTV` (shown in the UI as "WyM TV"). Anything the WiiM is playing that carries a different queue name came from another app, such as WiiM Home.

Plex is read directly over HTTP as JSON. The app never proxies audio: it hands the WiiM full stream URLs and steps out of the way.

---

## Remote control key map

The app captures the D-pad itself and draws its own focus highlight, because native TV focus draws nothing visible on Fire OS. Media/transport keys on the remote are always forwarded, regardless of screen.

| Remote key | Emits | Meaning |
| --- | --- | --- |
| D-pad up/down/left/right | `WiiMNavKey` | Move the focus cursor |
| OK / center / Enter | `WiiMNavKey: select` | Activate the focused item |
| ☰ Menu / Options | `WiiMNavKey: menu` | Context action (see per screen below) |
| Back | hardware back | Leave the current screen, dismiss an overlay, or step up one level in Browse |
| Play/Pause | `WiiMRemoteKey: playPause` | Play/pause on the WiiM |
| Fast-forward / Next | `WiiMRemoteKey: next` | Next track |
| Rewind / Previous | `WiiMRemoteKey: prev` | Previous track |

Media keys work on Now Playing even when the screensaver or art frame is up (the overlay is dismissed first).

---

## Screens

### Discovery (`Find WiiM Devices`)

The first screen on a fresh install. Afterwards the app boots straight into Now Playing, because the selected device is persisted.

- The WiiM units listed in `hosts.data.json` appear **instantly**, with no scan.
- **Scan network** sweeps the configured `/24` subnets, hosts 1 to 254, in bounded batches of 32 probes, stopping at the first subnet that yields a device. Found devices stream in as they answer.
- **Add by IP** probes a single address, for a unit that is not in the config and not on a scanned subnet.
- Selecting a device saves it and goes to Now Playing. Reopen this screen any time from **Settings → Device**. (The device name in the Now Playing header opens it too, but that is a touch target, and a Fire TV remote has no touch — Settings is the way in with a remote.)

### Now Playing

The home screen. The cover sits large on the left over a blurred copy of itself, and the whole UI tints to an accent colour derived from that art.

Displayed:

- Title (with its track number in front when **Settings → Track Numbers** is on), artist and album. The artist shown is the **real per-track credit** from Plex when available, which is what makes compilations read correctly instead of saying "Various Artists" on every track.
- A context line under the album: year, label, up to two styles, and how many albums by that artist are in the library, e.g. `1976 · East Quest Records · Psychedelic Rock, Prog Rock · only album in library`. Parts drop out when Plex has nothing to say.
- A quality badge: `HI-RES` (gold), `LOSSLESS`, or `LOSSY · 320` with the bitrate.
- Elapsed/total time on a progress bar.
- The WiiM's name in the header, and `reconnecting…` beside it when the WiiM has missed two consecutive polls.
- A status line echoing the last action taken.

Controls (D-pad moves within and between rows):

| Row | Controls |
| --- | --- |
| Progress bar | Left/Right seek 10 s per press; presses add up and commit 600 ms after the last one |
| Transport | ⏮ Prev, ▶ Play / ⏸ Pause, Next ⏭, ⋮ actions menu |
| Volume | volume down, volume up (2% per press) |

Up from the progress bar opens the screensaver. **☰ Menu** opens the actions menu, the same as the ⋮ button.

The actions menu is an overlay with a search bar across the top and eleven tiles below:

| Row | Tiles |
| --- | --- |
| 1 | Search albums & artists… |
| 2 | Feeling Lucky, Queue, Album, Artist |
| 3 | Library Radio, Deep Cuts, Style Radio |
| 4 | Browse, Recently Added, Settings, Screensaver |

Up from the top row, ☰ or Back closes it.

### Browse

Browse opens on a landing page with a tile for each section. It paints at once and loads every section in the background, so picking a tile rarely waits. Opening it from the **Recently Added** tile or the **Artist** button skips the landing and goes straight there.

Inside a section, Left from the leftmost column or Up from the top row goes back toward the landing. **Back** steps up one level at a time: from an artist's releases to the artist roster, from a collection's albums to the collections grid, from any other section to the landing, and from the landing to Now Playing. A Back item sits at the bottom of each section too.

| Tab | Content |
| --- | --- |
| **Artists** | Grid of artists (thumbnail, name, album count). OK drills into that artist's releases, oldest first. Left or Up from the releases grid returns to the roster, on the same card you left from. |
| **Albums** | Grid of album covers. OK plays the album from track 1. |
| **Recent** | Most recently *added* albums, newest first, with a **Shuffle** button above the grid (Up from the top row) that plays a shuffled queue of recent tracks. Never cached, so a fresh import shows up immediately. |
| **Playlists** | Grid of the composite art Plex builds for each playlist, alphabetical, with track counts and an icon marking a `smart` one. OK plays the playlist in its stored order. |
| **Collections** | Grid of the library's album collections (composite cover, title, album count, `⚙` for a smart one). OK drills into that collection's albums, in the server's stored order. Left or Up from the album grid returns to the collections, on the same card you left from. |
| **Search** | Not a section, and not reachable from the landing page: the bar on the Now Playing actions menu opens Browse with the keyboard already up. The keyboard is A-Z and 0-9 on the left (plus SPACE, DEL, CLEAR), matching albums on the right. Matches album title **or** artist, case-insensitive substring, across the entire catalog, with accented letters folded to their ASCII spelling so `eliane` finds Éliane Radigue. Right from the keyboard crosses into the results; Left goes back; BACK returns to the section tiles. |
| **Presets** | The WiiM's own six stored presets. Hidden by default. |
| **Inputs** | The WiiM's physical/streaming input sources. Hidden by default. |

Pressing **☰ Menu** on any focused album (Albums, Recent, an artist's releases, a collection's albums, or a search result) opens the album's track listing instead of playing it. OK stays the one-keypress "just play this album" action.

The Albums grid and the Artists roster are bounded **samples** of 500 items each, not the whole library. With random order on (the default) that is a fresh random draw per session; with it off it is the first 500 alphabetically. The cap is display-only: Search still covers the complete catalog, so nothing in the library is unreachable.

### Album (track listing)

Reached with ☰ from Browse. Shows the cover, album artist, track count and total runtime, then the numbered track list with durations. A per-track artist is shown only when it differs from the album artist, which is what makes a compilation readable.

OK on a track plays the album **starting at that track**; the whole album still goes to the WiiM as one queue, so the rest plays on afterwards. Left or Back returns to Browse.

**RIGHT** queues the focused track, and **☰ Menu** the whole album, to play *after the song playing now* — the rest of the queue is discarded, so what is playing finishes and then this is what follows. Nothing is interrupted: the queue on the device is edited in place (trim to the playing track, then append) rather than replaced, because `CreateQueue` mid-playback stops the device outright. With nothing playing there is nothing to queue behind, so it plays straight away.

### Queue

The WiiM's current play queue, read back off the device.

- The header names the queue (`WyM TV` for queues this app pushed, otherwise whatever the originating app called it).
- The playing track is marked `▶` and the highlight refreshes every 4 seconds as the queue advances. Its position is read from the queue itself, because the player status goes stale after a station refill or a Queue Next.
- OK on a track jumps the WiiM to that position.
- The top item is a **shuffle toggle** (LinkPlay loop mode 3 shuffle / 4 sequence).
- Left or Back returns to Now Playing.

### Settings

- **Device**: shows the WiiM this remote is pointed at, and opens the Discovery screen to change it.
- **Track Numbers**: whether the song name on Now Playing and the screensaver starts with its track number (`9. Title`). On by default. The number comes from Plex, so a non-Plex source shows the bare title either way, and on a multi-disc album it is the number within its disc.
- **Clear Cache**: forgets the selected device, the player state and the persisted station, and drops every Plex cache (the album catalog, artists, collections and the Style Radio list) in memory and on disk. The next Browse reloads the library from Plex.
- **Playback Failures**: tracks the WiiM could not play; see [Playback failures](#playback-failures).
- **Restart App**: a real process restart (new activity task, then `exit(0)`), equivalent to a Fire TV force-stop and relaunch. Use it when native state is stuck (UPnP sockets, GPU context), which a JS reload does not clear.
- **About**: version (from `package.json`, which is also where the build reads `versionName`) and description.

### Screensaver

Opens automatically after **2 minutes** with no key presses while Now Playing is on screen (presses inside its menus count). It does not start while you are in Browse, Queue or any other screen. Open it on demand with Up from the progress bar or the **Screensaver** tile on the actions menu. If the actions menu or the Style Radio picker is open when the timer runs out, it is closed first.

Full-screen GPU shader visualizer, the album art floating over it, the current time, and the track title/artist. The shader palette follows the album art's accent hue, so the field stays in that album's colour family. While music is playing the app keeps the TV awake on every screen, not only here, so Fire OS's own screensaver cannot push it into the background (the app exits when backgrounded). Pausing lets the TV sleep as usual.

While the screensaver is showing:

| Key | Action |
| --- | --- |
| Left / Right | Step through the views: Topographic, Flow, Starfield / warp tunnel, Metaball / lava lamp, Moiré, then the art frame |
| Down | Return to Now Playing |
| Up | Hide or show the floating album art and text (remembered; does nothing in the art frame) |
| ☰ Menu | Toggle the song-progress ring around the album art (off by default) |
| OK, Back, anything else | Return to Now Playing |

### Digital art frame

The last view in the screensaver rotation: step to it with Left/Right while the screensaver is up. Unlike the other views it has no shader and no clock: just the cover art presented large and crisp over a soft blurred copy of itself, with a slow Ken Burns drift and an accent-tinted glow.

Two modes: while something is playing it frames that cover; with nothing playing it becomes a library slideshow, crossfading a new random cover every 30 seconds. The keys are the screensaver's: Left/Right step to another view, and Down, OK or Back return to Now Playing.

---

## Feature reference

### Feeling lucky

Picks one random album from the library and plays it from track 1. If Browse has already loaded the catalog the pick is instant; otherwise it is a single `sort=random&size=1` request to Plex.

### Album button

Plays the album the **currently playing track** came from, starting at track 1. It works for a track reached any way at all: a station, a playlist, Feeling Lucky, Recently Added. Before it existed, hearing the rest of an album meant going to Browse and hunting for it by name.

It costs no extra Plex requests. The per-track lookup that already runs once per track for the codec carries the parent album in the same response.

If the current track has no Plex id (line-in, a non-Plex stream, a queue pushed by another app), the status line says `No album for this track` rather than erroring.

### Playback failures

Settings > **Playback Failures** lists tracks the WiiM could not play, with where each file lives, so a damaged file gets noticed rather than quietly skipped. The WiiM never reports a failure, so the app infers one from what it does next: a track that never starts shows as `Wouldn't load`, and one that ends well short of its length shows as `Stopped at 0:05 of 1:33`.

- Only recorded while the app is open, since the detection runs off Now Playing's poll.
- Skips made in this app are ignored. A skip from the WiiM Home app or a remote looks identical to a truncated file and shows as `Stopped`, so treat those as worth checking rather than proven bad. `Wouldn't load` is the firmer signal, though not proof.
- A corrupt file alone in a queue can go unrecorded: with nothing after it, the player may stop between polls, which looks like a harmless stop. A short jump through the queue from another app can show the tracks passed as `Wouldn't load`.
- OK writes the list to logcat (`adb logcat -s ReactNativeJS`), and ☰ clears it after asking. Clearing never touches the files.

### Artist button

Sits beside Album on the actions menu and opens the **current track's artist** on a grid of everything by them, so seeing what else they have takes no searching: their own albums first, then the compilations they appear on, each group oldest first. OK plays an album, ☰ opens its track list, and BACK returns to Now Playing.

On a compilation it goes by the track's own credit rather than "Various Artists". Credits match by exact name, so "The Black Dog & Plaid", which Plex holds as a separate artist, is not included. If there is nothing to show, the status line says so.

### Radio stations: Library Radio, Deep Cuts and Style Radio

Three endless-feeling stations, built as plain Plex track queries rather than Sonic Analysis:

- **📻 Library Radio**: random tracks from anywhere in the library.
- **🌊 Deep Cuts**: random tracks that have never been played (`viewCount=0`).
- **Style Radio**: random tracks from albums carrying one style tag.

Style Radio opens a picker first — a grid of your library's style tags, each with the number of albums behind it, each with a colour derived from its own name so the grid can be navigated by memory rather than read top to bottom.

Only styles with at least `STYLE_MIN_ALBUMS` albums (default 40, in `src/config/display.ts`) are offered: a style carried by two albums makes a station that repeats immediately. Lower it for a longer menu. The style list and its counts are cached on disk behind the same library fingerprint as the album catalog, so the per-style count probes run once per retag rather than once per launch.

Note that **style is an album tag, not a track one**. `type=10&style=<id>` returns an empty container rather than an error, so the track query reaches through the album with `album.style=<id>`.

A station pushes 50 tracks, then **auto-refills**: when 10 or fewer tracks remain, the app appends another 50 to the same queue without interrupting playback. The active station is persisted to disk, so refilling survives an app restart or a redeploy.

Any finite queue (an album, a playlist, a shuffle, Feeling Lucky, the Album button) clears the station flag, so refill stops and does not append over the album's tail.

### Recently added shuffle

On the Recent tab, the Shuffle button pulls a wide pool of the most recently added tracks, shuffles it, and plays 60 of them. Recently added tracks cluster into recently added albums, so this is effectively "shuffle my new music."

### Playlists

Played in their stored order, capped at **200 tracks** per push. Smart playlists can be enormous, and the WiiM queue is finite; the status line says when a playlist was capped rather than silently truncating.

### Collections

The list of collections is re-read every time Browse opens (one small request), so a collection edited on the server is current. The albums *inside* one are fetched on drill-in and cached for the session: the biggest here run past a thousand albums across two pages, and re-entering shouldn't re-page them. Only `subtype=album` collections are listed — a music collection can hold artists instead, and those children are not albums the grid could play.

### Adaptive theming

An accent colour is extracted from each cover using Android's Palette API and normalised so it always reads well on the near-black background. It tints the Now Playing chrome, the screensaver palette and the art frame glow. On any failure the UI falls back to its default blue.

### Persistence

Kept across restarts (AsyncStorage):

- the selected WiiM device, so the app boots straight into Now Playing;
- the active station kind, so auto-refill resumes;
- the Track Numbers setting and the screensaver's hide-art choice;
- the Plex album catalog, collections and Style Radio list, checked against a library fingerprint so a change on the server is picked up;
- the Playback Failures list.

Clear Cache forgets the device, the station and the Plex caches. The two display settings and the failures list each have their own control.

### Exit on background

When the app leaves the foreground it **fully exits**, so it holds zero CPU, GPU and memory on the resource-tight stick. Playback is unaffected, since the WiiM is playing its own queue straight from Plex. Relaunching is a cold start back into Now Playing.

How soon depends on what took over. Leaving for a launcher (Home, the Recents screen, or a replacement launcher such as Projectivy) exits at once. Anything else, such as an Alexa card or another app, gets **2 minutes** before the exit, so a passing overlay closes back onto WyM instead of onto the home screen. Telling the two apart needs usage access, which Fire OS has no settings screen for; `deploy.sh` grants it over adb (`appops set com.wymtv GET_USAGE_STATS allow`). Without it, every exit waits the 2 minutes.

### Cover art resolution

Cover art comes from the WiiM's `getMetaInfo` (usually the Plex transcode URL). If that yields nothing, the app falls back to the MusicBrainz Cover Art Archive by artist/title.

---

## Configuration

### `src/config/hosts.data.json` (gitignored)

Every LAN address the project knows about. The app reads it through `src/config/hosts.ts`, and `deploy.sh` parses the same file, so the two can never disagree about which devices they mean. A fresh clone has no such file; copy the example:

```bash
cp src/config/hosts.data.example.json src/config/hosts.data.json
```

It holds:

| Key | Purpose |
| --- | --- |
| `plex.host` / `plex.port` | The Plex server (used over `http://` on purpose, see below) |
| `wiimDevices[]` | WiiM units with DHCP reservations, shown instantly on Discovery |
| `fireSticks.primary` | The stick a bare `./deploy.sh` installs to |
| `fireSticks.all` | Every stick `./deploy.sh all` installs to |
| `scanSubnets[]` | `/24` prefixes a network scan sweeps, in order |

Plex is addressed over plain HTTP deliberately (`usesCleartextTraffic` is enabled in the manifest): the Plex HTTPS listener presents a `*.plex.direct` certificate that fails hostname verification against a bare IP.

### `src/config/plex.ts` (gitignored)

Copy from `src/config/plex.example.ts`. Holds the music library's numeric section id and an **optional** token.

The token is opt-in and normally left commented out. A Plex server that allows unauthenticated LAN access serves metadata, artwork *and* media parts with no token at all, so carrying one is pure liability: Plex keeps honouring a **stale** token for metadata, so browsing and artwork look perfectly healthy while media parts answer 503 rather than 401. The WiiM fetches those stream URLs itself, treats each 503 as a dead track and advances, so a whole album rips past in seconds.

List section ids at `<PLEX_BASE_URL>/library/sections`.

### `src/config/display.ts` (tracked, edit in place)

Each setting is `0` (off) or `1` (on).

| Setting | Default | Effect |
| --- | --- | --- |
| `RANDOM_ORDER` | `1` | Browse's Albums grid and Artists roster are a random draw per session. `0` gives alphabetical order (albums by title, artists by name). Governs browsing only; stations, Feeling Lucky and the art-frame slideshow are random by definition. |
| `SHOW_PRESETS` | `0` | Show the WiiM Presets tab in Browse. When off, the tab is absent and the WiiM is never queried for it. |
| `SHOW_INPUTS` | `0` | Same, for the WiiM Inputs tab. |

The five library tabs (Artists, Albums, Recent, Playlists, Collections) are not configurable; hiding one would strand part of the library. Search is not among them — it is reached from the Now Playing actions menu.

> Do not add a `display.json` next to `display.ts`. Metro resolves `.json` **before** `.ts`, so a same-named JSON file silently shadows the module in a release build while Jest (which resolves `.ts` first) stays green. `deploy.sh` has a guard that fails the build on this.

---

## Build, test and deploy

```bash
./deploy.sh                 # build + install to the primary stick (use while iterating)
./deploy.sh all             # every stick in hosts.data.json
./deploy.sh 192.168.1.30    # a specific stick (repeatable)
./deploy.sh --no-check all  # skip typecheck and tests
./deploy.sh --help
```

The script first settles the toolchain that actually works together (Node 18-20, Java 17, the Android SDK). An inherited `JAVA_HOME` or `node` is used when its version qualifies and replaced when it does not — a developer machine usually has something newer installed, and both constraints are ceilings — then Homebrew, the stock macOS/Linux SDK paths, and macOS's `java_home` are searched. A preflight step reports everything missing at once, with the fix for each, before the first slow step. Then:

1. **Module shadowing guard**: fails if any `.json`/`.js` in `src/` shadows a same-named `.ts`. Runs even under `--no-check`, because it is a build correctness problem rather than a test.
2. **Checks** (unless `--no-check`): `npx tsc --noEmit`, then `npx jest --silent`.
3. **Plex streaming check**: fetches a real media part with a range request, which is the only check that distinguishes "browsing works" from "streaming works". 200/206 passes; 401/403 and 503 fail the build with an explanation.
4. **Build**: `./gradlew assembleRelease` (Hermes bundles from current source, so no separate bundle step).
5. **Deploy**, per stick: `adb connect`, verify the device state is `device` and not `unauthorized`, `install -r`, **`am force-stop`** (required, or `am start` just resumes the old process and the deploy looks like it silently did nothing), `am start`, then poll for a new pid and confirm it changed.

### Release signing

`assembleRelease` signs with a real release key **when one is configured**, and
falls back to the committed stock `debug.keystore` when it is not — so a fresh
clone still builds without you setting anything up.

Official releases on the [Releases page](../../releases) are signed with the
project's own key (`CN=ddls`, RSA 4096). That keystore is not in this repo and
never will be.

To sign your own builds, generate a keystore and point Gradle at it from
`~/.gradle/gradle.properties` (outside the repo, so it cannot be committed):

```bash
keytool -genkeypair -v -keystore ~/.wymtv/my-release.keystore -alias myalias \
  -keyalg RSA -keysize 4096 -validity 10000
```

```properties
WYMTV_RELEASE_STORE_FILE=/Users/you/.wymtv/my-release.keystore
WYMTV_RELEASE_KEY_ALIAS=myalias
WYMTV_RELEASE_STORE_PASSWORD=...
WYMTV_RELEASE_KEY_PASSWORD=...
```

Back that keystore up. Android identifies an app by its signature, so losing the
key means no future build can ever upgrade an install — only a fresh install
after uninstalling, which loses the app's stored state.

Without those properties the build uses the debug key, whose password (`android`)
is public and committed. That is fine for sideloading to your own devices on your
own LAN, and not fine for anything you hand to someone else: anyone can build an
APK that Android will install *over* one signed with it.

Standalone commands:

```bash
npx tsc --noEmit    # typecheck
npx jest            # unit tests
npm start           # Metro, for dev builds
```

Tests live in `__tests__/` (`npm test`; CI also runs `npm run typecheck` and `npm run lint`) and cover the pure logic: queue context escaping and naming, queue editing and station refill, hex decoding, Plex URLs with and without a token and its catalog caching, Browse's D-pad cursor maths and ordering, search folding, the track-artist and track-to-album rules, the context line, failure detection, art sizing, the player store, and the stored preferences. `NowPlayingScreen` and the other screens are not unit tested (importing them renders React Native).

---

## Troubleshooting

**Albums rip past in seconds, a few seconds per track.** The Plex media parts are answering 503. Almost always a stale token in `src/config/plex.ts`: metadata and artwork still work, so everything looks fine until playback. Comment the token out (if the server allows unauthenticated LAN access) or refresh it. `deploy.sh` catches this before building.

**A deploy seems to have changed nothing.** The old process survived. `deploy.sh` force-stops for exactly this reason and warns if the pid did not change; if you installed by hand, `adb shell am force-stop com.wymtv` and relaunch.

**`adb connect` fails or the device shows as `unauthorized`.** Wake the stick, accept the "Allow USB debugging?" prompt on the TV, and if needed `adb kill-server && adb start-server`.

**A config value reads as `undefined` on device but tests pass.** Module shadowing: a `.json` or `.js` sitting next to the `.ts` of the same name. Rename the data file to a distinct stem, as `hosts.data.json` does.

**`⟳ reconnecting…` on Now Playing.** The WiiM has missed two consecutive polls. The app backs off exponentially from 1.5s up to 10s while it is unreachable and snaps back to normal the moment it answers again.

**The Album button says `No album for this track`.** The playing track has no Plex id: a line-in or non-Plex source, or Plex was unreachable when the track changed.

**The Queue screen names something other than "WyM TV".** The queue on the device was pushed by another app (WiiM Home, for example). Jump-to-track still works; auto-refill does not, since that only applies to queues this app created.

---

## Architecture notes

```
src/
  App.tsx              navigation stack; boots into NowPlaying when a device is remembered
  api/
    wiim.ts            LinkPlay HTTP API + PlayQueue SOAP; DIDL/QueueContext building
    plex.ts            Plex music client: catalog, artists, playlists, collections, styles, stations, queue building
    discovery.ts       subnet scanning and single-IP probing
    coverart.ts        MusicBrainz Cover Art Archive fallback
    artSize.ts         asks Plex for smaller cover art than the WiiM's 1000x1000
    hex.ts             decodes the WiiM's hex-encoded metadata strings
  screens/             Discovery, NowPlaying, Browse, Album, Queue, Settings, Failures
    browseNav.ts       pure D-pad cursor maths for Browse
    searchText.ts      accent folding and matching for Search
    stationRefill.ts   when and how a station appends its next batch
    whyThis.ts         Now Playing's context line
    styleColor.ts      a stable colour per style name
  playback/            metaGate (when to re-read track metadata), failure detection and its log
  nav/dpad.ts          the D-pad handler stack: the top subscriber gets the keys
  components/
    Screensaver.tsx    Skia/SkSL visualizers, clock, album art, progress ring
    ArtFrame.tsx       digital art frame and library slideshow
    Icon.tsx           vector icons drawn with Skia
  hooks/               album art resolution, accent extraction
  store/               zustand stores for the device, the player and the display/saver prefs, with AsyncStorage
  config/              hosts, plex, display
scripts/
  setup-config.js      creates the gitignored config from the examples on npm install
android/app/src/main/java/com/wymtv/
  MainActivity.kt      remote key interception, emits WiiMNavKey / WiiMNavRepeat / WiiMRemoteKey
  WakeControlModule.kt keepAwake, restartApp, exitApp, scheduleExit / cancelExit
```

Two conventions are load-bearing throughout the screens:

- **D-pad listeners are registered once** and read live values through refs, never from render scope. A handler that closes over render-scope state reads first-render values forever, which is what once made Browse's play silently do nothing.
- **The queue name on the device is `WiiMTV`**, not `WyM TV`. It is the device-side handle that station refill and jump-to-track address the queue by; renaming it would orphan whatever queue is playing when the new build lands.

---

## Release notes

Newest first. Each release on the [Releases page](../../releases) has the signed APK and fuller notes.

### v1.7.9 — 2026-12-21

Volume up and down now move 2 per press instead of 5, for finer control.

### v1.7.8 — 2026-12-11

Holding volume up or down moves the bar smoothly and stops where you let go; a slow status reply can no longer pull it back and swallow presses. The WiiM gets the final level a quarter second after the last press. The Queue screen asks the WiiM half as often, and Down on the bottom row of Browse's section tiles no longer jumps sideways.

### v1.7.7 — 2026-12-11

Bug fixes. The screensaver no longer starts behind Browse or other screens, and can't get stuck behind an open menu. Back in Browse steps out one level at a time. The Queue screen highlights the right track after a station refill. Clear Cache now clears every Plex cache too. No white flash at launch, and the accent colour and art-frame backgrounds load smaller images.

### v1.7.6 — 2026-12-07

Track numbers in front of the song name on Now Playing and the screensaver, with a Settings toggle.

### v1.7.5 — 2026-12-03

Removes 1.7.4's Skia GPU cache cap, which made Skia stop drawing on a Fire TV Stick (a frozen screensaver, blank icons). If you are on 1.7.4, update.

### v1.7.3 — 2026-11-27

Moiré, a fifth screensaver view. Up in the screensaver hides the floating art and text, and the choice is remembered. Much less graphics memory over long sessions: covers are scaled to the size they are drawn at.

### v1.7.2 — 2026-11-15

The visualizers no longer pulse to a made-up tempo. Track metadata is read only when it can have changed, which halves the requests while a track plays.

### v1.7.1 — 2026-11-10

Fewer re-renders: an unchanged poll re-renders nothing, and only the progress row follows the playhead.

### v1.7.0 — 2026-11-04

The **Artist** button, and **Settings → Playback Failures**. The app no longer quits by itself: the TV is kept awake while music plays (1.6.0), an Alexa card gets two minutes before the app exits (1.6.1), and leaving for the home screen exits at once (1.6.3).

### v1.5.0 — 2026-09-22

**Style Radio**, and stations that really stay endless.

### v1.3.0 — 2026-09-14

The context line on Now Playing: year, label and the artist's album count. 1.4.0 added the album's styles to it.

### v1.2.1 — 2026-09-10

The Artists roster builds in about 0.2 s instead of 5 s on a Fire Stick.

### v1.2.0 — 2026-09-07

Seek with the D-pad on the progress bar. Queue a track or an album after the song playing now. A fix for phantom OK presses activating hidden views.

### v1.1.0 — 2026-08-26

**Search moved to the Now Playing menu.** It is no longer a tab. A full-width
bar sits above the tiles on the ⋮ actions overlay and opens Browse with
the keyboard already up, so the library tabs are five, not six.

- **The keyboard has digits.** `0`–`9` on their own row. Without them a title
  that *is* a number — *1983*, *August 53rd*, *17 Years In Ektachrome* — was
  reachable only by a substring that dodged it.
- **Accented text folds to ASCII**, both sides of the compare, so `eliane`
  finds *Éliane Radigue* and `oxn` finds *ØXN*. Upper-case accents are covered
  explicitly: Hermes ships without Intl, so on-device case conversion is
  ASCII-only and `'Ólafur'.toLowerCase()` returns unchanged.
- **Typing keeps up with the remote.** The keyboard no longer repaints on every
  character, and each new character narrows the previous result set instead of
  rescanning the catalog. Backspace still does a full scan.

**Playlists is a grid.** Plex builds a composite mosaic for a playlist exactly
as it does for a collection, so the art was already there. It was the one
library tab still rendered as a vertical list of text rows.

**The 2026-08-25 presentation pass**, released here for the first time:

- Now Playing rebuilt as an art-forward hero — large centred cover, transport
  icons only, and nine secondary actions behind a ⋮ overlay
- Browse opens on a section chooser instead of a tab bar
- Vector icons throughout, replacing emoji rendered as text
- The digital art frame joins the screensaver rotation as its fifth mode
- The quality badge reads `LOSSY` rather than the codec name

### v1.0.0 — 2026-08-23

First public release. Signed APK attached.

---

## License

Code is MIT. See [LICENSE](LICENSE).

`src/assets/landing.jpg`, a photograph the Browse landing page used to show, is
kept in the repo. It is not
code and is licensed separately, under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): reuse and adaptation
are fine, including commercially, as long as you credit the author. See
[src/assets/LICENSE](src/assets/LICENSE).
