'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dist = path.join(__dirname, '..', 'dist');
const enhance = fs.readFileSync(path.join(dist, 'enhance.js'), 'utf8');
const bundle = fs.readFileSync(path.join(dist, 'assets', 'index-2kADS7Vh-p4.js'), 'utf8');

test('the bundled music-video button is replaced by the synced panel', () => {
  /* The app opens a plain YouTube iframe that always starts at 0. */
  assert.match(bundle, /title:"Music video"/);
  assert.match(bundle, /youtube\.com\/embed\/\$\{to\}\?autoplay=1&mute=1/);

  /* The bundled button is hidden and its panel can never be shown. */
  assert.match(enhance, /footer button\[title="Music video"\]\{display:none!important\}/);
  assert.match(enhance, /\.video-panel\{display:none!important\}/);

  /* A click on it is redirected to the synced panel. */
  assert.match(enhance, /function neutralizeBundleVideoButton\(\)/);
  assert.match(enhance, /toggleVideoPanel\(\);/);

  /* The synced panel exists and follows the audio position. */
  assert.match(enhance, /function syncVideoFromAudio\(force\)/);
  assert.match(enhance, /wpVideoSeek\(a\.currentTime \|\| 0\)/);
  assert.match(enhance, /function applyVideoId\(id, autoplay\)/);
  assert.match(enhance, /cueVideoById\(\{ videoId: id, startSeconds: start \}\)/);
});

test('the lyrics pane survives a track change and is reachable from the footer', () => {
  /* The app closes the read-along pane on every play. */
  assert.match(bundle, /qn\(!1\)/);

  assert.match(enhance, /function syncLyricsPane\(\)/);
  assert.match(enhance, /lyricsState\.userClosed/);
  assert.match(enhance, /button\[title="Lyrics read-along"\]/);
  assert.match(enhance, /section\.lyrics/);
  /* A footer button makes the lyrics discoverable. */
  assert.match(enhance, /id = 'wpLyricsBtn'/);
  assert.match(enhance, /btn\.title = 'Lyrics'/);
});

test('the soundboard can record the music that is playing', () => {
  assert.match(enhance, /function toggleMusicCapture\(\)/);
  /* The capture taps the player's master output, not the microphone. */
  assert.match(enhance, /const master = window\.__wpMaster/);
  assert.match(enhance, /master\.connect\(dest\)/);
  assert.match(enhance, /createMediaStreamDestination\(\)/);
  assert.match(enhance, /new MediaRecorder\(dest\.stream/);
  /* The clip is saved through the app's own upload path. */
  assert.match(enhance, /\.soundboard input\[type="file"\]\[accept="audio\/\*"\]/);
  assert.match(enhance, /input\.dispatchEvent\(new Event\('change', \{ bubbles: true \}\)\)/);
  assert.match(enhance, /fetch\('\/upload'/);
  /* A capture that runs forever would exceed the upload limit. */
  assert.match(enhance, /const CAP_MAX_MS = 30000/);
  /* The recorder reports "audio/webm;codecs=opus". The parameters are dropped
     so the data URL stays a plain "data:audio/webm;base64,...". */
  assert.match(enhance, /split\(';\'\)\[0\]\.trim\(\)/);
});

test('profile tags and animated banners are actually rendered', () => {
  /* The app renders the tag but never the animation class. */
  assert.match(bundle, /className:"prof-tag"/);
  assert.doesNotMatch(bundle, /prof-tag[^\n]{0,80}t-/);

  assert.match(enhance, /function decorateProfileCards\(\)/);
  assert.match(enhance, /function tagAnimationClass\(anim\)/);
  assert.match(enhance, /'t-' \+ a/);
  /* Another listener's tag is rendered on their card. */
  assert.match(enhance, /\.person/);
  assert.match(enhance, /b\.querySelector\('\.prof-tag'\)/);
  /* And their banner animates too. */
  assert.match(enhance, /banner\.classList\.add\('anim'\)/);
  assert.match(enhance, /\.p-banner\.anim\{/);
});
