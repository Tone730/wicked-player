'use strict';
/* The canonical schema of the community document.

   The community document is the authoritative store for the premium profiles
   and the redemption receipts. Every reader and every writer validates it
   with the rules in this file, so one document is never valid for one module
   and corrupt for another.

   A section that is present but null or has the wrong type is corruption and
   raises. A missing section is created by the readers for migration. A
   profile that is not a plain object is corruption too: it would lose a
   premium entitlement when the document is serialized. */

class CommunityStoreError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CommunityStoreError';
    this.status = 503;
    this.code = 'STORE_UNAVAILABLE';
  }
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/* Every section the community document owns. */
const COMMUNITY_SECTIONS = [
  'profiles',
  'chat',
  'chatRooms',
  'premiumRedemptions',
  'premiumCodeRedemptions',
  'giftRequests',
];

/* The sections whose rows are read back as objects. */
const COMMUNITY_ROW_SECTIONS = ['premiumRedemptions', 'premiumCodeRedemptions', 'giftRequests'];

function emptyCommunityDocument() {
  const doc = {};
  for (const key of COMMUNITY_SECTIONS) {
    doc[key] = key === 'chat' ? { general: [] } : {};
  }
  return doc;
}

/* The one validator. It never changes the document: it only raises when the
   document could not be trusted. */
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
  /* The receipt rows are read back as objects, so a corrupt row is rejected
     instead of being copied into the admin feed. */
  for (const key of COMMUNITY_ROW_SECTIONS) {
    for (const [id, row] of Object.entries(doc[key] || {})) {
      if (!isPlainObject(row)) {
        throw new CommunityStoreError(`The community store row '${key}.${id}' has an invalid shape.`);
      }
    }
  }
  return doc;
}

/* Fill in the sections that are missing. A present but corrupt section is
   never normalized away. */
function initializeCommunityDocument(doc) {
  validateCommunityDocument(doc);
  for (const key of COMMUNITY_SECTIONS) {
    if (doc[key] === undefined) {
      doc[key] = key === 'chat' ? { general: [] } : {};
    }
  }
  return doc;
}

module.exports = {
  COMMUNITY_ROW_SECTIONS,
  COMMUNITY_SECTIONS,
  CommunityStoreError,
  emptyCommunityDocument,
  initializeCommunityDocument,
  isPlainObject,
  validateCommunityDocument,
};
