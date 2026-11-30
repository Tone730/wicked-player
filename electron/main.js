/* Logging must never take down the desktop app. In particular, Windows can
   close an inherited stdout pipe (for example when a launcher exits) while
   electron-updater is still writing its status message. */
for (const output of [process.stdout, process.stderr]) {
  if (output && typeof output.on === 'function') {
    output.on('error', () => {});
  }
}

const { app, BrowserWindow, shell, ipcMain, Tray, Menu, nativeImage, screen } = require('electron');
const { autoUpdater } = require('electron-updater');
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { globalShortcut } = require('electron');

const HOSTED_HOME = 'https://wickedplayer.dev';

let win = null;
let overlay = null;
let backendProc = null;
let tray = null;

/* single instance + wicked:// protocol */
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) { app.quit(); }
app.setAsDefaultProtocolClient('wicked');

/* ---------- bundled backend (runs inside Electron's node runtime) ---------- */
function backendDir() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'backend')
    : path.join(__dirname, '..', 'backend');
}

function backendUp() {
  return new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:5000/api/status', { timeout: 1500 }, (res) => {
      resolve(res.statusCode === 200);
      res.resume();
    });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

async function ensureBackend() {
  if (await backendUp()) return;
  const dir = backendDir();
  const script = path.join(dir, 'server.js');
  if (!fs.existsSync(script)) return;
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  backendProc = spawn(process.execPath, [script], { cwd: dir, env, stdio: 'ignore' });
  backendProc.on('error', () => { backendProc = null; });
  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (await backendUp()) break;
  }
}

app.on('quit', () => {
  try { if (backendProc) backendProc.kill(); } catch {}
});

/* home server: local by default, or a hosted server set via login page / prefs */
function fetchHomeServer() {
  return new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:5000/local/prefs', { timeout: 3000 }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try {
          const prefs = JSON.parse(body);
          if (prefs.homeServer && /^https?:\/\//.test(prefs.homeServer)) return resolve(prefs.homeServer);
        } catch {}
        resolve('https://wickedplayer.dev');
      });
    });
    req.on('timeout', () => { req.destroy(); resolve('https://wickedplayer.dev'); });
    req.on('error', () => resolve('https://wickedplayer.dev'));
  });
}

/* Startup fast path: read the saved home server from disk instead of waiting
   on a local backend HTTP round-trip. Hosted users never need that backend. */
function readHomeServerPref() {
  try {
    const prefs = JSON.parse(fs.readFileSync(path.join(dataDir(), 'local-prefs.json'), 'utf8'));
    const home = prefs && prefs.homeServer;
    if (home && /^https?:\/\//i.test(home)) return String(home).replace(/\/+$/, '');
  } catch {}
  return HOSTED_HOME;
}
function isLocalHome(url) {
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/i.test(String(url || ''));
}

/* ---------- discord rich presence ---------- */
let rpc = null, rpcReady = false, rpcConnecting = false, rpcClientId = null;
let rpcRetryTimer = null, rpcRetryDelay = 5000;
let lastRpcTrack = null;
/* profile-driven presence (pushed by the renderer once logged in) */
let profilePresence = null;
let presenceEnabled = true;
let lastPresenceSignature = '';
let lastTrackKey = '';
let presenceStart = Math.floor(Date.now() / 1000);
function clip(v, max) { return String(v == null ? '' : v).slice(0, max); }
function clearPresence() {
  try { if (rpc && rpcReady) rpc.clearActivity(); } catch {}
  lastPresenceSignature = '';
}
function applyPresenceConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') return;
  profilePresence = cfg;
  presenceEnabled = cfg.enabled !== false;
  if (!presenceEnabled) clearPresence();
  else if (lastRpcTrack) setPresence(lastRpcTrack.track, lastRpcTrack.playing, true);
}

function dataDir() {
  const d = path.join(backendDir(), 'data');
  fs.mkdirSync(d, { recursive: true });
  return d;
}
function getDiscordClientId() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(dataDir(), 'discord-app.json'), 'utf8'));
    if (cfg.clientId) return cfg.clientId;
  } catch {}
  return process.env.DISCORD_CLIENT_ID || null;
}
function scheduleRpcRetry() {
  if (rpcRetryTimer) return;
  rpcRetryTimer = setTimeout(() => {
    rpcRetryTimer = null;
    rpc = null; rpcClientId = null; rpcReady = false; rpcConnecting = false;
    initDiscord();
  }, rpcRetryDelay);
  rpcRetryDelay = Math.min(60000, rpcRetryDelay * 2);
}
function initDiscord() {
  const clientId = getDiscordClientId();
  if (!clientId) return;
  if ((rpc && rpcClientId === clientId) || rpcRetryTimer) return;
  try { if (rpc) { rpc.destroy(); } } catch {}
  rpc = null; rpcReady = false; rpcConnecting = true;
  try {
    const { Client } = require('discord-rpc');
    rpc = new Client({ transport: 'ipc' });
    rpc.on('ready', () => {
      rpcReady = true; rpcConnecting = false; rpcRetryDelay = 5000;
      if (rpcRetryTimer) { clearTimeout(rpcRetryTimer); rpcRetryTimer = null; }
      console.log('[rpc] discord presence ready');
      /* Discord can start after the app, and a login can finish after the
         first track change. Re-send whatever was playing last. */
      if (lastRpcTrack) setPresence(lastRpcTrack.track, lastRpcTrack.playing, true);
    });
    rpc.on('disconnected', () => {
      rpcReady = false; rpcConnecting = false;
      console.log('[rpc] discord disconnected; will retry');
      scheduleRpcRetry();
    });
    rpc.login({ clientId }).catch((e) => {
      rpcReady = false; rpcConnecting = false;
      console.log('[rpc] discord login failed: ' + ((e && e.message) || e));
      try { if (rpc) { rpc.destroy(); } } catch {}
      rpc = null;
      scheduleRpcRetry();
    });
    rpcClientId = clientId;
  } catch (e) {
    rpc = null; rpcReady = false; rpcConnecting = false;
    scheduleRpcRetry();
  }
}
function setPresence(track, playing, force) {
  lastRpcTrack = { track, playing: !!playing };
  if (!presenceEnabled) { clearPresence(); return; }
  if (!rpc || !rpcReady) {
    if (!rpcRetryTimer && !rpcConnecting) initDiscord();
    return;
  }
  const hasTrack = !!(track && (track.name || track.title));
  const name = clip(hasTrack ? (track.name || track.title) : 'Nothing selected', 120);
  const artist = clip((track && track.artist) || '', 120);
  const album = clip((track && track.album) || '', 120);
  const isPlaying = !!playing;
  const prof = profilePresence || {};
  const pos = Math.max(0, Math.floor((track && track.elapsed) || 0));
  const key = name + '|' + artist;
  if (key !== lastTrackKey) {
    lastTrackKey = key;
    presenceStart = Math.floor(Date.now() / 1000) - pos;
  }
  /* The track always wins: Discord must show what is actually playing,
     even when a profile supplies custom presence text or artwork. */
  const customDetails = clip(prof.details || '', 120);
  const customState = clip(prof.state || '', 120);
  const songLine = (isPlaying ? '▶ ' : '⏸ ') + name;
  const details = customDetails
    ? (customDetails.toLowerCase().includes(name.toLowerCase())
        ? customDetails
        : clip(customDetails + '  ·  ' + songLine, 120))
    : songLine;
  const state = artist
    ? clip(artist + '  ·  ' + (customState || 'Wicked Player'), 120)
    : (customState || clip('Wicked Player' + (isPlaying ? '' : '  ·  paused'), 120));
  const asHttps = (u) => String(u || '').replace(/^http:\/\//i, 'https://');
  const safeUrl = (u) => {
    const v = asHttps(u);
    return /^https?:\/\//i.test(v) ? v : '';
  };
  const fallbackIcon = 'https://raw.githubusercontent.com/Tone730/wicked-player/master/electron/icon.png';
  /* The current track's artwork always wins. Profile art is only a fallback. */
  const artUrl = safeUrl(track && track.art) || safeUrl(prof.image) || safeUrl(prof.banner) || fallbackIcon;
  const smallIcon = safeUrl(prof.avatar) || fallbackIcon;
  const activity = {
    type: 2, // Discord activity type 2 = "Listening to"
    details: details,
    state: state,
    startTimestamp: presenceStart,
    largeImageKey: clip(artUrl, 256),
    largeImageText: clip(
      (album ? album + ' · ' : '') + name + (artist ? ' · ' + artist : '') + ' · Wicked Player',
      120
    ),
    smallImageKey: clip(smallIcon, 256),
    smallImageText: isPlaying ? 'Playing in Wicked Player' : 'Paused in Wicked Player',
    instance: false,
  };
  const buttons = [];
  const buttonUrl = clip(prof.buttonUrl || prof.profileUrl || '', 300);
  if (buttonUrl) buttons.push({ label: clip(prof.buttonLabel || 'View profile', 28), url: buttonUrl });
  if (prof.invite) buttons.push({ label: 'Join Discord', url: clip(prof.invite, 300) });
  if (buttons.length) activity.buttons = buttons.slice(0, 2);
  const sig = JSON.stringify(activity);
  if (!force && sig === lastPresenceSignature) return;
  lastPresenceSignature = sig;
  rpc.setActivity(activity).catch(() => {
    rpcReady = false;
    scheduleRpcRetry();
  });
}

/* ---------- system tray player ---------- */
let lastTrayTrack = null;
function trayIconPath() {
  try {
    const dest = path.join(app.getPath('userData'), 'wicked-tray.png');
    if (!fs.existsSync(dest)) fs.copyFileSync(path.join(__dirname, 'icon.png'), dest);
    return dest;
  } catch { return path.join(__dirname, 'icon.png'); }
}
function createTray() {
  if (tray) return;
  try {
    tray = new Tray(trayIconPath());
    tray.setToolTip('Wicked Player');
    const template = [
      { label: 'Show Wicked Player', click: () => { if (win) { win.show(); win.focus(); } } },
      { type: 'separator' },
      { label: 'Play / Pause', click: () => runOverlayCmd({ type: 'toggle' }) },
      { label: 'Next track', click: () => runOverlayCmd({ type: 'next' }) },
      { label: 'Previous track', click: () => runOverlayCmd({ type: 'prev' }) },
      { type: 'separator' },
      { label: 'Mini player', click: () => { try { ipcMain.emit('winctl', {}, 'mini'); } catch {} } },
      { label: 'Floating overlay', click: () => toggleOverlay() },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ];
    try { tray.setContextMenu(Menu.buildFromTemplate(template)); } catch {}
    tray.on('click', () => { if (win) { if (win.isVisible()) win.focus(); else { win.show(); win.focus(); } } });
  } catch (e) { console.error('[tray] init failed', e && e.message); tray = null; }
}
function updateTray(track, playing) {
  if (!tray) return;
  try {
    lastTrayTrack = track || null;
    const name = track && (track.name || track.title) ? (track.name || track.title) : '';
    const artist = track && track.artist ? track.artist : '';
    try { if (process.platform === 'darwin') tray.setTitle(name && playing ? ('\u25B6 ' + name).slice(0, 32) : ''); } catch {}
    tray.setToolTip(name ? (name + (artist ? ' \u2014 ' + artist : '') + (playing ? ' \u25B6' : '')) : 'Wicked Player');
  } catch {}
}

/* ---------- UI location (kept for packaged fallback) ---------- */
function uiDir() {
  if (!app.isPackaged) return path.join(__dirname, '..', 'wicked-frontend', 'dist');
  const candidates = [
    path.join(process.resourcesPath, 'app-ui'),
    path.join(path.dirname(app.getPath('exe')), 'app-ui'),
  ];
  for (const c of candidates) { if (fs.existsSync(path.join(c, 'index.html'))) return c; }
  return candidates[0];
}

/* ---------- main window ---------- */
let uiLoaded = false;

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 860,
    minWidth: 980,
    minHeight: 620,
    backgroundColor: '#07060d',
    autoHideMenuBar: true,
    frame: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0b0912', symbolColor: '#d0cce4', height: 32 },
    title: 'Wicked Player',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  win.on('minimize', () => {
    // normal minimize — the overlay window keeps running on top of everything
    try { if (overlay && overlay.isVisible()) { /* overlay stays */ } } catch {}
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('did-finish-load', () => {
    uiLoaded = true;
    /* The page has just logged in (or out), so the premium status is
       refreshed before the overlay asks for it. */
    refreshOverlayEntitlement().catch(() => {});
    scheduleEntitlementSettle();
  });
  win.on('closed', () => { win = null; });

  const loadHome = (homeUrl) => {
    initDiscord();
    try { win.loadURL(homeUrl + '/'); } catch {}
    setTimeout(() => {
      if (!uiLoaded) { try { shell.openExternal(homeUrl); } catch {} }
    }, 15000);
  };

  const homeUrl = readHomeServerPref();
  /* Hosted mode skips the bundled backend entirely — no 15s startup wait. */
  if (!isLocalHome(homeUrl)) {
    loadHome(homeUrl);
    return;
  }
  ensureBackend().then(() => loadHome(homeUrl));
}

/* ---------- external overlay window (draggable, works over games) ---------- */
const overlayState = require('./overlay-state.js');

let overlaySettings = overlayState.mergeOverlaySettings(null);
let overlayClickThrough = false;

/* ---------- premium entitlement (the server is the authority) ----------
   The premium skins are unlocked by the account, not by the desktop app.
   Only the main window holds the session cookie, so the status is asked
   there (GET /api/premium/status) and the answer is cached on disk.

   Rules that must not change:
   - a lifetime grant keeps working (the server reports premiumUntil = null);
   - a gifted 7/30 day subscription only unlocks the skins while it runs;
   - a failed check keeps the previous answer instead of locking the skins. */
let overlayEntitlement = {
  premium: false,
  known: false,      /* false = the server has not answered yet */
  until: 0,          /* ms timestamp of a timed gift, 0 = permanent/unknown */
  permanent: false,
  checkedAt: 0,
};

function entitlementFile() {
  try { return path.join(app.getPath('userData'), 'overlay-entitlement.json'); }
  catch { return path.join(app.getPath('userData'), 'overlay-entitlement.json'); }
}

function loadOverlayEntitlement() {
  try {
    const raw = JSON.parse(fs.readFileSync(entitlementFile(), 'utf8'));
    if (!raw || typeof raw !== 'object') return;
    const until = Number(raw.until) || 0;
    const permanent = !!raw.permanent;
    /* A timed gift that already expired never unlocks the skins. */
    const expired = !permanent && until > 0 && until <= Date.now();
    overlayEntitlement = {
      premium: !expired && !!raw.premium,
      known: true,
      until: expired ? 0 : until,
      permanent: !expired && permanent,
      checkedAt: Number(raw.checkedAt) || 0,
    };
  } catch {}
}

function saveOverlayEntitlement() {
  try {
    fs.writeFileSync(entitlementFile(), JSON.stringify({
      premium: !!overlayEntitlement.premium,
      until: Number(overlayEntitlement.until) || 0,
      permanent: !!overlayEntitlement.permanent,
      checkedAt: Number(overlayEntitlement.checkedAt) || 0,
    }, null, 2));
  } catch {}
}

/* Runs inside the main window, where the session cookie lives.
   401 means "not logged in", which is a known non-premium answer.
   Anything else falls back to what the page already knows, and an
   unusable fallback reports "unknown" so the last answer is kept. */
const ENTITLEMENT_SCRIPT = `(async () => {
  const fallback = () => {
    try {
      const u = window.__WP_USER;
      if (u && typeof u.premium === 'boolean') {
        return { known: true, premium: !!u.premium, until: 0, permanent: false };
      }
    } catch (e) {}
    return { known: false };
  };
  try {
    const r = await fetch('/api/premium/status', { credentials: 'include' });
    if (r.status === 401) return { known: true, premium: false, until: 0, permanent: false };
    if (!r.ok) return fallback();
    const j = await r.json();
    if (!j || typeof j.premium !== 'boolean') return fallback();
    const until = Number(j.premiumUntil) || 0;
    const permanent = !!j.premium && !until;
    return { known: true, premium: !!j.premium, until: permanent ? 0 : until, permanent: permanent };
  } catch (e) {
    return fallback();
  }
})()`;

/* Only a known answer is applied. An unknown answer keeps the previous
   state so a flaky network never locks a paying account out. */
function applyOverlayEntitlement(next) {
  if (!next || next.known !== true) return false;
  const until = Number(next.until) || 0;
  const permanent = !!next.permanent;
  const expired = !permanent && until > 0 && until <= Date.now();
  overlayEntitlement = {
    premium: !expired && !!next.premium,
    known: true,
    until: expired ? 0 : until,
    permanent: !expired && permanent,
    checkedAt: Date.now(),
  };
  saveOverlayEntitlement();
  /* A premium skin only survives while the account really has premium. */
  const before = overlaySettings.skin;
  overlaySettings = overlayState.mergeOverlaySettings(overlaySettings, {
    premium: overlayEntitlement.premium,
  });
  if (overlaySettings.skin !== before) saveOverlaySettings();
  sendOverlaySettings();
  return true;
}

async function refreshOverlayEntitlement() {
  if (!win || win.isDestroyed()) return false;
  try {
    const r = await win.webContents.executeJavaScript(ENTITLEMENT_SCRIPT, true);
    if (!r || r.known !== true) return false;
    return applyOverlayEntitlement(r);
  } catch {
    return false;
  }
}

/* The login happens inside the page, so the very first check can run before
   the session cookie exists. A short ladder of retries settles the answer
   within seconds instead of leaving the skins locked until the next timer. */
const ENTITLEMENT_SETTLE_DELAYS = [4000, 12000, 30000];
function scheduleEntitlementSettle() {
  for (const delay of ENTITLEMENT_SETTLE_DELAYS) {
    setTimeout(() => { refreshOverlayEntitlement().catch(() => {}); }, delay);
  }
}

function overlaySettingsFile() {
  try { return path.join(app.getPath('userData'), 'overlay-settings.json'); }
  catch { return path.join(app.getPath('userData'), 'overlay-settings.json'); }
}
function loadOverlaySettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(overlaySettingsFile(), 'utf8'));
    /* While the server has not answered yet, a stored premium skin is left
       alone instead of being thrown away. */
    overlaySettings = overlayState.mergeOverlaySettings(
      raw,
      overlayEntitlement.known ? { premium: !!overlayEntitlement.premium } : undefined
    );
  } catch { overlaySettings = overlayState.mergeOverlaySettings(null); }
  /* Older builds stored the position in their own file. */
  try {
    if (!overlaySettings.bounds) {
      const legacy = path.join(app.getPath('userData'), 'overlay-bounds.json');
      if (fs.existsSync(legacy)) {
        const b = JSON.parse(fs.readFileSync(legacy, 'utf8'));
        if (b && typeof b.x === 'number') {
          overlaySettings.bounds = overlayState.mergeOverlaySettings({ bounds: b }).bounds;
        }
      }
    }
  } catch {}
}
function saveOverlaySettings() {
  try { fs.writeFileSync(overlaySettingsFile(), JSON.stringify(overlaySettings, null, 2)); } catch {}
}

function createOverlay() {
  loadOverlaySettings();
  const displays = screen.getAllDisplays();
  const b = overlaySettings.bounds ? overlayState.clampBounds(overlaySettings.bounds, displays) : null;
  const compact = !!overlaySettings.compact;
  overlay = new BrowserWindow({
    width: b ? b.width : (compact ? 360 : 440),
    height: b ? b.height : (compact ? 90 : 190),
    minWidth: 240,
    minHeight: 60,
    maxWidth: 1400,
    maxHeight: 800,
    x: b ? b.x : undefined,
    y: b ? b.y : undefined,
    alwaysOnTop: true,
    frame: false,
    transparent: true,
    skipTaskbar: true,
    resizable: true,
    hasShadow: false,
    show: false,
    title: "Wicked Overlay",
    webPreferences: {
      contextIsolation: true,
      preload: path.join(__dirname, "preload.js"),
      backgroundThrottling: false,
    },
  });
  overlay.setAlwaysOnTop(true, "screen-saver");
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlay.loadFile(path.join(__dirname, "overlay.html"));
  overlay.on("closed", function () { overlay = null; });
  overlay.on("moved", function () { saveOverlayBounds(); });
  overlay.on("resized", function () { saveOverlayBounds(); });
  overlay.webContents.on("did-finish-load", function () { sendOverlaySettings(); });
}

function getSavedBounds() {
  loadOverlaySettings();
  return overlaySettings.bounds;
}

function saveOverlayBounds() {
  if (!overlay || overlay.isDestroyed()) return;
  try {
    overlaySettings.bounds = overlay.getBounds();
    saveOverlaySettings();
  } catch {}
}

function sendOverlaySettings() {
  if (!overlay || overlay.isDestroyed()) return;
  try {
    overlay.webContents.send('overlay:settings', {
      skin: overlaySettings.skin,
      compact: !!overlaySettings.compact,
      volume: overlaySettings.volume,
      clickThrough: !!overlayClickThrough,
      accent: overlaySettings.accent,
      font: overlaySettings.font,
      opacity: overlaySettings.opacity,
      scale: overlaySettings.scale,
      showArt: overlaySettings.showArt,
      customBg: overlaySettings.customBg,
      /* The page locks the premium skins itself, but the main process
         refuses them too, so the renderer is never trusted with that. */
      premium: !!overlayEntitlement.premium,
      premiumKnown: !!overlayEntitlement.known,
      skins: overlayState.OVERLAY_SKIN_DEFS,
      fonts: overlayState.OVERLAY_FONTS,
    });
  } catch {}
}

/* ---------- custom background picture ----------
   The page sends the raw bytes over IPC and the main process writes them
   next to the settings, so the picture survives a restart and the file
   never has to stay where the user picked it from. */
const CUSTOM_BG_MAX_BYTES = 8 * 1024 * 1024;
const CUSTOM_BG_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
};

function customBackgroundFile(ext) {
  try { return path.join(app.getPath('userData'), 'overlay-background.' + ext); }
  catch { return null; }
}

function saveCustomBackground(bytes, type) {
  const ext = CUSTOM_BG_TYPES[String(type || '').toLowerCase()];
  if (!ext) return '';
  let buf = null;
  if (bytes instanceof ArrayBuffer) buf = Buffer.from(new Uint8Array(bytes));
  else if (ArrayBuffer.isView(bytes)) buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  else if (Buffer.isBuffer(bytes)) buf = bytes;
  if (!buf || !buf.length || buf.length > CUSTOM_BG_MAX_BYTES) return '';
  const file = customBackgroundFile(ext);
  if (!file) return '';
  try { fs.writeFileSync(file, buf); } catch { return ''; }
  try { return pathToFileURL(file).href; } catch { return ''; }
}

function saveCustomBackgroundDataUrl(dataUrl) {
  const m = /^data:([^;,]+);base64,(.+)$/i.exec(String(dataUrl || ''));
  if (!m) return '';
  let buf;
  try { buf = Buffer.from(m[2], 'base64'); } catch { return ''; }
  return saveCustomBackground(buf, m[1]);
}

/* Click-through keeps the overlay visible over a game without swallowing the
   game's clicks. The overlay can be clicked again through the hotkey. */
function setOverlayClickThrough(on) {
  overlayClickThrough = !!on;
  if (overlay && !overlay.isDestroyed()) {
    try { overlay.setIgnoreMouseEvents(overlayClickThrough, { forward: true }); } catch {}
  }
  sendOverlaySettings();
}

function showOverlay() {
  if (!overlay || overlay.isDestroyed()) createOverlay();
  if (!overlay) return;
  overlay.show();
  overlay.setAlwaysOnTop(true, "screen-saver");
  overlay.moveTop();
  setOverlayClickThrough(overlayClickThrough);
  sendOverlaySettings();
  pushOverlayState(true).catch(() => {});
  /* Opening the overlay is a good moment to re-check the account: the user
     may have bought premium while the app was running. */
  refreshOverlayEntitlement().catch(() => {});
}

function toggleOverlay() {
  if (overlay && overlay.isVisible()) { overlay.hide(); return; }
  showOverlay();
}

/* ---------- IPC ---------- */
ipcMain.on('presence', (_e, { track, playing }) => { setPresence(track, playing); updateTray(track, playing); });
ipcMain.on('presence:config', (_e, cfg) => applyPresenceConfig(cfg));
ipcMain.on('presence:enabled', (_e, enabled) => {
  presenceEnabled = !!enabled;
  if (!presenceEnabled) clearPresence();
  else if (lastRpcTrack) setPresence(lastRpcTrack.track, lastRpcTrack.playing, true);
});
ipcMain.handle('presence:status', () => ({
  ready: !!rpcReady,
  enabled: presenceEnabled,
  clientId: rpcClientId || getDiscordClientId(),
  configured: !!profilePresence,
  displayName: profilePresence ? profilePresence.displayName || '' : '',
}));

/* ---------- overlay plumbing: main process drives everything ----------
   State is polled straight from the main window's audio element via
   executeJavaScript (works while minimized), and overlay commands are
   executed the same way. No renderer-to-renderer relay, no timers in
   the game's way. */
let stateTimer = null;
let lastPresenceAt = 0;
let lastPresenceArt = '';
let lastOverlaySignature = '';
let lastTraySignature = '';

/* Keep one canonical active-audio lookup for overlay polling and commands.
   The renderer may expose several audio elements, so prefer the app's active
   element and only fall back to the first one for older hosted builds. */
function activeAudioProbe() {
  return (
    typeof window.__wpGetActiveAudio === 'function'
      ? window.__wpGetActiveAudio()
      : null
  ) || document.querySelector('audio');
}

/* A real function is used (instead of a template string) so escapes such as
   \n and regex groups survive verbatim via Function.prototype.toString(). */
function playerStateProbe() {
  const a = activeAudioProbe();
  const bar = document.querySelector(
    'footer, [class*="foobar"], [class*="bar-center"], [class*="player-bar"]'
  );
  const lines = (bar ? (bar.innerText || '') : '')
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => (
      s && s !== '🎁' && !/^\d+(\.\d+)?\s*kbps$/i.test(s) && !/^\d+:\d{2}(:\d{2})?$/.test(s)
    ));

  const normalize = (v) => {
    if (!v) return '';
    let u = String(v).trim();
    if (u.charAt(0) === '/' && u.charAt(1) !== '/') return location.origin + u;
    if (u.indexOf('//') === 0) return 'https:' + u;
    return /^https?:\/\//i.test(u) ? u : '';
  };
  const fromImage = () => {
    const img = document.querySelector(
      'footer img, [class*="foobar"] img, [class*="bar-center"] img, ' +
      '[class*="now-playing"] img, [class*="track-art"] img, ' +
      'img[alt*="cover" i], img[alt*="art" i]'
    );
    return img ? normalize(img.currentSrc || img.src) : '';
  };
  const fromBackground = () => {
    const nodes = document.querySelectorAll(
      '[class*="art"] [style*="background"], [class*="cover"] [style*="background"], [style*="background-image"]'
    );
    for (const el of nodes) {
      const m = /url\(["']?([^"')]+)/.exec(el.style.backgroundImage || '');
      if (m && m[1]) {
        const u = normalize(m[1].replace(/["']+$/, ''));
        if (u) return u;
      }
    }
    return '';
  };
  const fromMeta = () => {
    const m = document.querySelector('meta[property="og:image"], meta[name="twitter:image"]');
    return m ? normalize(m.content) : '';
  };
  const art =
    normalize(window.__WP_PRESENCE_ART || window.__WP_CURRENT_ART || '') ||
    fromImage() || fromBackground() || fromMeta();

  return {
    playing: a ? !a.paused : false,
    title: lines[0] || '',
    artist: lines[1] || '',
    art,
    pos: a ? a.currentTime : 0,
    dur: a ? (a.duration || 0) : 0,
  };
}
const ACTIVE_AUDIO_PROBE_SCRIPT = activeAudioProbe.toString();
const ACTIVE_AUDIO_DRIVER_PREFIX =
  `const activeAudioProbe = ${ACTIVE_AUDIO_PROBE_SCRIPT}; const a = activeAudioProbe();`;
const PLAYER_STATE_SCRIPT = `(() => {
  const activeAudioProbe = ${ACTIVE_AUDIO_PROBE_SCRIPT};
  return (${playerStateProbe.toString()})();
})()`;

function readPlayerState() {
  if (!win || !win.webContents || win.webContents.isDestroyed()) return Promise.resolve(null);
  return win.webContents
    .executeJavaScript(PLAYER_STATE_SCRIPT, false)
    .then((r) => (r && typeof r === 'object' ? r : null))
    .catch(() => null);
}

async function pushOverlayState(force) {
  if (!win) return;
  const st = await readPlayerState();
  if (!st) return;

  /* The overlay UI only renders a state that carries `ok` and `hasTrack`, so
     the raw probe result is normalized before it is sent. */
  const overlayStateObj = overlayState.sanitizePlayerState(st);

  /* The overlay only needs a redraw when something visible changes. A forced
     push is used when the overlay opens: while it was hidden the signature
     kept changing, so a normal push would be swallowed and the overlay would
     show an empty panel. */
  const overlaySig = [overlayStateObj.title, overlayStateObj.artist, overlayStateObj.art, overlayStateObj.playing, Math.floor(overlayStateObj.pos)].join('|');
  if (force || overlaySig !== lastOverlaySignature) {
    lastOverlaySignature = overlaySig;
    if (overlay && overlay.isVisible()) {
      try { overlay.webContents.send('overlay:state', overlayStateObj); } catch {}
    }
  }

  if (!st.title) return;
  /* Art can arrive after the track starts. Push it immediately when it does. */
  const artArrived = !!st.art && st.art !== lastPresenceArt;
  if (artArrived) lastPresenceArt = st.art;
  if (Date.now() - lastPresenceAt > 1000 || artArrived) {
    lastPresenceAt = Date.now();
    setPresence(
      { name: st.title, artist: st.artist, album: '', art: st.art, elapsed: st.pos },
      st.playing
    );
    const traySig = st.title + '|' + st.artist + '|' + st.playing;
    if (traySig !== lastTraySignature) {
      lastTraySignature = traySig;
      updateTray({ name: st.title, artist: st.artist }, st.playing);
    }
  }
}

function startStateTimer() {
  if (stateTimer) return;
  stateTimer = setInterval(() => { pushOverlayState().catch(() => {}); }, 1000);
}

function execDriver(js) {
  if (!win) return;
  win.webContents.executeJavaScript(js, false).catch(() => {});
}

function runOverlayCmd(cmd) {
  const c = String(cmd.type || '');
  if (c === 'toggle') {
    execDriver(
      `(() => { ${ACTIVE_AUDIO_DRIVER_PREFIX}
        if (a) { if (a.paused) a.play().catch(()=>{}); else { window.__wpBumpUserPauseSeq?.(); a.pause(); } }
        else { const bs=[...document.querySelectorAll('button')];
               const pl=bs.find(b=>/^\s*(play|pause)\s*$/i.test(b.getAttribute('aria-label')||b.title||b.textContent||''));
               if(pl) pl.click(); } })()`
    );
  } else if (c === 'play') {
    execDriver(`(() => { ${ACTIVE_AUDIO_DRIVER_PREFIX} if(a) a.play().catch(()=>{}); })()`);
  } else if (c === 'pause') {
    execDriver(`(() => { ${ACTIVE_AUDIO_DRIVER_PREFIX} if(a) { window.__wpBumpUserPauseSeq?.(); a.pause(); } })()`);
  } else if (c === 'next') {
    execDriver(`(() => { const b=[...document.querySelectorAll('button')].find(x=>(x.title||'')==='Next'); if(b) b.click(); })()`);
  } else if (c === 'prev') {
    execDriver(`(() => { const b=[...document.querySelectorAll('button')].find(x=>(x.title||'')==='Previous'); if(b) b.click(); })()`);
  } else if (c === 'seek') {
    const v = Number(cmd.value || 0);
    execDriver(`(() => { ${ACTIVE_AUDIO_DRIVER_PREFIX} if(a) a.currentTime=${v}; })()`);
  } else if (c === 'volume') {
    const v = Math.min(1, Math.max(0, Number(cmd.value)));
    overlaySettings.volume = v;
    saveOverlaySettings();
    execDriver(`(() => { ${ACTIVE_AUDIO_DRIVER_PREFIX} if(a) a.volume=${v}; })()`);
  } else if (c === 'like') {
    execDriver(`(() => { const b=[...document.querySelectorAll('button')].find(x=>(x.title||'')==='Like' || (x.getAttribute&&x.getAttribute('aria-label')||'').toLowerCase()==='like');
      if(b) b.click(); })()`);
  } else if (c === 'ui') {
    /* The overlay page is not trusted with the settings: every value is
       re-validated here, and a premium skin is refused unless the account
       really has premium. */
    if (typeof cmd.skin === 'string') overlaySettings.skin = cmd.skin;
    if (typeof cmd.compact === 'boolean') overlaySettings.compact = cmd.compact;
    if (typeof cmd.accent === 'string') overlaySettings.accent = cmd.accent;
    if (typeof cmd.font === 'string') overlaySettings.font = cmd.font;
    if (typeof cmd.opacity === 'number') overlaySettings.opacity = cmd.opacity;
    if (typeof cmd.scale === 'number') overlaySettings.scale = cmd.scale;
    if (typeof cmd.showArt === 'boolean') overlaySettings.showArt = cmd.showArt;
    if (typeof cmd.customBg === 'string') overlaySettings.customBg = cmd.customBg;
    if (cmd.customBgBytes) {
      const url = saveCustomBackground(cmd.customBgBytes, cmd.customBgType);
      if (url) overlaySettings.customBg = url;
    }
    if (cmd.customBgData) {
      const url = saveCustomBackgroundDataUrl(cmd.customBgData);
      if (url) overlaySettings.customBg = url;
    }
    overlaySettings = overlayState.mergeOverlaySettings(
      overlaySettings,
      overlayEntitlement.known ? { premium: !!overlayEntitlement.premium } : undefined
    );
    saveOverlaySettings();
    sendOverlaySettings();
  } else if (c === 'click-through') {
    setOverlayClickThrough(cmd.value === undefined ? !overlayClickThrough : !!cmd.value);
  } else if (c === 'close-overlay') {
    toggleOverlay();
  }
}

ipcMain.on('overlay:cmd', (_e, cmd) => { runOverlayCmd(cmd); });
ipcMain.on('overlay:ready', () => { startStateTimer(); sendOverlaySettings(); pushOverlayState(true).catch(() => {}); });
ipcMain.handle('overlay:ping', () => true);

ipcMain.on('winctl', (_e, action) => {
  if (action === 'overlay') { toggleOverlay(); return; }
  if (!win) return;
  try {
    if (action === 'min') { win.__allowMin = true; win.minimize(); win.__allowMin = false; }
    else if (action === 'max') { win.isMaximized() ? win.unmaximize() : win.maximize(); }
    else if (action === 'close') win.close();
    else if (action === 'mini') {
      if (!win.__mini) {
        win.__prevBounds = win.getBounds();
        win.setSize(420, 190);
        win.setMinimumSize(300, 140);
        win.setAlwaysOnTop(true, 'screen-saver');
        win.__mini = true;
        win.webContents.send('minimode', true);
      } else {
        win.setAlwaysOnTop(false);
        win.setMinimumSize(980, 620);
        if (win.__prevBounds) win.setBounds(win.__prevBounds);
        win.__mini = false;
        win.webContents.send('minimode', false);
      }
    }
  } catch {}
});

ipcMain.handle('updates:check', () => {
  if (!app.isPackaged) return 'dev';
  autoUpdater.checkForUpdates().catch(() => {});
  return 'checking';
});
ipcMain.handle('updates:install', () => {
  try { autoUpdater.quitAndInstall(false, true); } catch {}
});

/* ---------- lifecycle ---------- */
app.whenReady().then(() => {
  loadOverlayEntitlement();
  loadOverlaySettings();
  createWindow();
  createTray();
  startStateTimer();
  setupUpdater();
  registerHotkeys();
  /* The entitlement is re-checked every 10 minutes, so a gifted premium
     that expires while the app is open locks the skins again on time. */
  setInterval(() => { refreshOverlayEntitlement().catch(() => {}); }, 10 * 60 * 1000);
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
app.on('will-quit', () => { try { globalShortcut.unregisterAll(); } catch {} });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });

/* ---------- updater ---------- */
function sendUpdate(channel, payload) {
  try { win?.webContents.send('updater', { channel, payload }); } catch {}
}
function setupUpdater() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => sendUpdate('checking'));
  autoUpdater.on('update-available', (info) => sendUpdate('available', { version: info.version }));
  autoUpdater.on('update-not-available', () => sendUpdate('not-available'));
  autoUpdater.on('download-progress', (p) => sendUpdate('progress', { percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => sendUpdate('downloaded', { version: info.version }));
  autoUpdater.on('error', (e) => sendUpdate('error', { message: String(e && e.message || e).slice(0, 160) }));
  const check = () => { autoUpdater.checkForUpdates().catch(() => {}); };
  setTimeout(check, 10000);
  setInterval(check, 6 * 60 * 60 * 1000);
}

/* ---------- global hotkeys ---------- */
function registerHotkeys() {
  const map = {
    'CommandOrControl+Alt+Right': 'next',
    'CommandOrControl+Alt+Left': 'prev',
    'CommandOrControl+Alt+Space': 'toggle',
    'CommandOrControl+Alt+O': 'overlay',
    'CommandOrControl+Alt+P': 'click-through',
    // native OS media keys — routed to the renderer's onHotkey handler
    'MediaPlayPause': 'toggle',
    'MediaTrackNext': 'next',
    'MediaTrackPrevious': 'prev',
    'MediaStop': 'pause',
  };
  for (const [accel, action] of Object.entries(map)) {
    try {
      globalShortcut.register(accel, () => {
        if (action === 'overlay') { toggleOverlay(); return; }
        if (action === 'click-through') { setOverlayClickThrough(!overlayClickThrough); return; }
        if (action === 'pause') { runOverlayCmd({ type: 'pause' }); return; }
        try { win?.webContents.send('hotkey', action); } catch {}
      });
    } catch { /* some accelerators are unavailable on some platforms */ }
  }
}