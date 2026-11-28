'use strict';
/* Referral rewards are paid for every threshold of three referrals. The
   committed receipts are the source of truth for which thresholds were
   already granted.

   The thresholds are counted as distinct reward levels, never as receipt
   rows: two legacy receipts that belong to the same level (for example
   "referral:3" and "referral:4") must not shift the next threshold and
   permanently skip a reward. */

/* Which referral reward level a committed receipt belongs to. The level is
   derived from the referral count the receipt recorded. */
function referralThresholdOf(row) {
  const raw = String((row && (row.source || row.issuedBy || row.code)) || '');
  const match = raw.match(/(\d+)\s*$/);
  const count = match ? Number(match[1]) : 0;
  if (!Number.isFinite(count) || count < 3) return 0;
  return Math.floor(count / 3);
}

/* The distinct thresholds that were already granted to an owner. */
function grantedReferralThresholds(receipts, owner) {
  const granted = new Set();
  for (const row of Object.values(receipts || {})) {
    if (!row || row.kind !== 'referral' || row.user !== owner) continue;
    const threshold = referralThresholdOf(row);
    if (threshold) granted.add(threshold);
  }
  return granted;
}

/* Every threshold the owner has reached that was never granted. */
function missingReferralThresholds(granted, count) {
  const missing = [];
  const current = Math.floor(Math.max(0, Number(count) || 0) / 3);
  for (let threshold = 1; threshold <= current; threshold++) {
    if (!granted.has(threshold)) missing.push(threshold);
  }
  return missing;
}

/* The stable receipt id for a threshold. The threshold (and not the referral
   count) is the key, so a restored count can never pay the same threshold
   twice. */
function referralRedemptionId(owner, threshold) {
  return `referral:${owner}:${threshold * 3}`;
}

module.exports = {
  grantedReferralThresholds,
  missingReferralThresholds,
  referralRedemptionId,
  referralThresholdOf,
};
