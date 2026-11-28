# Wicked Player

Ad-free music player with effects, lyrics, overlays, community profiles and Discord Rich Presence.

## Download / Update

**Latest release (v3.5.16):** https://github.com/Tone730/wicked-player/releases/latest

Direct installer: https://github.com/Tone730/wicked-player/releases/latest/download/Wicked-Player-Setup-3.5.16.exe

Install once and the app auto-updates from GitHub (`latest.yml`). Existing installs from 3.5.0 onward pick up new releases automatically.

## Screenshots

### Search and player

![Wicked Player search and player](docs/screenshots/02-player.png)

### Now playing

![Wicked Player now playing](docs/screenshots/03-now-playing.png)

### Discord presence settings

![Wicked Player Discord presence settings](docs/screenshots/04-presence.png)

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
