'use strict';
/* A redemption must never report success for a grant that was dropped. These
   tests serialize the committed state, because a profile that is not a plain
   object loses its entitlement when the document is written. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { redeemPremiumCode, redeemPremiumReward } = require('../lib/premium-redemptions');
const { redeemPremiumGift } = require('../lib/premium-gifts');
const { PremiumStoreError, readCodesStore } = require('../lib/premium-store');

function serialized(state) {
  return JSON.parse(JSON.stringify(state));
}

test('a code redemption against an array profile fails closed', () => {
  const state = { profiles: { listener: [] }, premiumRedemptions: {}, premiumCodeRedemptions: {} };
  assert.throws(() => redeemPremiumCode({
    community: state,
    codes: { ABC234XY: { type: 'premium', days: 30 } },
    code: 'ABC234XY',
    user: 'listener',
    id: 'array-profile-code',
  }), (error) => error instanceof PremiumStoreError && error.status === 503);
  /* No receipt and no consumption marker may be created. */
  assert.deepEqual(state.premiumRedemptions, {});
  assert.deepEqual(state.premiumCodeRedemptions, {});
});

test('a code redemption against a primitive profile fails closed', () => {
  const state = { profiles: { listener: 'premium' } };
  assert.throws(() => redeemPremiumCode({
    community: state,
    codes: { ABC234XY: true },
    code: 'ABC234XY',
    user: 'listener',
    id: 'primitive-profile-code',
  }), (error) => error instanceof PremiumStoreError);
});

test('a gift against an array profile fails closed', () => {
  const state = { profiles: { recipient: [] }, premiumRedemptions: {}, giftRequests: {} };
  assert.throws(() => redeemPremiumGift({
    community: state,
    users: { sender: {}, recipient: {} },
    sender: 'sender',
    recipient: 'recipient',
    days: 7,
    id: 'array-profile-gift',
    requestId: 'req-abcdef123456',
  }), (error) => error instanceof PremiumStoreError);
  assert.deepEqual(state.premiumRedemptions, {});
  assert.deepEqual(state.giftRequests, {});
});

test('a reward redemption against an array profile fails closed', () => {
  const state = { profiles: { owner: [] }, premiumRedemptions: {}, premiumCodeRedemptions: {} };
  assert.throws(() => redeemPremiumReward({
    community: state,
    user: 'owner',
    rewardCode: 'WK-ABC123',
    premiumCode: 'PREM-ABC123',
    type: 'premium',
    id: 'array-profile-reward',
  }), (error) => error instanceof PremiumStoreError);
});

test('a successful code redemption keeps the entitlement in the serialized document', () => {
  const state = { profiles: {} };
  const result = redeemPremiumCode({
    community: state,
    codes: { ABC234XY: { type: 'premium', days: 30 } },
    code: 'ABC234XY',
    user: 'listener',
    now: 1000,
    id: 'serialized-code',
  });
  const committed = serialized(state);
  assert.equal(committed.profiles.listener.premium, true);
  assert.equal(committed.profiles.listener.premiumUntil, 1000 + 30 * 86400000);
  assert.equal(committed.premiumRedemptions['serialized-code'].until, result.redemption.until);
  assert.ok(committed.premiumCodeRedemptions.ABC234XY);
});

test('a successful gift keeps the entitlement in the serialized document', () => {
  const state = { profiles: { sender: { premium: true } } };
  redeemPremiumGift({
    community: state,
    users: { sender: {}, recipient: {} },
    sender: 'sender',
    recipient: 'recipient',
    days: 7,
    now: 1000,
    id: 'serialized-gift',
    requestId: 'req-abcdef123456',
  });
  const committed = serialized(state);
  assert.equal(committed.profiles.recipient.premium, true);
  assert.equal(committed.profiles.recipient.premiumUntil, 1000 + 7 * 86400000);
  assert.equal(committed.profiles.recipient.receivedGifts.length, 1);
  assert.equal(committed.profiles.sender.giftedTo.length, 1);
  assert.ok(committed.premiumRedemptions['serialized-gift']);
});

test('a code with an unknown shape fails closed instead of granting 30 days', () => {
  const state = { profiles: {} };
  assert.throws(() => redeemPremiumCode({
    community: state,
    codes: { WEIRD001: 'thirty days' },
    code: 'WEIRD001',
    user: 'listener',
    id: 'unknown-shape-code',
  }), (error) => error.status === 503 && error.code === 'CODE_METADATA_UNKNOWN');
  assert.equal(state.profiles.listener, undefined);
});

test('a code store entry with an invalid shape is rejected by the reader', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-codes-'));
  const file = path.join(dir, 'codes.json');
  fs.writeFileSync(file, JSON.stringify({ WEIRD001: 'thirty days' }));
  assert.throws(() => readCodesStore(file), (error) => error instanceof PremiumStoreError);
  fs.rmSync(dir, { recursive: true, force: true });
});
