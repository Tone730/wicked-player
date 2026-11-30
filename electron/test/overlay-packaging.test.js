'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const electronDir = path.join(__dirname, '..');
const builder = fs.readFileSync(path.join(electronDir, 'electron-builder.yml'), 'utf8').replace(/\r\n/g, '\n');
const mainSource = fs.readFileSync(path.join(electronDir, 'main.js'), 'utf8').replace(/\r\n/g, '\n');
const overlayHtml = fs.readFileSync(path.join(electronDir, 'overlay.html'), 'utf8').replace(/\r\n/g, '\n');
const preloadSource = fs.readFileSync(path.join(electronDir, 'preload.js'), 'utf8').replace(/\r\n/g, '\n');
const registrySource = fs.readFileSync(path.join(electronDir, 'overlay-state.js'), 'utf8').replace(/\r\n/g, '\n');
const registry = require('../overlay-state.js');

function section(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `missing section start: ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `missing section end: ${end}`);
  return source.slice(from, to);
}

test('the overlay page and its helpers ship with the installer', () => {
  const files = section(builder, 'files:', 'extraResources:');
  /* Without these the overlay window is created but stays blank. */
  assert.match(files, /- overlay\.html/);
  assert.match(files, /- overlay-state\.js/);
  /* The broken manager that loaded a hosted URL is gone. */
  assert.doesNotMatch(builder, /overlay-window\.js/);
});

test('the overlay window is named, not "overlay.html"', () => {
  /* Without a title the window shows up as "overlay.html" in the task switcher
     and the accessibility tree, which reads like a broken build. */
  assert.match(overlayHtml, /<title>Wicked Overlay<\/title>/);
  assert.match(mainSource, /title: "Wicked Overlay"/);
});

test('the overlay window loads the local page, not a hosted URL', () => {
  const create = section(mainSource, 'function createOverlay()', 'function getSavedBounds()');
  assert.match(create, /overlay\.loadFile\(path\.join\(__dirname, "overlay\.html"\)\)/);
  /* A hosted URL breaks the overlay for every desktop user. */
  assert.doesNotMatch(mainSource, /localhost:5000\/\?wpoverlay=1/);
  assert.doesNotMatch(mainSource, /wpoverlay=1/);
});

test('the overlay stays on top of full-screen games and can ignore the mouse', () => {
  const create = section(mainSource, 'function createOverlay()', 'function getSavedBounds()');
  assert.match(create, /alwaysOnTop: true/);
  assert.match(create, /setVisibleOnAllWorkspaces\(true, \{ visibleOnFullScreen: true \}\)/);
  assert.match(create, /setAlwaysOnTop\(true, "screen-saver"\)/);
  assert.match(create, /skipTaskbar: true/);
  /* Click-through keeps the game playable while the overlay is visible. */
  assert.match(mainSource, /function setOverlayClickThrough\(on\)/);
  assert.match(mainSource, /setIgnoreMouseEvents\(overlayClickThrough, \{ forward: true \}\)/);
});

test('the overlay keeps its position, skin and volume between launches', () => {
  assert.match(mainSource, /function loadOverlaySettings\(\)/);
  assert.match(mainSource, /function saveOverlaySettings\(\)/);
  assert.match(mainSource, /overlay-settings\.json/);
  assert.match(mainSource, /clampBounds\(overlaySettings\.bounds, displays\)/);
  /* The settings are pushed to the overlay page. */
  assert.match(mainSource, /overlay\.webContents\.send\('overlay:settings'/);
});

test('the overlay state that reaches the page is normalized', () => {
  const push = section(mainSource, 'async function pushOverlayState(', 'if (!st.title) return;');
  assert.match(push, /sanitizePlayerState\(st\)/);
  assert.match(push, /overlay:state/);
  /* The page needs `ok` and `hasTrack`, which the raw probe does not carry. */
  assert.match(push, /hasTrack/);
  /* The overlay is pushed again when it opens: while it was hidden the
     signature kept changing, so a normal push would be swallowed. */
  assert.match(push, /if \(force \|\| overlaySig !== lastOverlaySignature\)/);
  assert.match(mainSource, /pushOverlayState\(true\)/);
});

test('the overlay page applies its skin to the right element', () => {
  /* The skin rules are written as ".skin-x #root", so the class belongs on an
     ancestor of #root. */
  const apply = section(overlayHtml, 'function applySkin(name)', 'function applyCompact(c)');
  assert.match(apply, /document\.body\.classList\.add\(skin\)/);
  assert.doesNotMatch(apply, /root\.className = .*skin-/);
  /* A missing root must not throw. */
  assert.match(apply, /if \(!root\) return;/);
});

test('the overlay page can be opened and closed without the main window', () => {
  /* The overlay is a separate window: hiding the main window must not close it. */
  assert.match(mainSource, /function toggleOverlay\(\)/);
  assert.match(mainSource, /overlay\.hide\(\)/);
  assert.match(mainSource, /showOverlay\(\)/);
  /* The global hotkey reopens it while a game has focus. */
  assert.match(mainSource, /'CommandOrControl\+Alt\+O': 'overlay'/);
  assert.match(mainSource, /'CommandOrControl\+Alt\+P': 'click-through'/);
});

test('the overlay page is wired to the preload bridge', () => {
  assert.match(preloadSource, /onOverlayState/);
  assert.match(preloadSource, /onOverlaySettings/);
  assert.match(preloadSource, /overlayCmd/);
  assert.match(preloadSource, /winctl/);
  assert.match(overlayHtml, /wu\.onOverlayState\(/);
  assert.match(overlayHtml, /wu\.onOverlaySettings\(/);
  assert.match(overlayHtml, /wu\.overlayCmd\(/);
  assert.match(overlayHtml, /wu\.winctl\('overlay'\)/);
});

/* ---------- the skin library ---------- */

test('every registered skin has a style block in the overlay page', () => {
  /* A skin without CSS would render as an unstyled box. */
  for (const skin of registry.OVERLAY_SKINS) {
    assert.ok(
      overlayHtml.includes('.skin-' + skin + '{') || overlayHtml.includes('.skin-' + skin + ' '),
      'no style block for the skin: ' + skin
    );
  }
});

test('the overlay page and the app share one skin registry', () => {
  /* Two registries would drift: the page would offer a skin the main
     process refuses, or the other way round. */
  assert.match(overlayHtml, /<script src="overlay-state\.js"><\/script>/);
  assert.match(overlayHtml, /window\.WPOverlay/);
  assert.match(registrySource, /window\.WPOverlay\s*=/);
  assert.match(mainSource, /require\('\.\/overlay-state\.js'\)/);
  /* The page must not carry its own copy of the skin list. */
  assert.doesNotMatch(overlayHtml, /id:\s*'winamp3'/);
});

test('premium skins are locked for accounts without premium', () => {
  /* The page locks them ... */
  const build = section(overlayHtml, 'function buildSkinSelect()', 'function fmt(sec)');
  assert.match(build, /s\.premium && S\.premiumKnown && !S\.premium/);
  assert.match(build, /o\.disabled = locked/);
  /* ... and the main process refuses them, so the renderer is not trusted. */
  const ui = section(mainSource, "} else if (c === 'ui') {", "} else if (c === 'click-through')");
  assert.match(ui, /mergeOverlaySettings\(/);
  assert.match(ui, /overlayEntitlement\.known \? \{ premium: !!overlayEntitlement\.premium \} : undefined/);
});

test('the premium entitlement comes from the server and survives a hiccup', () => {
  assert.match(mainSource, /\/api\/premium\/status/);
  assert.match(mainSource, /credentials:\s*'include'/);
  /* A failed check keeps the previous answer instead of locking the skins. */
  assert.match(mainSource, /if \(!next \|\| next\.known !== true\) return false;/);
  /* The answer is cached so an offline start still shows the right locks. */
  assert.match(mainSource, /overlay-entitlement\.json/);
  /* A timed gift that expired never unlocks the skins. */
  assert.match(mainSource, /expired = !permanent && until > 0 && until <= Date\.now\(\)/);
  /* The check runs on load, when the overlay opens and on a timer. */
  assert.match(mainSource, /refreshOverlayEntitlement\(\)/);
  assert.match(mainSource, /10 \* 60 \* 1000/);
});

test('the overlay stays cheap: no animation loop and nothing fetched', () => {
  /* The overlay floats over a game, so it must not cost frames. */
  assert.doesNotMatch(overlayHtml, /requestAnimationFrame/);
  assert.doesNotMatch(overlayHtml, /@keyframes/);
  assert.doesNotMatch(overlayHtml, /animation\s*:/);
  assert.doesNotMatch(overlayHtml, /@import/);
  /* No stylesheet, font or picture is fetched from the network. */
  assert.doesNotMatch(overlayHtml, /<link[^>]+stylesheet/i);
  assert.doesNotMatch(overlayHtml, /https?:\/\/[^"'\s]*\.(?:css|woff2?|ttf|png|jpe?g|gif|webp)/i);
  /* Exactly one timer: the "is the player still there" check. */
  const timers = overlayHtml.match(/setInterval\(/g) || [];
  assert.strictEqual(timers.length, 1, 'the overlay page must use exactly one setInterval');
  assert.doesNotMatch(overlayHtml, /setTimeout\(/);
});

test('the custom background is a local file that the main process writes', () => {
  /* The page only picks the file; the bytes are written by the main
     process so the picture survives a restart. */
  assert.match(overlayHtml, /customBgBytes/);
  assert.match(overlayHtml, /customBgType/);
  assert.match(mainSource, /function saveCustomBackground\(/);
  assert.match(mainSource, /pathToFileURL/);
  assert.match(mainSource, /overlay-background\./);
  /* A remote background is never accepted. */
  assert.match(registrySource, /\^file:\\\/\\\//);
  /* The size is capped so a huge picture cannot fill the disk. */
  assert.match(mainSource, /CUSTOM_BG_MAX_BYTES/);
});

test('the overlay settings survive a restart', () => {
  assert.match(mainSource, /overlay-settings\.json/);
  for (const key of ['accent', 'font', 'opacity', 'scale', 'showArt', 'customBg']) {
    assert.match(mainSource, new RegExp('overlaySettings\\.' + key));
  }
});
