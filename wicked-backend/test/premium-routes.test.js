'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const authSource = fs.readFileSync(path.join(__dirname, '..', 'auth.js'), 'utf8').replace(/\r\n/g, '\n');
const serverSource = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').replace(/\r\n/g, '\n');
const communitySource = fs.readFileSync(path.join(__dirname, '..', 'community.js'), 'utf8').replace(/\r\n/g, '\n');
const storeSource = fs.readFileSync(path.join(__dirname, '..', 'lib', 'community-store.js'), 'utf8').replace(/\r\n/g, '\n');
const schemaSource = fs.readFileSync(path.join(__dirname, '..', 'lib', 'community-schema.js'), 'utf8').replace(/\r\n/g, '\n');

function section(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `missing section start: ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `missing section end: ${end}`);
  return source.slice(from, to);
}

test('member gifts persist the grant before reporting success', () => {
  const route = section(authSource, "router.post('/api/premium/gift'", '/* Both sides can verify');
  /* The grant, the receipts, and the community write all happen inside one
     mutation, so the receipt can never be committed without the grant. */
  assert.match(route, /mutateCommunity\(\(comm\) => redeemPremiumGift\(\{/);
  assert.match(route, /status\(503\)/);
  assert.match(route, /premiumRedemptionEmitter/);
  assert.doesNotMatch(route, /atomicWriteJSON\(COMM_FILE/);
});

test('premium code redemption commits consumption before reporting success', () => {
  const route = section(authSource, 'router.post("/api/reward/redeem"', '/* ---------- premium gifting');
  assert.match(route, /mutateCommunity\(\(comm\) => redeemPremiumCode\(\{/);
  assert.match(route, /status\(503\)/);
  assert.match(route, /premiumCodeRedemptions|redeemPremiumCode/);
  assert.doesNotMatch(route, /atomicWriteJSON\(COMM_FILE/);
});

test('automatic reward redemption persists the premium grant before success', () => {
  const helper = section(serverSource, 'function commitPremiumReward(', 'const REWARD_TYPES = [');
  assert.match(helper, /communityStore\.mutate\(\(comm\) => redeemPremiumReward\(\{/);
  assert.ok(helper.indexOf('communityStore.mutate(') < helper.indexOf("io.to('admins').emit('premium:redemption'"));
  assert.match(helper, /status: 503/);
  assert.match(helper, /redeemPremiumReward/);
  assert.match(helper, /premium:redemption/);
  assert.doesNotMatch(helper, /atomicWriteJSON\(communityFile/);
  const route = section(serverSource, "app.post('/api/reward/issue'", "app.get('/api/config/discord-invite'");
  assert.match(route, /commitPremiumReward/);
  assert.match(route, /status\(503\)/);
  assert.match(route, /pending_redemption/);
});

test('only premium and jackpot rewards are redeemed automatically', () => {
  assert.match(serverSource, /function isPremiumRewardType\(type\) \{\s*return type === 'premium' \|\| type === 'jackpot';/);
  const route = section(serverSource, "app.post('/api/reward/issue'", "app.get('/api/config/discord-invite'");
  assert.match(route, /isPremiumRewardType\(finalType\.type\)/);
  assert.doesNotMatch(route, /'mega'/);
});

test('the admin claim endpoint trusts committed receipts, not the reward type', () => {
  const route = section(serverSource, "app.post('/api/admin/reward/claim'", 'RECOMMEND (Auto-DJ)');
  assert.match(route, /receipts\[rw\.redemptionId\]/);
  assert.match(route, /alreadyRedeemed = Boolean\(receipt\)/);
  assert.doesNotMatch(route, /rw\.autoRedeemed \|\| receipt/);
  assert.doesNotMatch(route, /rw\.type === 'premium'/);
});

test('an automatic reward without a receipt is retried instead of being stranded', () => {
  const route = section(serverSource, "app.post('/api/admin/reward/claim'", 'RECOMMEND (Auto-DJ)');
  assert.match(route, /if \(rw\.redemptionId && !receipt\)/);
  assert.match(route, /commitPremiumReward\(d, rw, req/);
  assert.match(route, /REWARD_NOT_REDEEMED/);
  /* A failed retry must leave the reward retryable, never claimed. */
  assert.ok(route.indexOf("rw.status = 'failed'") < route.indexOf('res.json({ ok: true, alreadyRedeemed: true, reward: rw })'));
});

test('a delayed reward retry grants the full duration from the commit time', () => {
  const helper = section(serverSource, 'function commitPremiumReward(', 'const REWARD_TYPES = [');
  assert.doesNotMatch(helper, /now: Number\(rw\.at\)/);
  assert.match(helper, /\n\s+now,\n/);
});

test('the gift route requires an idempotency key', () => {
  const route = section(authSource, "router.post('/api/premium/gift'", '/* Both sides can verify');
  assert.match(route, /if \(!requestId \|\| !\/\^\[A-Za-z0-9_-\]\{8,64\}\$\/\.test\(requestId\)\)/);
  assert.match(route, /INVALID_REQUEST_ID/);
});

test('referral rewards use the committed receipt as the idempotency key', () => {
  const route = section(authSource, "router.post('/api/referrals/apply'", '/* premium request:');
  /* The receipt id is keyed by the reward threshold, so the same threshold
     can never be paid twice even when the referral count is restored. */
  assert.match(route, /const redemptionId = referralRewards\.referralRedemptionId\(owner, threshold\)/);
  assert.match(route, /comm\.premiumRedemptions\[redemptionId\]/);
  assert.match(route, /if \(!saveUsers\(\)\)/);
  assert.match(route, /mutateCommunity\(\(comm\) => \{/);
  /* A failed community write rolls the referral back instead of acknowledging it. */
  assert.match(route, /ref\.referralCount = previousCount/);
});

test('referral thresholds are counted as distinct reward levels, not receipt rows', () => {
  const route = section(authSource, "router.post('/api/referrals/apply'", '/* premium request:');
  assert.match(route, /referralRewards\.grantedReferralThresholds\(comm\.premiumRedemptions, owner\)/);
  assert.match(route, /referralRewards\.missingReferralThresholds\(grantedThresholds, count\)/);
  assert.match(route, /ref\.referralRewarded = Math\.max\(Number\(ref\.referralRewarded\) \|\| 0, grantedLevels\)/);
  /* Counting receipt rows would shift the next threshold and skip a reward. */
  assert.doesNotMatch(route, /filter\(\(row\) => row && row\.kind === 'referral' && row\.user === owner\)\.length/);
});

test('community writers never fall back to an empty document', () => {
  assert.doesNotMatch(authSource, /readJsonSafe\(COMM_FILE/);
  assert.doesNotMatch(authSource, /fs\.writeFileSync\(COMM_FILE/);
  assert.match(schemaSource, /class CommunityStoreError/);
  assert.match(communitySource, /router\.use\(\(error, _req, res, next\) => \{/);
  assert.match(communitySource, /status\(503\)/);
  /* A failed write must never be reported as success: the store raises and
     the route answers 503 through the error middleware. */
  assert.doesNotMatch(communitySource, /function saveOrFail/);
  assert.match(storeSource, /throw new CommunityStoreError\(`The community store could not be saved/);
  assert.match(serverSource, /error instanceof CommunityStoreError/);
});

test('the community document has exactly one write path', () => {
  /* A snapshot write is what allowed a stale document to be written back.
     Nothing may write community.json except the shared store. */
  assert.doesNotMatch(authSource, /atomicWriteJSON\(COMM_FILE/);
  assert.doesNotMatch(communitySource, /atomicWriteJSON\(COMM_FILE/);
  assert.doesNotMatch(serverSource, /atomicWriteJSON\(communityFile/);
  assert.doesNotMatch(authSource, /fs\.writeFileSync\(COMM_FILE/);
  assert.doesNotMatch(communitySource, /fs\.writeFileSync\(COMM_FILE/);
  assert.doesNotMatch(serverSource, /fs\.writeFileSync\(communityFile/);
  assert.match(storeSource, /mutate\(fn\) \{/);
  assert.doesNotMatch(storeSource, /save\(doc\)/);
});

test('the community socket layer never writes a stale snapshot', () => {
  const socketLayer = communitySource.slice(communitySource.indexOf('function attach(io)'));
  /* The socket layer must not keep a long lived document in memory: every
     mutation reloads the current one so a premium grant or redemption receipt
     committed elsewhere is never rolled back. */
  assert.doesNotMatch(socketLayer, /let d;/);
  assert.match(communitySource, /function mutate\(fn\) \{/);
  assert.match(socketLayer, /mutate\(\(d\) => \{/);
  /* A socket write that fails must be reported, not swallowed. */
  assert.match(socketLayer, /socket\.emit\('community:error'/);
});

test('an unreadable community store is never reported as "not premium"', () => {
  assert.match(authSource, /const comm = readCommunityStrict\(\);\n\s+return \(comm\.profiles \|\| \{\}\)\[name\] \|\| null;/);
  assert.doesNotMatch(authSource, /catch \{\n\s+return null;\n\s+\}/);
  assert.match(authSource, /The premium store is unavailable\. Please try again\./);
  assert.match(authSource, /premiumStoreUnavailable: storeUnavailable/);
});

test('the admin user list reads the profile map', () => {
  const route = section(authSource, "router.get('/admin/api/users'", '/* online now:');
  assert.match(route, /const prof = profiles\[name\] \|\| \{\}/);
  assert.doesNotMatch(route, /const prof = comm\[name\]/);
});

test('authoritative stores are read with the schema-checked readers', () => {
  assert.match(authSource, /readCommunityStrict/);
  assert.match(authSource, /readCodesStore\(CODES_FILE/);
  assert.match(authSource, /readRewardsStore\(/);
  assert.match(serverSource, /readRewardsStore\(rewardsFile\)/);
  assert.match(serverSource, /readCommunityStore\(communityFile\)/);
  assert.match(serverSource, /readCodesStore\(codesFile\)/);
});

test('the admin feed includes committed premium receipts and legacy history', () => {
  const route = section(authSource, 'router.get("/admin/api/redemptions"', 'router.post("/admin/api/premium-request/decide"');
  assert.match(route, /listPremiumRedemptions/);
  assert.match(route, /listGiftRedemptions/);
});

test('a premium approval is only marked approved after the grant commits', () => {
  const route = section(authSource, 'router.post("/admin/api/premium-request/decide"', '/* grant premium directly');
  /* Two phases: the request is marked granting first, and only a committed
     grant moves it to approved. A failure puts it back to pending. */
  assert.match(route, /entry\.status = "granting"/);
  assert.match(route, /decided\.status = "approved"/);
  assert.match(route, /retry\.status = "pending"/);
  /* The grant is idempotent, so a retry never pays twice. */
  assert.match(route, /const existing = comm\.premiumRedemptions\[redemptionId\]/);
  assert.match(route, /mutateCommunity\(\(comm\) => \{/);
});

test('a timed admin grant never downgrades a lifetime entitlement', () => {
  const direct = section(authSource, 'router.post("/admin/api/premium-grant"', 'router.get("/admin/api/premium-active"');
  const decide = section(authSource, 'router.post("/admin/api/premium-request/decide"', '/* grant premium directly');
  assert.match(direct, /grantPremiumDays\(comm\.profiles, user, d, "admin-grant"/);
  assert.match(decide, /grantPremiumDays\(comm\.profiles, user, days, "admin-approved"/);
  for (const route of [direct, decide]) {
    /* The old code replaced a lifetime expiry with a timed one. */
    assert.doesNotMatch(route, /prevUntil \+ d \* 86400000/);
  }
});

test('a registration without a community profile is not reported as successful', () => {
  const route = section(authSource, "router.post('/auth/register'", "router.post('/auth/login'");
  assert.match(route, /mutateCommunity\(\(comm\) => \{/);
  assert.match(route, /delete users\[username\]/);
  assert.match(route, /status\(503\)/);
});

test('the admin panel does not turn a failed user list into an empty list', () => {
  const adminSource = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(adminSource, /failures\.users/);
  assert.match(adminSource, /User list unavailable/);
  assert.match(adminSource, /const failures=\{\};/);
  /* The premium request feed shows the real status instead of offering
     buttons for a request that can no longer be decided. */
  assert.match(adminSource, /status==='pending'/);
  assert.match(adminSource, /esc\(status\)/);
});
