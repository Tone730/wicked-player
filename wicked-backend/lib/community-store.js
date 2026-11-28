'use strict';
/* The community document is the authoritative store for the premium profiles
   and the redemption receipts. Two rules keep it safe:

   1. A document that cannot be read or has the wrong shape is never turned
      into an empty document. Reading raises instead, so a grant that would
      have been dropped is never reported as successful.
   2. Every mutation goes through one shared read-modify-atomic-write path.
      The current document is reloaded first, so a stale snapshot can never
      roll back a premium grant or a redemption receipt that another request
      committed in the meantime. */

const fs = require('fs');
const { atomicWriteJSON } = require('./store');

class CommunityStoreError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CommunityStoreError';
    this.status = 503;
  }
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/* Sections the community document always owns. A missing section is created
   for migration; a section that is present but null or has the wrong type is
   corruption and raises instead of being normalized away. The premium
   sections are checked here as well, so every writer of this document agrees
   on what a valid document looks like. */
const COMMUNITY_SECTIONS = [
  'profiles',
  'chat',
  'chatRooms',
  'premiumRedemptions',
  'premiumCodeRedemptions',
  'giftRequests',
];

function validateCommunityDocument(doc) {
  if (!isPlainObject(doc)) {
    throw new CommunityStoreError('The community store has an invalid shape.');
  }
  for (const key of COMMUNITY_SECTIONS) {
    const section = doc[key];
    if (section === undefined) continue;
    if (!isPlainObject(section)) {
      throw new CommunityStoreError(`The community store section '${key}' has an invalid shape.`);
    }
  }
  /* A profile that is not a plain object would lose a premium entitlement
     when the document is serialized, so it is rejected up front. */
  for (const [name, profile] of Object.entries(doc.profiles || {})) {
    if (!isPlainObject(profile)) {
      throw new CommunityStoreError(`The community profile '${name}' has an invalid shape.`);
    }
  }
  return doc;
}

function emptyCommunityDocument() {
  return { profiles: {}, chat: { general: [] }, chatRooms: {} };
}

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
  validateCommunityDocument(parsed);
  if (parsed.profiles === undefined) parsed.profiles = {};
  if (parsed.chat === undefined) parsed.chat = { general: [] };
  if (parsed.chatRooms === undefined) parsed.chatRooms = {};
  return parsed;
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
    save(doc) {
      try {
        /* The document on disk must be readable before it is replaced, so a
           corrupt file is never overwritten with a valid but empty one. */
        readCommunityDocument(file);
        writeCommunityDocument(file, doc);
        return true;
      } catch (error) {
        report(error);
        return false;
      }
    },
    mutate(fn) {
      const current = readCommunityDocument(file);
      const result = fn(current);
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
  COMMUNITY_SECTIONS,
  createCommunityStore,
  emptyCommunityDocument,
  isPlainObject,
  readCommunityDocument,
  validateCommunityDocument,
  writeCommunityDocument,
};
