'use strict';
/* The grant helper and the community schema are the last line of defense for
   a Premium entitlement. These tests cover the cases that a source check
   cannot prove: a lifetime entitlement survives a timed grant, a null profile
   is refused instead of being replaced, and every reader and writer agrees on
   what a valid community document looks like. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { grantPremiumDays } = require('../lib/premium-gifts');
const { PremiumStoreError, readCommunityStore } = require('../lib/premium-store');
const {
  CommunityStoreError,
  validateCommunityDocument,
} = require('../lib/community-schema');
const { createCommunityStore } = require('../lib/community-store');

test('a timed grant never downgrades a lifetime entitlement', () => {
  const profiles = { owner: { premium: true, premiumUntil: null, premiumSource: 'admin-lifetime' } };
  const result = grantPremiumDays(profiles, 'owner', 30, 'admin-grant', 1000);
  assert.equal(result.permanent, true);
  assert.equal(result.until, null);
  assert.equal(profiles.owner.premiumUntil, null);
  assert.equal(profiles.owner.premium, true);
  assert.equal(profiles.owner.premiumSource, 'admin-lifetime');
});

test('a timed grant extends a timed entitlement', () => {
  const profiles = { owner: { premium: true, premiumUntil: 5000 } };
  const result = grantPremiumDays(profiles, 'owner', 30, 'gift:sender', 1000);
  assert.equal(result.permanent, false);
  assert.equal(result.until, 5000 + 30 * 86400000);
  assert.equal(profiles.owner.premiumUntil, 5000 + 30 * 86400000);
});

test('a null profile is refused instead of being replaced', () => {
  const profiles = { owner: null };
  assert.throws(() => grantPremiumDays(profiles, 'owner', 30, 'gift:sender', 1000),
    (error) => error instanceof PremiumStoreError && error.status === 503);
  /* The corrupt profile is still there: nothing was granted over it. */
  assert.equal(profiles.owner, null);
});

test('an array profile is refused instead of being replaced', () => {
  const profiles = { owner: [] };
  assert.throws(() => grantPremiumDays(profiles, 'owner', 30, 'gift:sender', 1000),
    (error) => error instanceof PremiumStoreError);
  assert.deepEqual(profiles.owner, []);
});

test('a missing profile is created', () => {
  const profiles = {};
  const result = grantPremiumDays(profiles, 'owner', 30, 'gift:sender', 1000);
  assert.equal(result.permanent, false);
  assert.equal(profiles.owner.premium, true);
});

test('the community schema rejects every shape that would lose an entitlement', () => {
  const bad = [
    { profiles: [] },
    { profiles: null },
    { profiles: { a: [] } },
    { profiles: { a: null } },
    { profiles: { a: 'premium' } },
    { chat: null },
    { chatRooms: [] },
    { premiumRedemptions: [] },
    { premiumCodeRedemptions: null },
    { giftRequests: 'none' },
    { premiumRedemptions: { x: 'not a receipt' } },
  ];
  for (const document of bad) {
    assert.throws(() => validateCommunityDocument(document),
      (error) => error instanceof CommunityStoreError, `expected rejection for ${JSON.stringify(document)}`);
  }
});

test('the premium reader and the community writer agree on a corrupt document', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-shape-'));
  const file = path.join(dir, 'community.json');
  /* A document that one module accepts and another rejects would make the
     store only partially repairable. */
  fs.writeFileSync(file, JSON.stringify({ profiles: {}, chat: null }));
  assert.throws(() => readCommunityStore(file), (error) => error instanceof PremiumStoreError);
  const store = createCommunityStore(file);
  assert.throws(() => store.load(), (error) => error instanceof CommunityStoreError);
  assert.throws(() => store.mutate((d) => { d.profiles.a = {}; }), (error) => error instanceof CommunityStoreError);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a missing section is created by the readers so a legacy document still works', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-shape-'));
  const file = path.join(dir, 'community.json');
  fs.writeFileSync(file, JSON.stringify({ profiles: { a: {} } }));
  const state = readCommunityStore(file);
  assert.deepEqual(state.chat, { general: [] });
  assert.deepEqual(state.premiumRedemptions, {});
  assert.deepEqual(state.giftRequests, {});
  fs.rmSync(dir, { recursive: true, force: true });
});
