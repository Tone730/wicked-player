'use strict';
/* Schema-checked access to the authoritative premium stores.
   The community, reward, and code documents are the source of truth for
   premium entitlements, redemption receipts, and code consumption. A
   syntactically valid but structurally broken document (for example
   "profiles": []) must never be treated as an empty store: the readers below
   reject it so the request fails closed instead of silently dropping a grant
   that was already reported as successful.

   The community document is validated with the canonical community schema in
   lib/community-schema.js, so every reader and every writer of that document
   agrees on what a valid document looks like. */

const { readJSONStrict } = require('./store');
const {
  CommunityStoreError,
  initializeCommunityDocument,
  isPlainObject,
  validateCommunityDocument,
} = require('./community-schema');

/* The premium routes and the community routes report the same failure, so
   they catch the same error class. */
const PremiumStoreError = CommunityStoreError;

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

function readCommunityStore(file) {
  let raw;
  try {
    raw = readJSONStrict(file, null);
  } catch (error) {
    throw new PremiumStoreError(`The community store could not be read: ${error && error.message || error}`);
  }
  if (raw === null || raw === undefined) raw = { profiles: {} };
  return initializeCommunityDocument(raw);
}

/* One place for every authoritative premium write, so a failed read can never
   be turned into an empty document on disk. The community document itself is
   written through lib/community-store.js, which reloads the current document
   before every write; there is deliberately no snapshot write helper here. */
function readCommunityStore(file) {
  let raw;
  try {
    raw = readJSONStrict(file, null);
  } catch (error) {
    throw new PremiumStoreError(`The community store could not be read: ${error && error.message || error}`);
  }
  if (raw === null || raw === undefined) raw = { profiles: {} };
  return initializeCommunityDocument(raw);
}

module.exports = {
  PremiumStoreError,
  isPlainObject,
  normalizeCommunityState: initializeCommunityDocument,
  readCommunityStore,
  readRewardsStore,
  readCodesStore,
  validateCommunityDocument,
};
