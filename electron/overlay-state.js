'use strict';
/* Wicked Player - overlay state helpers (pure, no Electron imports).
   Shared by electron/main.js and tested by electron/test/overlay-state.test.js */

function clampBounds(bounds, displays) {
  if (!bounds || !Array.isArray(displays) || displays.length === 0) {
    return bounds || null;
  }
  const b = {
    x: Math.round(Number(bounds.x) || 0),
    y: Math.round(Number(bounds.y) || 0),
    width: Math.max(200, Math.round(Number(bounds.width) || 440)),
    height: Math.max(100, Math.round(Number(bounds.height) || 190)),
  };
  let best = displays[0];
  let bestArea = -1;
  for (const d of displays) {
    const wa = d.workArea;
    const ox = Math.max(0, Math.min(b.x + b.width, wa.x + wa.width) - Math.max(b.x, wa.x));
    const oy = Math.max(0, Math.min(b.y + b.height, wa.y + wa.height) - Math.max(b.y, wa.y));
    const area = ox * oy;
    if (area > bestArea) { bestArea = area; best = d; }
  }
  const wa = best.workArea;
  const x = Math.min(Math.max(b.x, wa.x), Math.max(wa.x, wa.x + wa.width - b.width));
  const y = Math.min(Math.max(b.y, wa.y), Math.max(wa.y, wa.y + wa.height - b.height));
  return { x: x, y: y, width: b.width, height: b.height };
}

function sanitizePlayerState(raw) {
  const base = { ok: false, playing: false, title: '', artist: '', art: null, pos: 0, dur: 0, hasTrack: false };
  if (!raw || typeof raw !== 'object') return base;
  const num = function (v) { return (typeof v === 'number' && isFinite(v) && v >= 0) ? v : 0; };
  const title = String(raw.title || '').slice(0, 200);
  const artist = String(raw.artist || '').slice(0, 200);
  const dur = num(raw.dur);
  const pos = Math.min(num(raw.pos), dur || num(raw.pos));
  const art = (typeof raw.art === 'string' && /^https?:\/\//.test(raw.art)) ? raw.art : null;
  /* A few players show a dash or a placeholder instead of an empty title. */
  const EMPTY_TITLES = ['', 'nothing playing', '-', '—', 'unknown'];
  const hasTrack = !!title && EMPTY_TITLES.indexOf(title.toLowerCase()) === -1;
  return { ok: true, playing: !!raw.playing, title: title, artist: artist, art: art, pos: pos, dur: dur, hasTrack: hasTrack };
}

function formatTime(sec) {
  const n = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(n / 3600);
  const m = Math.floor((n % 3600) / 60);
  const s = n % 60;
  if (h > 0) return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  return m + ':' + String(s).padStart(2, '0');
}

/* ---------- skin registry ----------
   This is the ONLY place where an overlay skin is registered. The desktop app
   sends the registry to the overlay window, so a new skin needs exactly two
   things: one entry here and one ".skin-<id>" block in overlay.html.

   premium: true means the skin is unlocked for premium accounts only. The
   server stays the authority for that (GET /api/premium/status), so a
   lifetime entitlement keeps working and a gifted 7/30 day subscription only
   unlocks the skin while it is still running. */
const OVERLAY_SKIN_DEFS = Object.freeze([
  /* --- free: everybody can use these --- */
  { id: 'small', label: 'Small', group: 'Free', premium: false },
  { id: 'minimal', label: 'Minimal', group: 'Free', premium: false },
  { id: 'winamp', label: 'Winamp Classic', group: 'Free', premium: false },
  { id: 'xbox', label: 'Xbox 360', group: 'Free', premium: false },
  { id: 'wmp', label: 'WMP 10', group: 'Free', premium: false },
  { id: 'ipod', label: 'iPod Classic', group: 'Free', premium: false },
  { id: 'alien', label: 'Alien', group: 'Free', premium: false },
  { id: 'glass', label: 'Glass', group: 'Free', premium: false },
  { id: 'neon', label: 'Neon', group: 'Free', premium: false },
  { id: 'retro95', label: 'Classic 95', group: 'Free', premium: false },
  { id: 'carbon', label: 'Carbon', group: 'Free', premium: false },
  { id: 'bar', label: 'Ultra Bar', group: 'Free', premium: false },
  /* --- premium: unlocked with a premium account --- */
  { id: 'foobar', label: 'foobar2000', group: 'Premium', premium: true },
  { id: 'amarok', label: 'Amarok', group: 'Premium', premium: true },
  { id: 'clementine', label: 'Clementine', group: 'Premium', premium: true },
  { id: 'zune', label: 'Zune', group: 'Premium', premium: true },
  { id: 'aero', label: 'Aero Glass', group: 'Premium', premium: true },
  { id: 'win7', label: 'Windows 7', group: 'Premium', premium: true },
  { id: 'mpc', label: 'Media Player Classic', group: 'Premium', premium: true },
  { id: 'audacious', label: 'Audacious', group: 'Premium', premium: true },
  { id: 'quodlibet', label: 'Quod Libet', group: 'Premium', premium: true },
  { id: 'musicbee', label: 'MusicBee', group: 'Premium', premium: true },
  { id: 'winamp3', label: 'Winamp Modern', group: 'Premium', premium: true },
  { id: 'cyber', label: 'Cyberpunk', group: 'Premium', premium: true },
  { id: 'vapor', label: 'Vaporwave', group: 'Premium', premium: true },
  { id: 'vinyl', label: 'Vinyl', group: 'Premium', premium: true },
  { id: 'cassette', label: 'Cassette', group: 'Premium', premium: true },
  { id: 'hud', label: 'Gaming HUD', group: 'Premium', premium: true },
  { id: 'crt', label: 'CRT Terminal', group: 'Premium', premium: true },
  { id: 'matrix', label: 'Matrix', group: 'Premium', premium: true },
]);

/* Plain id lists for callers that only need the names. */
const OVERLAY_SKINS = Object.freeze(OVERLAY_SKIN_DEFS.map(function (d) { return d.id; }));
const OVERLAY_PREMIUM_SKINS = Object.freeze(
  OVERLAY_SKIN_DEFS.filter(function (d) { return d.premium; }).map(function (d) { return d.id; })
);
const OVERLAY_FREE_SKINS = Object.freeze(
  OVERLAY_SKIN_DEFS.filter(function (d) { return !d.premium; }).map(function (d) { return d.id; })
);

/* Font presets. Only stacks that exist on Windows/macOS/Linux desktops are
   used: the overlay must never wait on a webfont while a game is running. */
const OVERLAY_FONTS = Object.freeze([
  { id: 'sans', label: 'Sans', stack: "'Outfit','Segoe UI',system-ui,-apple-system,sans-serif" },
  { id: 'mono', label: 'Monospace', stack: "'Cascadia Mono','Consolas','Courier New',monospace" },
  { id: 'rounded', label: 'Rounded', stack: "'Nunito','Segoe UI Variable Display','Segoe UI',sans-serif" },
  { id: 'classic', label: 'Classic', stack: "Tahoma,Verdana,'Segoe UI',sans-serif" },
]);

function isKnownSkin(id) {
  return typeof id === 'string' && OVERLAY_SKINS.indexOf(id) !== -1;
}
function isPremiumSkin(id) {
  return typeof id === 'string' && OVERLAY_PREMIUM_SKINS.indexOf(id) !== -1;
}
function skinDef(id) {
  for (const d of OVERLAY_SKIN_DEFS) if (d.id === id) return d;
  return null;
}
function fontStack(id) {
  for (const f of OVERLAY_FONTS) if (f.id === id) return f.stack;
  return OVERLAY_FONTS[0].stack;
}

const OVERLAY_DEFAULTS = Object.freeze({
  bounds: null,
  skin: 'winamp',
  compact: false,
  volume: 0.8,
  showOnStart: false,
  accent: '',
  font: 'sans',
  opacity: 1,
  scale: 1,
  showArt: true,
  customBg: '',
});

function mergeOverlaySettings(stored, opts) {
  const s = (stored && typeof stored === 'object') ? stored : {};
  const vol = Number(s.volume);
  /* The entitlement is only known once the server answered. Until then a
     premium skin is left alone instead of being thrown away. */
  const premiumKnown = !!(opts && typeof opts.premium === 'boolean');
  const premium = premiumKnown ? !!opts.premium : false;

  let skin = (typeof s.skin === 'string' && isKnownSkin(s.skin)) ? s.skin : OVERLAY_DEFAULTS.skin;
  /* A premium skin only survives while the account really has premium. */
  if (premiumKnown && !premium && isPremiumSkin(skin)) skin = OVERLAY_DEFAULTS.skin;

  const accent = (typeof s.accent === 'string' && /^#[0-9a-f]{6}$/i.test(s.accent))
    ? s.accent.toLowerCase() : OVERLAY_DEFAULTS.accent;
  const font = OVERLAY_FONTS.some(function (f) { return f.id === s.font; })
    ? s.font : OVERLAY_DEFAULTS.font;
  const opacity = Number(s.opacity);
  const scale = Number(s.scale);

  return {
    bounds: (s.bounds && typeof s.bounds.x === 'number') ? {
      x: s.bounds.x, y: s.bounds.y,
      width: Number(s.bounds.width) || 440,
      height: Number(s.bounds.height) || 190,
    } : null,
    /* An unknown skin would leave the overlay unstyled, so it falls back. */
    skin: skin,
    compact: !!s.compact,
    volume: isFinite(vol) ? Math.min(1, Math.max(0, vol)) : OVERLAY_DEFAULTS.volume,
    showOnStart: !!s.showOnStart,
    accent: accent,
    font: font,
    opacity: isFinite(opacity) ? Math.min(1, Math.max(0.35, opacity)) : OVERLAY_DEFAULTS.opacity,
    scale: isFinite(scale) ? Math.min(1.4, Math.max(0.8, scale)) : OVERLAY_DEFAULTS.scale,
    showArt: typeof s.showArt === 'boolean' ? s.showArt : OVERLAY_DEFAULTS.showArt,
    customBg: (typeof s.customBg === 'string' && /^file:\/\//i.test(s.customBg) && s.customBg.length < 1024)
      ? s.customBg : '',
  };
}

const OVERLAY_API = {
  clampBounds: clampBounds,
  sanitizePlayerState: sanitizePlayerState,
  formatTime: formatTime,
  OVERLAY_DEFAULTS: OVERLAY_DEFAULTS,
  OVERLAY_SKINS: OVERLAY_SKINS,
  OVERLAY_SKIN_DEFS: OVERLAY_SKIN_DEFS,
  OVERLAY_PREMIUM_SKINS: OVERLAY_PREMIUM_SKINS,
  OVERLAY_FREE_SKINS: OVERLAY_FREE_SKINS,
  OVERLAY_FONTS: OVERLAY_FONTS,
  isKnownSkin: isKnownSkin,
  isPremiumSkin: isPremiumSkin,
  skinDef: skinDef,
  fontStack: fontStack,
  mergeOverlaySettings: mergeOverlaySettings,
};

/* The main process requires this file, and the overlay page loads it as a
   plain script so both read the SAME skin registry. */
if (typeof module !== 'undefined' && module.exports) module.exports = OVERLAY_API;
if (typeof window !== 'undefined') window.WPOverlay = OVERLAY_API;
