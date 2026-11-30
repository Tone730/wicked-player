# Desktop overlay skins

The overlay is the little window that floats above everything else — including
full-screen games — and shows the current track. It ships with a skin library
that is far bigger than the first seven skins it started with.

## The library

30 skins ship with the app: 12 are free for every account, 18 are unlocked
with Premium.

### Free

| Skin | Style |
| --- | --- |
| `small` | The stock overlay — small, dark, purple accent. |
| `minimal` | Almost invisible: no footer text, thin border, low profile. |
| `winamp` | Winamp Classic — grey shell, green LCD, scanlines. |
| `xbox` | Xbox 360 — light grey shell, green ring play button. |
| `wmp` | WMP 10 — deep blue, orange transport controls. |
| `ipod` | iPod Classic — brushed silver, wheel-era layout. |
| `alien` | Alien — black and acid green with a glow. |
| `glass` | Glass — translucent light pane for bright games. |
| `neon` | Neon — synthwave magenta and cyan. |
| `retro95` | Classic 95 — bevelled grey window chrome. |
| `carbon` | Carbon — woven dark texture with an orange accent. |
| `bar` | Ultra Bar — a single pill-shaped line, the least intrusive. |

### Premium

| Skin | Style |
| --- | --- |
| `foobar` | foobar2000 — flat dark panels, cold blue accent. |
| `amarok` | Amarok — warm amber on dark wood. |
| `clementine` | Clementine — light cream and orange. |
| `zune` | Zune — dark grey slab with a red accent. |
| `aero` | Aero Glass — Windows 7 blue translucency. |
| `win7` | Windows 7 — pearl white and light blue. |
| `mpc` | Media Player Classic — dark grey with an orange strip. |
| `audacious` | Audacious — deep teal. |
| `quodlibet` | Quod Libet — light sand, brown accent. |
| `musicbee` | MusicBee — navy with a blue accent. |
| `winamp3` | Winamp Modern — album-art first, blue. |
| `cyber` | Cyberpunk — hot pink on deep purple, yellow controls. |
| `vapor` | Vaporwave — pink to cyan gradient. |
| `vinyl` | Vinyl — black and warm gold, round album art. |
| `cassette` | Cassette — warm plastic and orange. |
| `hud` | Gaming HUD — racing telemetry green. |
| `crt` | CRT Terminal — phosphor green with scanlines. |
| `matrix` | Matrix — flat code-green, no rounded corners. |

## Theme options

The gear button in the overlay footer opens the options drawer:

- **Accent** — one colour for the seek bar, the play button and the borders.
- **Font** — Sans, Monospace, Rounded or Classic. Only fonts that already
  exist on the machine are used, so nothing is downloaded while a game runs.
- **Opacity** — 35 % to 100 %.
- **Size** — 80 % to 140 %; the whole overlay scales.
- **Art** — hide the album art for an even smaller overlay.
- **Compact** — one line, no artist or time row.
- **Background** — pick any picture on the machine to sit behind the skin.

Everything is stored in `userData/overlay-settings.json` and survives a
restart. The background picture is copied into the user data folder, so it
keeps working after the original file is moved.

## How Premium skins are unlocked

The server is the authority. The app asks `GET /api/premium/status` in the
main window (the only place that holds the session cookie) and the answer is
cached in `userData/overlay-entitlement.json`.

- A **lifetime** grant unlocks every skin and is never downgraded.
- A **gifted 7 or 30 day** subscription unlocks them only while it runs.
- A **network hiccup** keeps the last known answer instead of locking the
  skins.
- The lock is enforced twice: the skin list shows the locked skins with a
  padlock, and the main process refuses a locked skin even if the page asks
  for one.

The status is re-checked when the app window finishes loading, every time the
overlay is opened and every 10 minutes, so a gift that expires while the app
is open locks the skins again on time.

## Performance rules

The overlay floats over a game, so it must cost nothing:

- no `requestAnimationFrame`, no animation keyframes, no infinite CSS loops;
- one timer only (the "is the player still there" check, every 3 seconds);
- no stylesheet, font or picture is fetched from the network;
- skins are plain CSS tokens — no image assets at all;
- the state is only redrawn when something visible changes.

`electron/test/overlay-packaging.test.js` enforces these rules, so a future
skin cannot quietly break them.

## Adding a skin

1. Add the entry to `OVERLAY_SKIN_DEFS` in `electron/overlay-state.js`.
   That file is the only registry: the desktop app and the overlay page both
   read it, so the skin shows up in the list automatically.
2. Add a `.skin-<id>` block to `electron/overlay.html`. A skin only sets the
   tokens it wants to change (`--bg`, `--fg`, `--skin-accent`, `--radius`,
   `--art-radius`, …); the shared rules do the rest.
3. Run `cd electron && node --test`. The tests check that every registered
   skin has a style block and that the skins stay visually distinct.

## Bringing your own artwork

The app never ships third-party artwork, because most of the classic skins
were made by their users and cannot be redistributed. If you want the real
thing, these are the places the skins come from:

- **Winamp Classic (`.wsz`)** — [skins.webamp.org](https://skins.webamp.org)
  (the Winamp Skin Museum), [winampskins.info](https://www.winampskins.info/),
  [The PCman Website](https://www.thepcmanwebsite.com/winamp_skins/).
- **Windows Media Player** — [WMP Goodies](https://sites.google.com/view/wmpgoodies/skins)
  (266 skins) and the [WMP Skins Archive](https://wmpskinsarchive.neocities.org/),
  which also links a 300 MB archive.org dump of the whole collection.
- **foobar2000** — [vsthemes.org](https://vsthemes.org/en/skins/foobar2000/),
  the [Audio File index](https://audio-file.org/foobar2000-cui-dui-themes/) and
  [mtsbh/foobar2000-skins-collection](https://github.com/mtsbh/foobar2000-skins-collection).
- **KDE players** — Amarok, Clementine, Audacious and Quod Libet ship theme
  folders, and their communities publish more on KDE/SourceForge and GitHub.

Two useful references if a "load your own Winamp skin" feature is ever added:
[Webamp](https://github.com/captbaritone/webamp) is an MIT licensed Winamp 2
reimplementation that renders classic `.wsz` skins pixel for pixel in the
browser, and [docs.webamp.org/docs/features/skins](https://docs.webamp.org/docs/features/skins/)
documents how the sprite sheets (`MAIN.BMP`, `CBUTTONS.BMP`, `TITLEBAR.BMP`, …)
are laid out.

Until then, the **Background** option in the overlay drawer is the supported
way to use your own picture: drop it behind any skin.
