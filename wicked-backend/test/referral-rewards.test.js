'use strict';
/* Referral rewards must be paid once per threshold, even when the committed
   receipts contain legacy rows that belong to the same threshold. */

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  grantedReferralThresholds,
  missingReferralThresholds,
  referralRedemptionId,
  referralThresholdOf,
} = require('../lib/referral-rewards');

function receipt(id, count) {
  return {
    id,
    kind: 'referral',
    user: 'owner',
    source: `referral:${count}`,
    issuedBy: `referral:${count}`,
    code: `referral:${count}`,
  };
}

test('a receipt maps to its referral threshold', () => {
  assert.equal(referralThresholdOf(receipt('a', 3)), 1);
  assert.equal(referralThresholdOf(receipt('a', 6)), 2);
  assert.equal(referralThresholdOf(receipt('a', 9)), 3);
  assert.equal(referralThresholdOf(receipt('a', 4)), 1);
  assert.equal(referralThresholdOf(null), 0);
});

test('two legacy receipts for the same threshold count as one reward', () => {
  const receipts = {
    'referral:owner:3': receipt('referral:owner:3', 3),
    'referral:owner:4': receipt('referral:owner:4', 4),
  };
  const granted = grantedReferralThresholds(receipts, 'owner');
  assert.equal(granted.size, 1);
  assert.ok(granted.has(1));
  /* The next threshold is still the second one, not the fourth. */
  assert.deepEqual(missingReferralThresholds(granted, 3), []);
  assert.deepEqual(missingReferralThresholds(granted, 6), [2]);
});

test('the granted thresholds ignore receipts for another owner', () => {
  const receipts = { x: { kind: 'referral', user: 'someone-else', source: 'referral:3' } };
  assert.equal(grantedReferralThresholds(receipts, 'owner').size, 0);
});

test('every missing threshold is reconciled', () => {
  const granted = grantedReferralThresholds({}, 'owner');
  assert.deepEqual(missingReferralThresholds(granted, 2), []);
  assert.deepEqual(missingReferralThresholds(granted, 3), [1]);
  assert.deepEqual(missingReferralThresholds(granted, 6), [1, 2]);
  assert.deepEqual(missingReferralThresholds(granted, 9), [1, 2, 3]);
});

test('a granted threshold is never paid twice', () => {
  const granted = grantedReferralThresholds({ a: receipt('a', 3) }, 'owner');
  assert.deepEqual(missingReferralThresholds(granted, 6), [2]);
  granted.add(2);
  assert.deepEqual(missingReferralThresholds(granted, 9), [3]);
});

test('the receipt id is keyed by the threshold, not by the referral count', () => {
  assert.equal(referralRedemptionId('owner', 1), 'referral:owner:3');
  assert.equal(referralRedemptionId('owner', 2), 'referral:owner:6');
  assert.equal(referralRedemptionId('owner', 3), 'referral:owner:9');
  /* The same threshold always produces the same id. */
  assert.equal(referralRedemptionId('owner', 1), referralRedemptionId('owner', 1));
});
