'use strict';
// Forgotten a password? Double-click reset-password.bat on the computer where Ledgerline runs (it uses this computer's
// server.env, so only someone at this computer can do it). It gives one user — by default "admin" of your own company
// "main" — a temporary password that must be changed at the next sign-in, and signs that user out everywhere.
// Nothing else changes. Ledgerline can keep running while you do this.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), readline = require('node:readline');
const root = path.join(__dirname, '..'), envFile = path.join(root, 'server.env');
if(!fs.existsSync(envFile)){ console.log('\n  server.env was not found. Run this in the ledgerline-cloud folder on the computer where Ledgerline runs.\n'); process.exit(1); }
for(const l of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)){ const m = l.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/); if(m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim(); }
const loadConfig = require('../lib/config'), { Store } = require('../lib/store'), A = require('../lib/auth');
(async () => {
  const rl = readline.createInterface({ input:process.stdin }), lines = rl[Symbol.asyncIterator]();
  const ask = async (q, d) => { process.stdout.write(q + (d ? ' [' + d + ']' : '') + ': '); const r = await lines.next(); if(!process.stdin.isTTY) process.stdout.write('\n'); return (r.done ? '' : String(r.value)).trim() || d || ''; };
  const store = await new Store(loadConfig(process.env)).init();
  const done = async (msg, code = 0) => { console.log(msg); rl.close(); await store.close().catch(() => {}); process.exit(code); };
  console.log('\n  Reset a Ledgerline password\n');
  const code = (await ask('  Company code', 'main')).toLowerCase(), t = await store.getTenantByCode(code);
  if(!t) return done('\n  There is no company with the code “' + code + '” here.\n', 1);
  const users = await store.listUsers(t.id), login = (await ask('  Username', 'admin')).toLowerCase();
  const u = users.find(x => x.username === login) || users.find(x => (x.email || '').toLowerCase() === login);
  if(!u) return done('\n  “' + login + '” is not a user of ' + t.name + '. Its users: ' + users.map(x => x.username).join(', ') + '\n', 1);
  const temp = 'reset-' + crypto.randomBytes(5).toString('hex');
  await store.setUserFields(u.id, { password_hash:A.hashPassword(temp), must_change_password:1 });
  await store.deleteUserSessions(u.id);
  await done('\n  Done. Sign in to ' + t.name + ' (company code ' + t.code + ') as ' + u.username + ' with this temporary password:\n\n      ' + temp +
    '\n\n  You will be asked to choose a new password straight away.' + (u.disabled ? '\n  Note: this user is switched off — an administrator must switch it on again first.' : '') +
    '\n  Tip: save your new password somewhere safe, and keep the recovery codes Ledgerline shows you.\n');
})().catch(e => { console.error('\n  The password could not be reset: ' + e.message + '\n'); process.exit(1); });
