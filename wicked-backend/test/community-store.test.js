'use strict';
/* Regression tests for the community document: a stale snapshot must never
   roll back a committed premium grant, a broken document must never be
   overwritten with an empty one, and a failed write must never be reported as
   a success. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  CommunityStoreError,
  createCommunityStore,
} = require('../lib/community-store');

function tempStore(document) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-comm-'));
  const file = path.join(dir, 'community.json');
  if (document !== undefined) fs.writeFileSync(file, JSON.stringify(document, null, 2));
  return { dir, file, store: createCommunityStore(file) };
}

test('a missing document starts empty without being written', () => {
  const { dir, file, store } = tempStore();
  const state = store.load();
  assert.deepEqual(state.profiles, {});
  assert.deepEqual(state.chat, { general: [] });
  assert.equal(fs.existsSync(file), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a document with an invalid profile map is rejected', () => {
  const { dir, store } = tempStore({ profiles: [] });
  assert.throws(() => store.load(), (error) => error instanceof CommunityStoreError && error.status === 503);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a document with a null profile map is rejected instead of normalized away', () => {
  const { dir, store } = tempStore({ profiles: null });
  assert.throws(() => store.load(), (error) => error instanceof CommunityStoreError);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a document with a corrupt premium section is rejected by every writer', () => {
  const { dir, store } = tempStore({ profiles: {}, premiumRedemptions: [] });
  assert.throws(() => store.load(), (error) => error instanceof CommunityStoreError);
  assert.throws(() => store.mutate((d) => { d.profiles.bob = {}; }), (error) => error instanceof CommunityStoreError);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a document with a corrupt chat section is rejected by every writer', () => {
  const { dir, store } = tempStore({ profiles: {}, chat: null });
  assert.throws(() => store.load(), (error) => error instanceof CommunityStoreError);
  assert.throws(() => store.mutate((d) => { d.profiles.bob = {}; }), (error) => error instanceof CommunityStoreError);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a profile that is not a plain object is rejected', () => {
  const { dir, store } = tempStore({ profiles: { alice: [] } });
  assert.throws(() => store.load(), (error) => error instanceof CommunityStoreError);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a null profile is rejected instead of being replaced', () => {
  const { dir, store } = tempStore({ profiles: { alice: null } });
  assert.throws(() => store.load(), (error) => error instanceof CommunityStoreError);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a corrupt receipt row is rejected', () => {
  const { dir, store } = tempStore({ profiles: {}, premiumRedemptions: { x: 'nope' } });
  assert.throws(() => store.load(), (error) => error instanceof CommunityStoreError);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a broken document is never overwritten with an empty one', () => {
  const { dir, file, store } = tempStore({ profiles: { alice: [] } });
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => store.load(), (error) => error instanceof CommunityStoreError);
  assert.throws(() => store.mutate((d) => { d.profiles.bob = {}; }), (error) => error instanceof CommunityStoreError);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the store has no snapshot write path', () => {
  const { dir, store } = tempStore({ profiles: {} });
  /* A snapshot write is what allowed a stale document to be written back.
     The store must not offer one. */
  assert.equal(typeof store.save, 'undefined');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a mutation reloads the current document so a committed grant survives', () => {
  const { dir, file, store } = tempStore({ profiles: {}, premiumRedemptions: {} });
  /* A redemption commits the grant and its receipt. */
  store.mutate((d) => {
    d.profiles.alice = { premium: true, premiumUntil: 1234 };
    d.premiumRedemptions['gift:alice'] = { id: 'gift:alice', kind: 'gift', user: 'alice' };
  });
  /* A later profile update must not roll the grant or the receipt back. */
  store.mutate((d) => {
    d.profiles.alice.bio = 'hello';
  });
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(after.profiles.alice.premium, true);
  assert.equal(after.profiles.alice.premiumUntil, 1234);
  assert.equal(after.profiles.alice.bio, 'hello');
  assert.ok(after.premiumRedemptions['gift:alice']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a stale document read before a grant can never be written back', () => {
  const { dir, file, store } = tempStore({ profiles: {}, premiumRedemptions: {} });
  /* A route reads the document... */
  const stale = store.load();
  /* ...another request commits a grant... */
  store.mutate((d) => {
    d.profiles.alice = { premium: true, premiumUntil: 4242 };
    d.premiumRedemptions['code:x'] = { id: 'code:x', kind: 'code', user: 'alice' };
  });
  /* ...and the first route changes its stale copy. The mutation reloads the
     current document, so the grant and receipt survive. */
  store.mutate((d) => {
    d.profiles.bob = { bio: 'hello' };
  });
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(after.profiles.alice.premium, true);
  assert.equal(after.profiles.alice.premiumUntil, 4242);
  assert.ok(after.premiumRedemptions['code:x']);
  assert.equal(after.profiles.bob.bio, 'hello');
  /* The stale snapshot is still stale: it was never written. */
  assert.equal(stale.profiles.alice, undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a chat write does not roll back a committed premium grant', () => {
  const { dir, file, store } = tempStore({ profiles: {}, chat: { general: [] } });
  store.mutate((d) => {
    d.profiles.alice = { premium: true, premiumUntil: 999 };
  });
  store.mutate((d) => {
    d.chat.general.push({ from: 'bob', text: 'hi' });
  });
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(after.profiles.alice.premium, true);
  assert.equal(after.chat.general.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a failed write is reported instead of being swallowed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-comm-'));
  /* The parent of the store file is a regular file, so the read finds no
     document but the atomic write cannot create its temporary file. */
  const blocker = path.join(dir, 'blocker');
  fs.writeFileSync(blocker, 'not a directory');
  const file = path.join(blocker, 'community.json');
  const errors = [];
  const store = createCommunityStore(file, (error) => errors.push(error));
  assert.throws(() => store.mutate((d) => { d.profiles.alice = {}; }), (error) => error instanceof CommunityStoreError);
  assert.equal(errors.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a mutation that cannot be written raises instead of reporting success', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-comm-'));
  const file = path.join(dir, 'community.json');
  fs.writeFileSync(file, JSON.stringify({ profiles: {} }));
  const store = createCommunityStore(file);
  fs.rmSync(file);
  fs.mkdirSync(file);
  assert.throws(() => store.mutate((d) => { d.profiles.alice = {}; }), (error) => error instanceof CommunityStoreError);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a mutation that throws leaves the document untouched', () => {
  const { dir, file, store } = tempStore({ profiles: { alice: {} } });
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => store.mutate((d) => {
    d.profiles.bob = { bio: 'never written' };
    throw new Error('refused');
  }), /refused/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an asynchronous change is refused so two writers cannot interleave', () => {
  const { dir, store } = tempStore({ profiles: {} });
  assert.throws(() => store.mutate(async (d) => { d.profiles.alice = {}; }), (error) => error instanceof CommunityStoreError);
  fs.rmSync(dir, { recursive: true, force: true });
});
