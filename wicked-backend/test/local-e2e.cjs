'use strict';
/* Local end-to-end check of the v3.5.17 backend changes.
   Builds a scratch copy of the backend with its own data directory, starts it
   on a free port, and exercises the routes that the review findings were
   about. Never prints a session token. */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const backendDir = path.resolve(__dirname, '..');
const scratch = path.join(backendDir, '.tmp-local-e2e');
const dataDir = path.join(scratch, 'data');
const PORT = 5099;
const BASE = `http://127.0.0.1:${PORT}`;

fs.rmSync(scratch, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(path.join(scratch, 'lib'), { recursive: true });
for (const name of fs.readdirSync(backendDir)) {
  if (name.endsWith('.js')) {
    fs.cpSync(path.join(backendDir, name), path.join(scratch, name));
  }
}
fs.cpSync(path.join(backendDir, 'public'), path.join(scratch, 'public'), { recursive: true });
for (const file of fs.readdirSync(path.join(backendDir, 'lib'))) {
  if (file.endsWith('.js')) fs.cpSync(path.join(backendDir, 'lib', file), path.join(scratch, 'lib', file));
}
try { fs.symlinkSync(path.join(backendDir, 'node_modules'), path.join(scratch, 'node_modules'), 'dir'); }
catch { fs.cpSync(path.join(backendDir, 'node_modules'), path.join(scratch, 'node_modules'), { recursive: true }); }

const child = spawn(process.execPath, [path.join(scratch, 'server.js')], {
  env: { ...process.env, PORT: String(PORT), NODE_ENV: 'test', ADMIN_PASS: 'scratch-admin-pass', ADMIN_KEY: 'scratch-admin-key' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
child.stdout.on('data', (d) => { serverLog += d.toString(); });
child.stderr.on('data', (d) => { serverLog += d.toString(); });

function cleanup(code) {
  try { child.kill(); } catch {}
  fs.rmSync(scratch, { recursive: true, force: true });
  process.exit(code);
}

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${BASE}/api/status`);
      if (res.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

let adminCookie = '';
async function call(pathname, options = {}, cookie = '') {
  const res = await fetch(`${BASE}${pathname}`, {
    ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(options.headers || {}) },
  });
  let body = null;
  try { body = await res.json(); } catch {}
  const setCookie = res.headers.get('set-cookie');
  return { status: res.status, body, cookie: setCookie ? setCookie.split(';')[0] : '' };
}

(async () => {
  const out = {};
  if (!await waitForServer()) {
    console.error('server did not start:\n' + serverLog.slice(-2000));
    return cleanup(1);
  }

  /* The admin account is created from the environment on the first boot. */
  const adminLogin = await call('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'admin', password: 'scratch-admin-pass' }),
  });
  adminCookie = adminLogin.cookie;
  out.adminLogin = adminLogin.status;

  /* --- registration creates a community profile --- */
  const reg = await call('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ username: 'listener1', password: 'listener-pass-1' }),
  });
  out.register = reg.status;
  let userCookie = reg.cookie;
  if (!userCookie) {
    const login = await call('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'listener1', password: 'listener-pass-1' }),
    });
    userCookie = login.cookie;
  }
  const commAfterRegister = JSON.parse(fs.readFileSync(path.join(dataDir, 'community.json'), 'utf8'));
  out.profileCreatedOnRegister = Boolean(commAfterRegister.profiles.listener1);

  /* --- a timed admin grant never downgrades a lifetime entitlement --- */
  const lifetime = await call('/admin/api/premium-grant', {
    method: 'POST',
    body: JSON.stringify({ user: 'listener1', days: 'lifetime' }),
  }, adminCookie);
  out.lifetimeGrant = lifetime.status;
  const timed = await call('/admin/api/premium-grant', {
    method: 'POST',
    body: JSON.stringify({ user: 'listener1', days: 30 }),
  }, adminCookie);
  out.timedGrant = timed.status;
  const me = await call('/auth/me', {}, userCookie);
  out.lifetimePreserved = me.body && me.body.user && me.body.user.premium === true
    && me.body.user.premiumUntil === null;

  /* --- the premium request queue survives a failed grant --- */
  const request = await call('/api/premium/request', {
    method: 'POST',
    body: JSON.stringify({ message: 'please' }),
  }, userCookie);
  out.premiumRequest = request.status;
  /* Corrupt the community document so the grant cannot be committed. */
  const commFile = path.join(dataDir, 'community.json');
  const good = fs.readFileSync(commFile, 'utf8');
  fs.writeFileSync(commFile, '{ "profiles": {');
  const decide = await call('/admin/api/premium-request/decide', {
    method: 'POST',
    body: JSON.stringify({ user: 'listener1', decision: 'approve', days: 30 }),
  }, adminCookie);
  out.approveOnCorruptStore = decide.status;
  const requests = JSON.parse(fs.readFileSync(path.join(dataDir, 'premium-requests.json'), 'utf8'));
  const pending = requests.find((r) => r.user === 'listener1');
  out.requestStillPending = Boolean(pending) && pending.status === 'pending';
  fs.writeFileSync(commFile, good);

  /* The same request can now be approved, and the grant lands once. */
  const decideOk = await call('/admin/api/premium-request/decide', {
    method: 'POST',
    body: JSON.stringify({ user: 'listener1', decision: 'approve', days: 30 }),
  }, adminCookie);
  out.approveOk = decideOk.status;
  const requests2 = JSON.parse(fs.readFileSync(path.join(dataDir, 'premium-requests.json'), 'utf8'));
  out.requestApproved = (requests2.find((r) => r.user === 'listener1') || {}).status === 'approved';
  const commAfterApprove = JSON.parse(fs.readFileSync(commFile, 'utf8'));
  out.approvalReceipt = Object.values(commAfterApprove.premiumRedemptions || {})
    .some((row) => row.kind === 'admin' && row.user === 'listener1');

  /* --- a gift is redeemed automatically and is idempotent --- */
  const reg2 = await call('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ username: 'friend01', password: 'friend-pass-1' }),
  });
  let friendCookie = reg2.cookie;
  if (!friendCookie) {
    const login = await call('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'friend01', password: 'friend-pass-1' }),
    });
    friendCookie = login.cookie;
  }
  const requestId = `req-${Date.now()}-abcdef`;
  const gift = await call('/api/premium/gift', {
    method: 'POST',
    body: JSON.stringify({ user: 'friend01', days: 7, requestId }),
  }, userCookie);
  out.gift = gift.status;
  out.giftReceipt = Boolean(gift.body && gift.body.redemptionId);
  const repeat = await call('/api/premium/gift', {
    method: 'POST',
    body: JSON.stringify({ user: 'friend01', days: 7, requestId }),
  }, userCookie);
  out.giftRepeatAlreadyRedeemed = Boolean(repeat.body && repeat.body.alreadyRedeemed);

  /* --- a corrupt store answers 503, never 500 --- */
  const goodComm = fs.readFileSync(commFile, 'utf8');
  fs.writeFileSync(commFile, '{ "profiles": {');
  const brokenMe = await call('/auth/me', {}, userCookie);
  out.corruptStoreMe = brokenMe.status;
  const brokenGift = await call('/api/premium/gift', {
    method: 'POST',
    body: JSON.stringify({ user: 'friend01', days: 7, requestId: `req-${Date.now()}-zzzzzz` }),
  }, userCookie);
  out.corruptStoreGift = brokenGift.status;
  fs.writeFileSync(commFile, goodComm);

  console.log(JSON.stringify(out, null, 2));
  const failed = [];
  if (out.register !== 200) failed.push('register');
  if (!out.profileCreatedOnRegister) failed.push('profileCreatedOnRegister');
  if (out.lifetimeGrant !== 200 || out.timedGrant !== 200) failed.push('adminGrant');
  if (!out.lifetimePreserved) failed.push('lifetimePreserved');
  if (out.approveOnCorruptStore !== 503) failed.push('approveOnCorruptStore');
  if (!out.requestStillPending) failed.push('requestStillPending');
  if (out.approveOk !== 200 || !out.requestApproved) failed.push('approveOk');
  if (!out.approvalReceipt) failed.push('approvalReceipt');
  if (out.gift !== 200 || !out.giftReceipt) failed.push('gift');
  if (!out.giftRepeatAlreadyRedeemed) failed.push('giftRepeat');
  if (out.corruptStoreMe !== 503) failed.push('corruptStoreMe');
  if (out.corruptStoreGift !== 503) failed.push('corruptStoreGift');
  if (failed.length) {
    console.error('FAILED: ' + failed.join(', '));
    console.error(serverLog.slice(-3000));
    return cleanup(1);
  }
  console.log('PASS: local backend end-to-end checks');
  return cleanup(0);
})().catch((error) => {
  console.error(error);
  console.error(serverLog.slice(-3000));
  cleanup(1);
});
