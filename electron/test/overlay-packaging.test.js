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
