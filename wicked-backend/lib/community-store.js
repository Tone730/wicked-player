'use strict';
/* The community document store.

   Two rules keep it safe:

   1. A document that cannot be read or has the wrong shape is never turned
      into an empty document. Reading raises instead, so a grant that would
      have been dropped is never reported as successful.
   2. There is exactly one write path: mutate(). It reloads the current
      document, applies the change, and writes it atomically. There is no
      snapshot write, so a stale document can never roll back a premium grant
      or a redemption receipt that another request committed in the meantime.

   The change callback must be synchronous: an asynchronous change would let
   another writer interleave between the read and the write. */

const fs = require('fs');
const { atomicWriteJSON } = require('./store');
const {
  CommunityStoreError,
  emptyCommunityDocument,
  initializeCommunityDocument,
  isPlainObject,
  validateCommunityDocument,
} = require('./community-schema');

function readCommunityDocument(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return emptyCommunityDocument();
    throw new CommunityStoreError(`The community store could not be read: ${error && error.message || error}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new CommunityStoreError(`The community store is not valid JSON: ${error && error.message || error}`);
  }
  return initializeCommunityDocument(parsed);
}

function writeCommunityDocument(file, doc) {
  validateCommunityDocument(doc);
  atomicWriteJSON(file, doc);
  return true;
}

/* One store handle for the community document. Every writer uses mutate() so
   the read, the change, and the atomic write always happen together. */
function createCommunityStore(file, onError) {
  const report = (error) => {
    try { if (onError) onError(error); } catch {}
  };
  return {
    file,
    load() {
      return readCommunityDocument(file);
    },
    mutate(fn) {
      const current = readCommunityDocument(file);
      const result = fn(current);
      if (result && typeof result.then === 'function') {
        /* An asynchronous change would let another writer interleave between
           the read and the write, so it is refused. */
        throw new CommunityStoreError('The community store change must be synchronous.');
      }
      try {
        writeCommunityDocument(file, current);
      } catch (error) {
        report(error);
        throw new CommunityStoreError(`The community store could not be saved: ${error && error.message || error}`);
      }
      return result;
    },
  };
}

module.exports = {
  CommunityStoreError,
  createCommunityStore,
  emptyCommunityDocument,
  isPlainObject,
  readCommunityDocument,
  validateCommunityDocument,
  writeCommunityDocument,
};
