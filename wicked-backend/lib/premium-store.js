'use strict';
/* Schema-checked access to the authoritative premium stores.
   The community, reward, and code documents are the source of truth for
   premium entitlements, redemption receipts, and code consumption. A
   syntactically valid but structurally broken document (for example
   "profiles": []) must never be treated as an empty store: the readers below
   reject it so the request fails closed instead of silently dropping a grant
   that was already reported as successful. */

const { readJSONStrict, atomicWriteJSON } = require('./store');

class PremiumStoreError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PremiumStoreError';
    this.status = 503;
    this.code = 'STORE_UNAVAILABLE';
  }
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/* Community sections that must always be plain maps. A missing section is
   initialized for migration; a section that exists with the wrong shape is a
   corrupt store and raises instead. A section that is present but null is
   corruption, not an empty store, so it raises as well. */
const COMMUNITY_MAP_SECTIONS = ['profiles', 'premiumRedemptions', 'premiumCodeRedemptions', 'giftRequests'];

function normalizeCommunityState(value) {
  if (!isPlainObject(value)) {
    throw new PremiumStoreError('The community store has an invalid shape.');
  }
  for (const key of COMMUNITY_MAP_SECTIONS) {
    const section = value[key];
    if (section === undefined) {
      value[key] = {};
      continue;
    }
    if (section === null) {
      throw new PremiumStoreError(`The community store section '${key}' is null.`);
    }
    if (!isPlainObject(section)) {
      throw new PremiumStoreError(`The community store section '${key}' has an invalid shape.`);
    }
  }
  /* Every profile must be a plain object. A profile that is an array or a
     primitive would lose the granted entitlement when the document is
     serialized: the receipt would be committed and the request would report
     success while the premium itself disappeared. */
  for (const [name, profile] of Object.entries(value.profiles)) {
    if (!isPlainObject(profile)) {
      throw new PremiumStoreError(`The community profile '${name}' has an invalid shape.`);
    }
  }
  return value;
}

function readCommunityStore(file) {
  let raw;
  try {
    raw = readJSONStrict(file, null);
  } catch (error) {
    throw new PremiumStoreError(`The community store could not be read: ${error && error.message || error}`);
  }
  if (raw === null || raw === undefined) return normalizeCommunityState({ profiles: {} });
  return normalizeCommunityState(raw);
}

function readRewardsStore(file) {
  let raw;
  try {
    raw = readJSONStrict(file, null);
  } catch (error) {
    throw new PremiumStoreError(`The reward store could not be read: ${error && error.message || error}`);
  }
  if (raw === null || raw === undefined) return { issued: [] };
  if (!isPlainObject(raw)) {
    throw new PremiumStoreError('The reward store has an invalid shape.');
  }
  if (raw.issued === null) {
    throw new PremiumStoreError('The reward store has a null issued list.');
  }
  if (raw.issued !== undefined && !Array.isArray(raw.issued)) {
    throw new PremiumStoreError('The reward store has an invalid issued list.');
  }
  raw.issued = Array.isArray(raw.issued) ? raw.issued : [];
  return raw;
}

function readCodesStore(file) {
  let raw;
  try {
    raw = readJSONStrict(file, null);
  } catch (error) {
    throw new PremiumStoreError(`The code store could not be read: ${error && error.message || error}`);
  }
  if (raw === null || raw === undefined) return {};
  if (!isPlainObject(raw)) {
    throw new PremiumStoreError('The code store has an invalid shape.');
  }
  /* A code is either the legacy marker (true) or a metadata object. Any other
     value is corrupt and must not be resolved into a duration. */
  for (const [code, entry] of Object.entries(raw)) {
    if (entry === true) continue;
    if (!isPlainObject(entry)) {
      throw new PremiumStoreError(`The code '${code}' has an invalid shape.`);
    }
  }
  return raw;
}

/* One place for every authoritative premium write, so a failed read can never
   be turned into an empty document on disk. */
function writeCommunityStore(file, state) {
  return atomicWriteJSON(file, normalizeCommunityState(state));
}

module.exports = {
  PremiumStoreError,
  isPlainObject,
  normalizeCommunityState,
  readCommunityStore,
  readRewardsStore,
  readCodesStore,
  writeCommunityStore,
};
