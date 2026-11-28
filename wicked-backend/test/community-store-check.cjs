'use strict';
/* End-to-end check of the fail-closed community store.
   Run with the backend directory as the first argument:
     node community-store-check.cjs /opt/wicked/backend
   It builds a scratch copy of the backend with a corrupt community document,
   proves that reading raises and that nothing is written back, proves that a
   later write never rolls back a committed premium grant, and removes the
   scratch copy. */
const fs = require('fs');
const path = require('path');

const backendDir = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const scratch = path.join(backendDir, '.tmp-store-check');
const dataDir = path.join(scratch, 'data');
const commFile = path.join(dataDir, 'community.json');

fs.rmSync(scratch, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(path.join(scratch, 'lib'), { recursive: true });
for (const name of fs.readdirSync(backendDir)) {
  if (name.endsWith('.js') && name !== 'server.js') {
    fs.cpSync(path.join(backendDir, name), path.join(scratch, name));
  }
}
for (const file of fs.readdirSync(path.join(backendDir, 'lib'))) {
  if (file.endsWith('.js')) fs.cpSync(path.join(backendDir, 'lib', file), path.join(scratch, 'lib', file));
}
/* The scratch copy reuses the installed dependencies. */
try { fs.symlinkSync(path.join(backendDir, 'node_modules'), path.join(scratch, 'node_modules'), 'dir'); }
catch { fs.cpSync(path.join(backendDir, 'node_modules'), path.join(scratch, 'node_modules'), { recursive: true }); }

const corrupt = '{ "profiles": { "listener": { "premium": true } }, "premiumRedemptions": ';
fs.writeFileSync(commFile, corrupt);
const before = fs.readFileSync(commFile, 'utf8');

const community = require(path.join(scratch, 'community.js'));

let loadThrew = false;
try {
  community.load();
} catch (error) {
  loadThrew = true;
  console.log('load threw:', error.name, error.status);
}

/* The store has no snapshot write path any more: the only way to write is a
   mutation, and a mutation on a corrupt document must raise and leave the
   file untouched. */
let mutateThrew = false;
try {
  community.mutate((d) => { d.profiles.listener = { premium: false }; });
} catch (error) {
  mutateThrew = true;
  console.log('mutate threw:', error.name, error.status);
}
const after = fs.readFileSync(commFile, 'utf8');
console.log('file unchanged:', before === after);

fs.rmSync(commFile);
fs.writeFileSync(commFile, JSON.stringify({ profiles: {}, premiumRedemptions: {} }, null, 2));
/* A committed grant must survive a later write that reloads the document. */
community.mutate((d) => {
  d.profiles.listener = { premium: true, premiumUntil: 4242 };
  d.premiumRedemptions['gift:listener'] = { id: 'gift:listener', kind: 'gift', user: 'listener' };
});
community.mutate((d) => {
  d.profiles.listener.bio = 'hello';
});
const committed = JSON.parse(fs.readFileSync(commFile, 'utf8'));
const grantSurvived = committed.profiles.listener
  && committed.profiles.listener.premium === true
  && committed.profiles.listener.premiumUntil === 4242
  && committed.profiles.listener.bio === 'hello'
  && Boolean(committed.premiumRedemptions['gift:listener']);
console.log('committed grant survived a later write:', grantSurvived);

fs.rmSync(scratch, { recursive: true, force: true });

if (!loadThrew || !mutateThrew || before !== after || !grantSurvived) {
  console.error('FAIL: the community store was not handled fail-closed');
  process.exit(1);
}
console.log('PASS: a corrupt community store raises, is never overwritten, and a committed grant survives');
