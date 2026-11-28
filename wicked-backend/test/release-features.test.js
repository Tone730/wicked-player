'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const backendDir = path.join(__dirname, '..');
const serverSource = fs.readFileSync(path.join(backendDir, 'server.js'), 'utf8').replace(/\r\n/g, '\n');
const authSource = fs.readFileSync(path.join(backendDir, 'auth.js'), 'utf8').replace(/\r\n/g, '\n');
const communitySource = fs.readFileSync(path.join(backendDir, 'community.js'), 'utf8').replace(/\r\n/g, '\n');
const adminSource = fs.readFileSync(path.join(backendDir, 'public', 'admin.html'), 'utf8').replace(/\r\n/g, '\n');

function section(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `missing section start: ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `missing section end: ${end}`);
  return source.slice(from, to);
}

/* ---------------- lyrics ---------------- */

test('lyrics are cached and a miss is remembered for a shorter time', () => {
  const route = section(serverSource, "app.get('/lyrics'", '/* ============================================================\n   AUDIO RESOLVER');
  assert.match(route, /lyricsCache\.get\(key\)/);
  assert.match(route, /cached: true/);
  assert.match(route, /LYRICS_CACHE_TTL_MS/);
  assert.match(route, /LYRICS_MISS_TTL_MS/);
  /* A miss must be retried sooner than a hit, lyrics show up over time. */
  assert.ok(serverSource.indexOf('LYRICS_MISS_TTL_MS = 6 * 60 * 60 * 1000') > 0);
  assert.ok(serverSource.indexOf('LYRICS_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000') > 0);
  assert.match(route, /lyricsCache\.set\(key, \{ \.\.\.out, at: Date\.now\(\) \}\)/);
});

test('lyrics fall back to a second keyless source when lrclib has nothing', () => {
  const route = section(serverSource, "app.get('/lyrics'", '/* ============================================================\n   AUDIO RESOLVER');
  assert.match(route, /fetchLrclibLyrics\(artist, track\)/);
  assert.match(route, /if \(!out\) out = await fetchLyricsOvh\(artist, track\)/);
  assert.match(serverSource, /api\.lyrics\.ovh\/v1/);
  assert.match(serverSource, /source: 'lyrics\.ovh'/);
  /* A missing artist or track is a client error, not an upstream search. */
  assert.match(route, /status\(400\)/);
});

/* ---------------- Audius ---------------- */

test('audius is searched without a key and mapped to a playable stream', () => {
  assert.match(serverSource, /discoveryprovider\.audius\.co/);
  const mapper = section(serverSource, 'function mapAudiusTrack(', 'async function searchAudius(');
  assert.match(mapper, /stream_url: `\/stream\?q=/);
  assert.match(mapper, /audius=\$\{encodeURIComponent\(String\(track\.id\)\)\}/);
  assert.match(mapper, /src: 'audius'/);
  /* Audius is merged last so the richer catalog metadata wins a duplicate. */
  const search = section(serverSource, '/* --- Audius (keyless, full-length streams) --- */', '/* Return as soon as the useful providers answer.');
  assert.match(search, /audiusP/);
  assert.match(serverSource, /mergeTracks\(\[sp, it, dz, au\], query\)/);
});

test('audius stream requests resolve to a real audio target', () => {
  const route = section(serverSource, 'const audiusId = String(req.query.audius', 'try {\n    const sessionCookie');
  assert.match(route, /resolveAudiusStream\(audiusId, query\)/);
  assert.match(route, /status\(404\)/);
  assert.match(route, /X-WP-Stream-Source/);
  assert.match(serverSource, /async function resolveAudiusStream\(/);
});

/* ---------------- uploads ---------------- */

test('uploaded clips are typed by their bytes, not by the file name', () => {
  const sniff = section(serverSource, 'function sniffType(', 'app.post(\'/upload\'');
  /* A clip recorded from the music is audio-only WebM. */
  assert.match(sniff, /b\[0\] === 0x1a && b\[1\] === 0x45 && b\[2\] === 0xdf && b\[3\] === 0xa3/);
  assert.match(sniff, /audio\/webm/);
  assert.match(sniff, /audio\/ogg/);
  assert.match(sniff, /audio\/mpeg/);
  /* The extension always comes from the sniffed type. */
  const route = section(serverSource, "app.post('/upload'", '/* ============================================================\n   PLAYLISTS');
  assert.match(route, /const type = sniffType\(buf, m\[1\]\)/);
  assert.match(route, /crypto\.randomBytes\(16\)\.toString\('hex'\) \+ '\.' \+ type\.ext/);
});

test('a recorded clip uploads even when the data URL carries codec parameters', () => {
  const route = section(serverSource, "app.post('/upload'", '/* ============================================================\n   PLAYLISTS');
  /* The recorder reports "audio/webm;codecs=opus", so the data URL is
     "data:audio/webm;codecs=opus;base64,...". The parameters must not make
     the upload fail with "missing data". */
  assert.ok(route.includes('(?:;[^;,]+)*;base64,'), 'the data URL regex must allow MIME parameters');
  /* The claimed type is still the plain media type. */
  assert.match(route, /sniffType\(buf, m\[1\]\)/);
});

/* ---------------- admin panel ---------------- */

test('the admin can give a reward to a listener', () => {
  const route = section(serverSource, "app.post('/api/admin/reward/issue'", "app.get('/api/config/discord-invite'");
  /* Only an admin may issue a reward. */
  assert.match(route, /requireAdminSession/);
  const guard = section(serverSource, 'function requireAdminSession(', 'const ADMIN_REWARD_TYPES');
  assert.match(guard, /role !== 'admin'/);
  assert.match(guard, /status\(403\)/);
  assert.match(route, /status\(404\)/);
  assert.match(route, /status\(400\)/);
  /* A premium reward is redeemed for the listener right away, as a timed
     subscription. Every other reward is issued for the listener to claim. */
  assert.match(route, /const days = def\.type === 'jackpot' \? 7 : 30;/);
  assert.match(route, /commitPremiumReward\(d, rw, req, now\)/);
  assert.match(route, /if \(!premiumReward\) return res\.json\(\{ ok: true, reward: rw \}\)/);
  assert.match(route, /issuedBy: admin/);
  /* The mega bundle is not handed out manually: its badge and skip grants are
     not part of this path. */
  assert.match(serverSource, /const ADMIN_REWARD_TYPES = REWARD_TYPES\.filter\(\(entry\) => entry\.type !== 'mega'\)/);
});

test('an admin reward never downgrades a lifetime entitlement', () => {
  const redemptions = fs.readFileSync(path.join(backendDir, 'lib', 'premium-redemptions.js'), 'utf8').replace(/\r\n/g, '\n');
  /* Only the two supported durations are accepted. */
  assert.match(redemptions, /requestedDays === 7 \|\| requestedDays === 30/);
  const grants = fs.readFileSync(path.join(backendDir, 'lib', 'premium-gifts.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(grants, /function grantPremiumDays\(/);
  assert.doesNotMatch(grants, /prevUntil \+ d \* 86400000/);
});

test('the admin inventory endpoints are admin-only', () => {
  assert.match(authSource, /router\.get\('\/admin\/api\/top-listeners', requireAdmin/);
  assert.match(authSource, /router\.get\('\/admin\/api\/listener-history', requireAdmin/);
  assert.match(authSource, /router\.get\('\/admin\/api\/rewards', requireAdmin/);
  /* Listener history needs a listener. */
  const history = section(authSource, "router.get('/admin/api/listener-history'", "router.get('/admin/api/rewards'");
  assert.match(history, /Missing \?user=/);
  assert.match(history, /status\(400\)/);
  /* A broken reward store is reported as unavailable, never as "no rewards". */
  const rewards = section(authSource, "router.get('/admin/api/rewards'", "router.get('/admin/api/system'");
  assert.match(rewards, /status\(503\)/);
});

test('the admin panel shows top listeners, listener history and the reward ledger', () => {
  assert.match(adminSource, /id="topListenRows"/);
  assert.match(adminSource, /id="rewardRows"/);
  assert.match(adminSource, /\/admin\/api\/top-listeners/);
  assert.match(adminSource, /\/admin\/api\/rewards/);
  assert.match(adminSource, /\/admin\/api\/listener-history\?user=/);
  assert.match(adminSource, /data-act="give-reward"/);
  assert.match(adminSource, /data-act="history"/);
  assert.match(adminSource, /\/api\/admin\/reward\/issue/);
  /* A failed panel stays visible as a failure. */
  assert.match(adminSource, /Top listeners unavailable/);
  assert.match(adminSource, /Reward ledger unavailable/);
});

/* ---------------- profiles ---------------- */

test('every tag animation the app offers is accepted by the profile store', () => {
  const anims = section(communitySource, 'const TAG_ANIMS = [', '];');
  for (const name of ['shimmer', 'rainbow', 'pulse', 'neon', 'gold', 'fire', 'ice', 'toxic', 'candy']) {
    assert.ok(anims.includes(`'${name}'`), `missing tag animation: ${name}`);
  }
  for (const name of ['glow', 'marquee', 'bounce', 'flicker', 'typewriter', 'glitch', 'wave']) {
    assert.ok(anims.includes(`'${name}'`), `missing tag animation: ${name}`);
  }
});

test('the real admin account keeps its public profile', () => {
  /* The reserved-name filter hid the admin's own profile, so the owner's tag,
     banner and badges never rendered. Only the real admin account passes. */
  const guard = section(communitySource, 'const ADMIN_ACCOUNT =', 'function cleanText(');
  assert.match(guard, /ADMIN_ACCOUNT = String\(process\.env\.ADMIN_USER \|\| 'admin'\)/);
  assert.match(guard, /String\(n\) === ADMIN_ACCOUNT/);
  /* Other reserved names stay hidden. */
  assert.match(guard, /RESERVED_NAMES\.has\(String\(n\)\)/);
});

test('reserved usernames can never be registered', () => {
  assert.match(authSource, /const RESERVED_USERNAMES = new Set\(\['admin', 'administrator', 'root', 'system', 'me', 'general'/);
  const register = section(authSource, "router.post('/auth/register'", "router.post('/auth/login'");
  assert.match(register, /RESERVED_USERNAMES\.has\(username\.toLowerCase\(\)\)/);
  assert.match(register, /status\(400\)/);
});
