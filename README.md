# Wicked Player

Ad-free music player with effects, lyrics, overlays, community profiles and Discord Rich Presence.

## Download / Update

**Latest release (v3.5.18):** https://github.com/Tone730/wicked-player/releases/latest

Direct installer: https://github.com/Tone730/wicked-player/releases/latest/download/Wicked-Player-Setup-3.5.18.exe

Install once and the app auto-updates from GitHub (`latest.yml`). Existing installs from 3.5.0 onward pick up new releases automatically.

## Screenshots

### Search and player

![Wicked Player search and player](docs/screenshots/02-player.png)

### Now playing

![Wicked Player now playing](docs/screenshots/03-now-playing.png)

### Discord presence settings

![Wicked Player Discord presence settings](docs/screenshots/04-presence.png)

## What's in v3.5.18

- **30 overlay skins** — the overlay ships with a full skin library: Winamp Classic, Xbox 360, WMP 10, iPod Classic, Alien, Glass, Neon, Classic 95, Carbon, Ultra Bar, foobar2000, Amarok, Clementine, Zune, Aero Glass, Windows 7, Media Player Classic, Audacious, Quod Libet, MusicBee, Winamp Modern, Cyberpunk, Vaporwave, Vinyl, Cassette, Gaming HUD, CRT Terminal and Matrix.
- **The stock overlay stays** — `small` is still there, still the same size, and every one of the seven original skins stays free for every account.
- **Premium skins** — the 18 premium skins unlock with a Premium account. The server stays the authority: a lifetime grant never gets downgraded, a gifted 7 or 30 day subscription only unlocks them while it runs, and a network hiccup never locks a paying account out.
- **A lock you cannot talk your way past** — the skin list marks the locked skins with a padlock, and the main process refuses a locked skin even if the overlay page asks for one.
- **Theme options** — the gear button opens a drawer with an accent colour, a font preset, opacity, size, album art on/off, compact mode and a custom background picture. Everything is remembered between launches.
- **Your own background picture** — pick any picture on the machine and it is copied into the app's own folder, so it keeps working after the original file is moved.
- **A lighter overlay** — the skin rules are plain CSS with no images, no webfonts and no animation loop. The overlay only redraws when something visible changes, so it costs nothing over a game.
- **A real skin registry** — the app and the overlay page read the same skin list from one file, so a skin can never be offered in the list and refused in the app.
- **See the library** — [docs/overlay-skins.md](docs/overlay-skins.md) lists every skin and where the original classic skins come from.
- **A faster server** — clicking a track now joins the warm-up that is already resolving it instead of throwing that work away and starting a second download, so a track starts sooner and the server does half the work. Resolutions are also scoped per browser, so two listeners behind the same network can never cancel each other. (Server-side change, already live.)

## What's in v3.5.17

- **Synced music video** — the video panel now opens the selected track and starts at the audio's current position instead of always restarting at 0:00.
- **Lyrics that stay put** — the read-along pane is no longer closed automatically on every track start. It reopens after a track change, and an intentional close is never undone.
- **Reliable lyrics** — answers are cached for 30 days, and a second keyless source (lyrics.ovh) fills in plain lyrics when a track has no synced version.
- **Record the music, not just the mic** — the soundboard can capture the player's own output, trim it to a pad, and save it through the app's normal upload path.
- **Animated profile tags and banners** — every tag animation the app offers is accepted by the server, and tags plus animated banners now render on your own card and on other listeners' cards.
- **The admin's own profile is visible again** — the reserved-name filter hid the real admin account, so its tags, banner and badges never appeared.
- **A working desktop overlay** — the overlay ships as a local page with the installer, so it no longer depends on the main app or a web server.
- **Click-through overlay** — `Ctrl+Alt+P` lets the overlay stay visible over a game without swallowing the mouse. Position, skin and volume persist between launches.
- **Custom overlay skins** — `small` and `minimal` join the existing skins, and an unknown skin falls back instead of rendering unstyled.
- **Restored admin panel** — top listeners, per-listener history, a full reward ledger and manual reward giving are back, and a failing panel says so instead of showing an empty list.
- **Manual rewards** — an admin can hand out a reward to any listener. Premium and jackpot rewards are redeemed immediately as a temporary subscription (30 and 7 days); every other reward is issued for the listener to claim.
- **Temporary Premium only** — listening rewards never convert a lifetime entitlement into a timed one.
- **More keyless music** — Audius joins the search providers and streams full-length tracks without a key.
- **Reserved usernames** — names owned by the app can no longer be registered by a visitor.
- **Robust uploads** — a recorded clip is typed by its bytes, and a data URL with codec parameters (`audio/webm;codecs=opus`) no longer fails to upload.
- **A named overlay window** — the overlay is called "Wicked Overlay" in the task switcher instead of "overlay.html".

## What's in v3.5.16

- **No stale community writes** — every profile, chat, and friend update reloads the current community document before it writes, so an online update can never roll back a Premium grant or a redemption receipt that was just committed.
- **Profile shapes are checked** — a profile that is not a plain object is rejected before anything is granted, so a redemption can never report success for an entitlement that would be dropped when the document is saved.
- **Failed saves are reported** — a community write that cannot be saved answers with an error instead of reporting success, so the profile panel never shows “Saved.” for a change that was lost.
- **Referral thresholds are counted as reward levels** — referral Premium is keyed by the threshold it belongs to, so legacy receipts for the same level can never shift the next reward and permanently skip one.
- **Admin user list fixed** — the admin panel shows each account's Premium state, badges, and display name again.
- **Schema-checked Premium stores** — a structurally broken community, reward, or code document is rejected instead of being read as an empty store, so a redemption can never report success for a grant that was dropped.
- **Fail-closed Premium writes** — every Premium, profile, and community writer uses one strict reader and an atomic write, so a corrupt document is never overwritten with an empty one.
- **Reward retries grant the full duration** — a delayed retry starts the entitlement when the grant commits, and an admin claim retries an automatic reward that never received Premium instead of stranding it.
- **Idempotent referral rewards** — referral Premium is keyed by its committed receipt, so a restart can never pay the same threshold twice.
- **Required gift idempotency key** — every gift carries a request id, so a retry returns the original receipt instead of granting Premium twice.
- **First usable preview** — cold playback uses the first provider preview that passes the strict title-and-artist match instead of waiting for the slower provider.
- **Automatic Premium redemption** — member-to-member Premium gifts and Premium/jackpot listening rewards are redeemed immediately for the recipient.
- **Visible redemption receipts** — senders, recipients, and admins can see who redeemed which gift or reward and when; the admin log also updates live.
- **Faster cold-start playback** — a strict provider preview is resolved alongside yt-dlp, so playback can begin in a fraction of a second while the complete stream continues resolving in the background.
- **Reliable Premium persistence** — the grant, receipt, and code-consumption state are committed atomically, so the app never reports success for a redemption that was not saved.
- **Safe preview caching** — provider previews never enter the full-stream cache and are upgraded to the complete track when resolution finishes.
- **Reliable full-track playback** — the newest selection preempts stale resolver work, preview endings no longer skip the queue, and full streams resume at the correct position.
- **Accurate genre cards and track matching** — all 40 genre cards use a dedicated, genre-constrained catalog route, and fuzzy matches from a different artist are rejected.
- **Cleaner error reporting** — playback failures and rate limits are reported accurately without misleading “Saved” or “Save failed (502)” popups.
- **Hosted mode** — the desktop app connects straight to `https://wickedplayer.dev`. No local server, cookies, VPN, or proxy setup is needed; playback fixes run server-side.

## Repository layout

- `electron/` — Electron desktop app, electron-builder config and release publisher.
- `wicked-frontend/dist/` — authoritative compiled web UI and playback-policy assets shipped in the installer (including asset bundle `index-2kADS7Vh-p4.js`).
- `wicked-backend/` — source for the hosted server deployed at `wickedplayer.dev`.
- `docs/screenshots/` — real screenshots used on this page.
- `docs/overlay-skins.md` — the overlay skin library, the theme options and where the classic skins come from.

## Building the desktop app

```powershell
cd electron
npm install
npx electron-builder -w
```

The installer is written to `electron/dist/`. `release.ps1 -Bump` builds, publishes a GitHub release and uploads the installer, blockmap and `latest.yml`.

Security note: the installer deliberately bundles **no** backend code and **no** `.env`. Only `discord-app.json` (public client ID + invite) is included. Do not add credentials to `electron/` or to `electron-builder.yml`.

## Running the hosted backend

The backend in `wicked-backend/` is deployed on the server. It requires a private `.env` (never committed) with `PORT`, `ADMIN_USER`, `ADMIN_PASS`, `ADMIN_KEY`, `ALLOW_REGISTRATION` and the Discord/Spotify OAuth settings. Start it with `node server.js`.

## Support

Report issues at https://github.com/Tone730/wicked-player/issues.
