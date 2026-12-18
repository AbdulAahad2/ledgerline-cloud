'use strict';
// First-time setup on this computer (double-click setup.bat). It fills in server.env — a real secret, your email, the
// address — and prepares the data. First it looks for PostgreSQL servers already running here (Odoo installs its own) and
// lists them; Ledgerline never touches those unless you choose to. The choices:
//   1  simple files — nothing to install
//   2  an existing PostgreSQL server — Ledgerline gets its own user and databases on it
//   3  Ledgerline's own PostgreSQL server — separate data folder, its own free port, reachable only from this computer
// Safe to run again: what is set up is kept unless you say otherwise.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), net = require('node:net'), crypto = require('node:crypto'), readline = require('node:readline'), { spawnSync } = require('node:child_process');
const root = path.join(__dirname, '..'), envFile = path.join(root, 'server.env'), WIN = process.platform === 'win32', exe = n => WIN ? n + '.exe' : n;
const START = WIN ? 'double-click start-server.bat' : 'run ./start-server.sh (or sudo ./install-service.sh to start it with the computer)';

// Is a PostgreSQL server answering on this port? (It answers an SSL request with S or N.)
const probe = port => new Promise(ok => { const s = net.connect({ host:'127.0.0.1', port }); let done = false; const end = v => { if(!done){ done = true; s.destroy(); ok(v); } };
  s.setTimeout(800, () => end(false)); s.on('error', () => end(false)); s.on('connect', () => s.write(Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]))); s.on('data', d => end(d[0] === 83 || d[0] === 78)); });
const inUse = port => new Promise(ok => { const s = net.connect({ host:'127.0.0.1', port }); s.setTimeout(600, () => { s.destroy(); ok(true); }); s.on('error', () => ok(false)); s.on('connect', () => { s.destroy(); ok(true); }); });
async function runningPostgres(){
  const ports = [...new Set([...Array.from({ length:301 }, (_, i) => 5300 + i), 5432])], found = [];
  for(let i = 0; i < ports.length; i += 50) found.push(...(await Promise.all(ports.slice(i, i + 50).map(async p => (await probe(p)) ? p : 0))).filter(Boolean));
  return found.sort((a, b) => a - b);
}
// PostgreSQL's program files: a normal installation first; the copy that comes with Odoo only as a last resort.
function pgPrograms(){
  const found = [], add = d => { if(d && fs.existsSync(path.join(d, exe('initdb'))) && fs.existsSync(path.join(d, exe('pg_ctl'))) && !found.includes(d)) found.push(d); };
  const versions = base => { try{ return fs.readdirSync(base).map(v => path.join(base, v)).sort((a, b) => parseFloat(path.basename(b)) - parseFloat(path.basename(a))); }catch(e){ return []; } };
  const pfs = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], 'C:\\Program Files'].filter(Boolean);
  if(WIN) pfs.forEach(pf => versions(path.join(pf, 'PostgreSQL')).forEach(d => add(path.join(d, 'bin'))));
  else { versions('/usr/lib/postgresql').forEach(d => add(path.join(d, 'bin'))); ['/usr/local/bin', '/opt/homebrew/bin', '/usr/bin'].forEach(add); }
  (process.env.PATH || '').split(path.delimiter).forEach(add);
  if(WIN) pfs.forEach(pf => { try{ fs.readdirSync(pf).filter(n => /^odoo/i.test(n)).forEach(n => add(path.join(pf, n, 'PostgreSQL', 'bin'))); }catch(e){} });
  return found;
}

// Ledgerline's own server lost its passwords (server.env was replaced): for a few seconds, allow sign-in without a password
// from this computer only, set a new admin password, then lock it again exactly as before. All data is kept.
async function repairOwn(bin, pgdata, log, port){
  const pgctl = path.join(bin, exe('pg_ctl')), hba = path.join(pgdata, 'pg_hba.conf'), keep = fs.readFileSync(hba, 'utf8');
  const run = args => spawnSync(pgctl, ['-D', pgdata, ...args], { stdio:'ignore' }).status;
  run(['stop', '-m', 'fast', '-w']);                                            // fine if it was not running
  fs.writeFileSync(hba, '# temporary — setup is setting new passwords\nhost all all 127.0.0.1/32 trust\nhost all all ::1/128 trust\n');
  try{
    if(run(['-l', log, '-w', 'start']) !== 0) throw new Error('it would not start — see ' + log);
    const { Client } = require('pg'), admin = crypto.randomBytes(18).toString('hex'), c = new Client({ host:'localhost', port, user:'ll_admin', database:'postgres' });
    await c.connect(); await c.query("ALTER ROLE ll_admin WITH PASSWORD '" + admin + "'"); await c.end();   // hex only: nothing to escape
    return admin;
  }finally{ fs.writeFileSync(hba, keep); run(['stop', '-m', 'fast', '-w']); run(['-l', log, '-w', 'start']); }   // locked again, exactly as before
}

const LL_MARK = "# Ledgerline's settings (v2)";
const llBlock = port => `\n${LL_MARK} — appended last, so they win over anything earlier in this file\nlisten_addresses = 'localhost'\nport = ${port}\nunix_socket_directories = ''   # network port only: no file in a system folder this user may not write to\nlogging_collector = off        # messages go to postgres.log, where setup and start-up can show them\n`;
const ensureBlock = (conf, port) => { if(!fs.readFileSync(conf, 'utf8').includes(LL_MARK)) fs.appendFileSync(conf, llBlock(port)); };
// the last lines of postgres.log — or, if PostgreSQL was writing to its own log folder, of the newest file there
const tail = (f, pgdata) => { const last = p => { try{ return fs.readFileSync(p, 'utf8').trim().split('\n').slice(-4).join('\n    '); }catch(e){ return ''; } };
  let t = last(f);
  if(pgdata && (!t || /logging collector/.test(t))){ try{ const d = path.join(pgdata, 'log'), n = fs.readdirSync(d).map(x => path.join(d, x)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]; if(n) t = last(n) || t; }catch(e){} }
  return t || '(nothing in the log)'; };

(async () => {
  const rl = readline.createInterface({ input:process.stdin }), lines = rl[Symbol.asyncIterator]();      // answers are queued, so none is lost
  const ask = async (q, d) => { process.stdout.write(q + (d ? ' [' + d + ']' : '') + ': '); const r = await lines.next(); const a = (r.done ? '' : String(r.value)).trim(); if(!process.stdin.isTTY) process.stdout.write('\n'); return a || d || ''; };
  const quit = (msg, code = 1) => { console.log(msg); rl.close(); process.exit(code); };
  if(!fs.existsSync(envFile)) fs.copyFileSync(path.join(root, 'server.env.example'), envFile);
  let env = fs.readFileSync(envFile, 'utf8').replace(/\r\n/g, '\n');
  const get = k => ((env.match(new RegExp('^' + k + '=(.*)$', 'm')) || [])[1] || '').trim();
  const set = (k, v) => { env = new RegExp('^' + k + '=', 'm').test(env) ? env.replace(new RegExp('^' + k + '=.*$', 'm'), () => k + '=' + v) : env.replace(/\n*$/, '\n') + k + '=' + v + '\n'; };
  const save = () => fs.writeFileSync(envFile, env);
  console.log('\n  Ledgerline setup — this fills in server.env for you.\n');
  if(!get('APP_SECRET') || /CHANGE-ME/.test(get('APP_SECRET'))){ set('APP_SECRET', crypto.randomBytes(32).toString('hex')); console.log('  ✓ Made a secret key (APP_SECRET). Keep it as it is once Ledgerline is in use.'); }
  if(!get('OWNER_EMAIL') || /example\.com$/.test(get('OWNER_EMAIL'))){ const e = await ask('  Your email — codes for the owner console are sent here'); if(e) set('OWNER_EMAIL', e); }
  const port = get('PORT') || '8080';
  if(!get('PUBLIC_URL') || /example\.com/.test(get('PUBLIC_URL'))){ set('PUBLIC_URL', 'http://localhost:' + port); console.log('  ✓ Address set to http://localhost:' + port + ' for now — change PUBLIC_URL once you have your fixed address.'); }
  if(!WIN && /^[A-Za-z]:\\/.test(get('DATA_DIR'))){ set('DATA_DIR', path.join(os.homedir(), 'ledgerline-data')); console.log('  ✓ Data folder set to ' + get('DATA_DIR') + ' (the example had a Windows path).'); }
  const dataDir = get('DATA_DIR') || path.join(root, 'data');

  console.log('\n  Looking for PostgreSQL servers already running on this computer…');
  const running = await runningPostgres(), programs = pgPrograms();
  const realPg = u => { try{ return /^postgres(ql)?:$/.test(new URL(u).protocol) && !/YOUR_|CHANGE-ME/i.test(u); }catch(e){ return false; } };   // a broken or placeholder address counts as not set up
  const url = get('DATABASE_URL'), pgNow = !!url && realPg(url), ownNow = !!get('LL_PG_DATA') && pgNow,   // a half-finished setup (no DATABASE_URL yet) is not 'set up'
        ownPort = ownNow && Number((url.match(/:(\d+)\//) || [])[1]);
  const others = running.filter(p => p !== ownPort);
  console.log(others.length ? '  Found PostgreSQL on port' + (others.length > 1 ? 's ' : ' ') + others.join(', ') + ' — perhaps Odoo’s or another program’s. Ledgerline leaves ' + (others.length > 1 ? 'them' : 'it') + ' alone unless you choose 2.'
    : '  None found (besides Ledgerline’s own, if it has one).');
  console.log('\n  Where should Ledgerline keep its data?\n    1  Simple files on this computer — nothing to install\n    2  An existing PostgreSQL server — Ledgerline gets its own user and databases on it\n    3  Ledgerline’s own PostgreSQL server — separate from Odoo and everything else, on its own port' + (programs.length ? '' : ' (needs PostgreSQL installed)') + '\n');
  const now = ownNow ? '3' : pgNow ? '2' : '1', recommended = programs.length ? '3' : '1';
  const choice = await ask('  Choose 1, 2 or 3', ownNow || pgNow ? now : recommended);
  if(choice === now && now !== '1' && !/^n/i.test(await ask('  This is already set up. Keep it as it is? (y/n)', 'y'))){
    console.log('  ✓ Keeping the database that is already set up.');
    if(now === '3'){ const r = spawnSync(path.join(get('LL_PG_BIN'), exe('pg_ctl')), ['-D', get('LL_PG_DATA'), 'status'], { stdio:'ignore' }); console.log(r.status === 0 ? '  ✓ Ledgerline’s own PostgreSQL server is running.' : '  It is not running right now — ' + (WIN ? 'start-server.bat' : './start-server.sh') + ' starts it.'); }
    save(); return quit('\n  Done. Now ' + START + '.\n', 0);
  }
  if(choice !== now && (ownNow || pgNow) && !/^y/i.test(await ask('  Data already in the current database will NOT move across. Change anyway? (y/n)', 'n'))){ save(); return quit('\n  Nothing changed. Now ' + START + '.\n', 0); }

  let pg = null;                                                        // how to reach a server as an administrator
  if(choice === '2'){
    const host = await ask('  PostgreSQL computer', 'localhost'), pgPort = await ask('  Its port', String(others[0] || 5432));
    if(others.length && others.includes(Number(pgPort))) console.log('  Note: if this server belongs to Odoo, removing or upgrading Odoo could affect Ledgerline’s data too. Choice 3 avoids that.');
    pg = { host, port:Number(pgPort), user:await ask('  Its admin user', 'postgres'), password:await ask('  That user’s password (the one chosen when PostgreSQL was installed)') };
  } else if(choice === '3'){
    if(!programs.length) return quit('\n  PostgreSQL’s program files were not found on this computer. Install PostgreSQL from postgresql.org — during installation\n  pick a port that is not ' + (others.join(' or ') || '5432') + ' — then run setup again. Or choose 1 (simple files).\n');
    const bin = programs[0], pgdata = path.join(dataDir, 'postgres'), conf = path.join(pgdata, 'postgresql.conf'), log = path.join(dataDir, 'postgres.log');
    if(/odoo/i.test(bin)) console.log('  Using the PostgreSQL programs that came with Odoo (' + bin + ') to run a SEPARATE server. Ledgerline’s data stays in\n  its own folder; if you ever remove Odoo, install PostgreSQL from postgresql.org and run setup again.');
    let adminPass = get('LL_PG_ADMIN_PASSWORD'), ownPortNew;
    if(fs.existsSync(path.join(pgdata, 'PG_VERSION'))){
      ownPortNew = Number(((fs.readFileSync(conf, 'utf8').match(/^port\s*=\s*\d+/gm) || []).pop() || '').replace(/\D/g, ''));
      console.log('  ✓ Ledgerline’s own server already exists (port ' + ownPortNew + ').');
      if(!adminPass){
        console.log('  Its passwords are not in server.env (it was probably replaced). Setup can give it new passwords and keep everything in it.');
        if(/^n/i.test(await ask('  Set new passwords and keep all its data? (y/n)', 'y'))) return quit('\n  Nothing changed. To start fresh instead: restart the computer, rename ' + pgdata + ' (for example to postgres-old), and run setup again.\n');
        try{ adminPass = await repairOwn(bin, pgdata, log, ownPortNew); }catch(e){ return quit('\n  The passwords could not be reset: ' + e.message + '\n'); }
        set('LL_PG_ADMIN_PASSWORD', adminPass); set('LL_PG_DATA', pgdata); set('LL_PG_BIN', bin); save();
        console.log('  ✓ New passwords set. Everything in it is kept.');
      }
    } else {
      ownPortNew = 5440; while(ownPortNew < 5600 && (running.includes(ownPortNew) || await inUse(ownPortNew))) ownPortNew++;
      adminPass = crypto.randomBytes(18).toString('hex');
      const pw = path.join(os.tmpdir(), 'll-pg-' + crypto.randomBytes(6).toString('hex')); fs.writeFileSync(pw, adminPass + '\n', { mode:0o600 });
      fs.mkdirSync(dataDir, { recursive:true });
      console.log('  Creating Ledgerline’s own PostgreSQL server in ' + pgdata + ' (port ' + ownPortNew + ')…');
      const r = spawnSync(path.join(bin, exe('initdb')), ['-D', pgdata, '-U', 'll_admin', '--pwfile=' + pw, '-A', 'scram-sha-256', '-E', 'UTF8', '--no-locale'], { encoding:'utf8' });
      fs.rmSync(pw, { force:true });
      if(r.status !== 0) return quit('\n  It could not be created: ' + String(r.stderr || r.stdout || r.error || '').trim().split('\n').slice(-2).join(' ') + '\n');
      ensureBlock(conf, ownPortNew);
      set('LL_PG_ADMIN_PASSWORD', adminPass); set('LL_PG_DATA', pgdata); set('LL_PG_BIN', bin); save();     // saved at once: the server exists now
    }
    ensureBlock(conf, ownPortNew);                                               // servers made by an earlier setup get it too
    const pgctl = path.join(bin, exe('pg_ctl'));
    if(spawnSync(pgctl, ['-D', pgdata, 'status'], { stdio:'ignore' }).status !== 0 && spawnSync(pgctl, ['-D', pgdata, '-l', log, '-w', 'start'], { stdio:'ignore' }).status !== 0)
      return quit('\n  Ledgerline’s own server could not start. PostgreSQL said:\n    ' + tail(log, pgdata) + '\n  (full log: ' + log + ')\n');
    set('LL_PG_DATA', pgdata); set('LL_PG_BIN', bin);
    pg = { host:'localhost', port:ownPortNew, user:'ll_admin', password:adminPass };
  }
  if(pg){
    const { Client } = require('pg'), pass = crypto.randomBytes(18).toString('hex'), c = new Client({ ...pg, database:'postgres' });
    try{ await c.connect(); }catch(e){ return quit('\n  Could not sign in to PostgreSQL: ' + e.message + '\n  Check the port and password, or run setup again and choose another option.\n'); }
    const exists = (await c.query("SELECT 1 FROM pg_roles WHERE rolname='ledgerline'")).rows.length;
    await c.query((exists ? 'ALTER ROLE ledgerline WITH LOGIN CREATEDB NOSUPERUSER PASSWORD ' : 'CREATE ROLE ledgerline LOGIN CREATEDB NOSUPERUSER PASSWORD ') + "'" + pass + "'");   // hex only: nothing to escape
    if(!(await c.query("SELECT 1 FROM pg_database WHERE datname='ledgerline'")).rows.length) await c.query('CREATE DATABASE ledgerline OWNER ledgerline');
    await c.end();
    set('DATABASE_URL', 'postgres://ledgerline:' + pass + '@' + pg.host + ':' + pg.port + '/ledgerline');
    if(choice === '2'){ for(const k of ['LL_PG_DATA', 'LL_PG_BIN']) set(k, ''); }
    console.log('  ✓ PostgreSQL is ready on port ' + pg.port + ': Ledgerline’s own user (with a password made for it, and no power over anything else) and its database.');
  } else { set('DATABASE_URL', ''); for(const k of ['LL_PG_DATA', 'LL_PG_BIN']) set(k, ''); console.log('  ✓ Ledgerline will keep its data as files in ' + dataDir + '.'); }
  save();
  quit('\n  Done. Now ' + START + ', then open http://localhost:' + port + '/login\n  Company code main, user admin, password admin — you will choose your own straight away.\n', 0);
})().catch(e => { console.error('\n  Setup stopped: ' + e.message + '\n'); process.exit(1); });
