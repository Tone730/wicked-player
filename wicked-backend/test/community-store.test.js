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
  assert.equal(store.save({ profiles: {} }), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a profile that is not a plain object is rejected', () => {
  const { dir, store } = tempStore({ profiles: { alice: [] } });
  assert.throws(() => store.load(), (error) => error instanceof CommunityStoreError);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a broken document is never overwritten with an empty one', () => {
  const { dir, file, store } = tempStore({ profiles: { alice: [] } });
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => store.load(), (error) => error instanceof CommunityStoreError);
  assert.throws(() => store.mutate((d) => { d.profiles.bob = {}; }), (error) => error instanceof CommunityStoreError);
  /* A direct save must not replace the broken document either. */
  assert.equal(store.save({ profiles: {} }), false);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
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
  const file = path.join(dir, 'community.json');
  fs.writeFileSync(file, JSON.stringify({ profiles: {} }));
  const errors = [];
  const store = createCommunityStore(file, (error) => errors.push(error));
  /* Replace the file with a directory so the atomic write cannot succeed. */
  fs.rmSync(file);
  fs.mkdirSync(file);
  assert.equal(store.save({ profiles: {} }), false);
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
