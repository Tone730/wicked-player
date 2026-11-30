'use strict';
const test = require('node:test');
const assert = require('node:assert');
const {
  clampBounds, sanitizePlayerState, formatTime, mergeOverlaySettings,
  OVERLAY_SKINS, OVERLAY_SKIN_DEFS, OVERLAY_FREE_SKINS, OVERLAY_PREMIUM_SKINS,
  OVERLAY_FONTS, isKnownSkin, isPremiumSkin, skinDef, fontStack,
} = require('../overlay-state.js');

const DISPLAYS = [
  { workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
  { workArea: { x: 1920, y: 0, width: 1920, height: 1040 } },
];

test('clampBounds keeps an on-screen window untouched', () => {
  const b = clampBounds({ x: 100, y: 100, width: 440, height: 190 }, DISPLAYS);
  assert.deepStrictEqual(b, { x: 100, y: 100, width: 440, height: 190 });
});

test('clampBounds pulls an off-screen window back (monitor unplugged)', () => {
  const b = clampBounds({ x: 5000, y: 5000, width: 440, height: 190 }, DISPLAYS);
  assert.ok(b.x + b.width <= 1920 + 1920);
  assert.ok(b.y + b.height <= 1040);
  assert.ok(b.x >= 0 && b.y >= 0);
});

test('clampBounds handles negative coords', () => {
  const b = clampBounds({ x: -900, y: -50, width: 440, height: 190 }, DISPLAYS);
  assert.strictEqual(b.x, 0);
  assert.strictEqual(b.y, 0);
});

test('clampBounds enforces minimum size', () => {
  const b = clampBounds({ x: 10, y: 10, width: 10, height: 10 }, DISPLAYS);
  assert.ok(b.width >= 200);
  assert.ok(b.height >= 100);
});

test('clampBounds returns null for null input', () => {
  assert.strictEqual(clampBounds(null, DISPLAYS), null);
});

test('sanitizePlayerState normalizes good state', () => {
  const s = sanitizePlayerState({ playing: true, title: 'Song', artist: 'Artist', art: 'https://x/a.jpg', pos: 12.7, dur: 200 });
  assert.strictEqual(s.ok, true);
  assert.strictEqual(s.hasTrack, true);
  assert.strictEqual(s.playing, true);
  assert.strictEqual(s.pos, 12.7);
  assert.strictEqual(s.dur, 200);
});

test('sanitizePlayerState handles garbage without throwing', () => {
  for (const bad of [null, undefined, 42, 'nope', {}, { title: 123, dur: 'abc', pos: -5 }]) {
    const s = sanitizePlayerState(bad);
    assert.strictEqual(typeof s.ok, 'boolean');
    assert.strictEqual(s.hasTrack, typeof bad === 'object' && bad !== null && !!bad.title);
  }
});

test('sanitizePlayerState marks no-track when title empty', () => {
  const s = sanitizePlayerState({ playing: true, title: '', artist: 'x' });
  assert.strictEqual(s.hasTrack, false);
  assert.strictEqual(s.playing, true);
});

test('sanitizePlayerState treats a placeholder title as no-track', () => {
  /* A few players show a dash instead of an empty title. The overlay must
     not display "—" as if it were the song name. */
  for (const t of ['', 'nothing playing', '-', '—', 'Unknown']) {
    assert.strictEqual(sanitizePlayerState({ title: t }).hasTrack, false, t);
  }
  assert.strictEqual(sanitizePlayerState({ title: 'Real Song' }).hasTrack, true);
});

test('sanitizePlayerState rejects non-http art urls', () => {
  const s = sanitizePlayerState({ title: 'x', art: 'file:///C:/evil.exe' });
  assert.strictEqual(s.art, null);
});

test('formatTime formats mm:ss and h:mm:ss', () => {
  assert.strictEqual(formatTime(0), '0:00');
  assert.strictEqual(formatTime(65), '1:05');
  assert.strictEqual(formatTime(3725), '1:02:05');
});

test('mergeOverlaySettings fills defaults and sanitizes', () => {
  const m = mergeOverlaySettings(undefined);
  assert.strictEqual(m.skin, 'winamp');
  assert.strictEqual(m.compact, false);
  assert.strictEqual(m.volume, 0.8);
  assert.strictEqual(m.bounds, null);
  const m2 = mergeOverlaySettings({ skin: 'xbox', compact: true, volume: 5, bounds: { x: 1, y: 2, width: 400, height: 160 } });
  assert.strictEqual(m2.skin, 'xbox');
  assert.strictEqual(m2.compact, true);
  assert.strictEqual(m2.volume, 1);
  assert.strictEqual(m2.bounds.width, 400);
});

test('mergeOverlaySettings rejects an unknown skin', () => {
  /* A broken settings file must not leave the overlay unstyled. */
  assert.strictEqual(mergeOverlaySettings({ skin: 'neon-hacker' }).skin, 'winamp');
  assert.strictEqual(mergeOverlaySettings({ skin: 42 }).skin, 'winamp');
  for (const skin of OVERLAY_SKINS) {
    assert.strictEqual(mergeOverlaySettings({ skin: skin }).skin, skin);
  }
});

/* ---------- the skin registry ---------- */

test('the skin registry is complete and consistent', () => {
  assert.ok(OVERLAY_SKINS.length >= 20, 'the library should be much bigger than 7 skins');
  assert.strictEqual(new Set(OVERLAY_SKINS).size, OVERLAY_SKINS.length, 'no duplicate ids');
  for (const def of OVERLAY_SKIN_DEFS) {
    assert.ok(def.id && /^[a-z0-9-]+$/.test(def.id), 'bad id: ' + def.id);
    assert.ok(def.label, 'missing label: ' + def.id);
    assert.strictEqual(typeof def.premium, 'boolean', 'missing premium flag: ' + def.id);
    assert.ok(def.group, 'missing group: ' + def.id);
  }
  assert.strictEqual(
    OVERLAY_FREE_SKINS.length + OVERLAY_PREMIUM_SKINS.length,
    OVERLAY_SKINS.length,
    'every skin is either free or premium'
  );
  /* The skins that shipped before the paywall stay free for everybody. */
  for (const legacy of ['small', 'minimal', 'winamp', 'xbox', 'wmp', 'ipod', 'alien']) {
    assert.ok(OVERLAY_FREE_SKINS.includes(legacy), legacy + ' must stay free');
  }
  /* The stock overlay is the default. */
  assert.strictEqual(mergeOverlaySettings(null).skin, 'winamp');
});

test('isKnownSkin / isPremiumSkin / skinDef agree with the registry', () => {
  for (const id of OVERLAY_SKINS) {
    assert.strictEqual(isKnownSkin(id), true);
    assert.strictEqual(isPremiumSkin(id), OVERLAY_PREMIUM_SKINS.includes(id));
    const def = skinDef(id);
    assert.ok(def);
    assert.strictEqual(def.id, id);
  }
  assert.strictEqual(isKnownSkin('nope'), false);
  assert.strictEqual(isKnownSkin(null), false);
  assert.strictEqual(isPremiumSkin('nope'), false);
  assert.strictEqual(skinDef('nope'), null);
});

/* ---------- premium gating ---------- */

test('a premium skin is dropped when the account has no premium', () => {
  const premiumSkin = OVERLAY_PREMIUM_SKINS[0];
  assert.ok(premiumSkin, 'there must be premium skins');
  const locked = mergeOverlaySettings({ skin: premiumSkin }, { premium: false });
  assert.strictEqual(locked.skin, 'winamp');
  /* A free skin is untouched. */
  const free = mergeOverlaySettings({ skin: 'neon' }, { premium: false });
  assert.strictEqual(free.skin, 'neon');
});

test('a premium skin survives for a premium account', () => {
  for (const skin of OVERLAY_PREMIUM_SKINS) {
    assert.strictEqual(mergeOverlaySettings({ skin }, { premium: true }).skin, skin);
  }
});

test('a premium skin is kept while the entitlement is still unknown', () => {
  /* Before the server answers, the stored skin must not be thrown away —
     otherwise a paying user loses the skin on every app start. */
  const premiumSkin = OVERLAY_PREMIUM_SKINS[0];
  assert.strictEqual(mergeOverlaySettings({ skin: premiumSkin }).skin, premiumSkin);
  assert.strictEqual(mergeOverlaySettings({ skin: premiumSkin }, {}).skin, premiumSkin);
  assert.strictEqual(mergeOverlaySettings({ skin: premiumSkin }, { premium: undefined }).skin, premiumSkin);
});

/* ---------- theme options ---------- */

test('mergeOverlaySettings sanitizes the theme options', () => {
  const m = mergeOverlaySettings({
    accent: '#FF8800', font: 'mono', opacity: 0.6, scale: 1.2, showArt: false,
  });
  assert.strictEqual(m.accent, '#ff8800');
  assert.strictEqual(m.font, 'mono');
  assert.strictEqual(m.opacity, 0.6);
  assert.strictEqual(m.scale, 1.2);
  assert.strictEqual(m.showArt, false);

  /* Broken values fall back to the defaults instead of breaking the page. */
  const bad = mergeOverlaySettings({
    accent: 'red', font: 'comic', opacity: 9, scale: -3, showArt: 'yes', customBg: 'https://evil.test/x.png',
  });
  assert.strictEqual(bad.accent, '');
  assert.strictEqual(bad.font, 'sans');
  assert.strictEqual(bad.opacity, 1);
  assert.strictEqual(bad.scale, 0.8);
  assert.strictEqual(bad.showArt, true);
  /* A remote background is refused: only a local file is allowed. */
  assert.strictEqual(bad.customBg, '');

  const clamped = mergeOverlaySettings({ opacity: 0.1, scale: 9 });
  assert.strictEqual(clamped.opacity, 0.35);
  assert.strictEqual(clamped.scale, 1.4);
});

test('the font presets only use fonts that exist on the machine', () => {
  assert.ok(OVERLAY_FONTS.length >= 3);
  for (const f of OVERLAY_FONTS) {
    assert.ok(f.id && f.label && f.stack);
    /* No webfonts: the overlay must not wait on the network. */
    assert.doesNotMatch(f.stack, /url\(|@import|https?:/i);
  }
  assert.strictEqual(fontStack('mono'), OVERLAY_FONTS.find((f) => f.id === 'mono').stack);
  /* An unknown font falls back instead of rendering in Times New Roman. */
  assert.strictEqual(fontStack('comic'), OVERLAY_FONTS[0].stack);
  assert.strictEqual(fontStack(undefined), OVERLAY_FONTS[0].stack);
});