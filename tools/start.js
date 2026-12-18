'use strict';
// start-server.bat runs this: first Ledgerline's own PostgreSQL server (if setup made one), then Ledgerline itself.
const fs = require('node:fs'), path = require('node:path'), { spawnSync, spawn } = require('node:child_process');
const root = path.join(__dirname, '..'), envFile = path.join(root, 'server.env'), exe = n => process.platform === 'win32' ? n + '.exe' : n;
const env = Object.fromEntries(fs.readFileSync(envFile, 'utf8').split(/\r?\n/).map(l => l.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/)).filter(Boolean).map(m => [m[1], m[2].trim()]));
// Check server.env first, so a typing slip gets a plain explanation rather than “Invalid URL”.
const problems = [];
if(env.DATABASE_URL){ let u = null; try{ u = new URL(env.DATABASE_URL); }catch(e){}
  if(!u || !/^postgres(ql)?:$/.test(u.protocol)) problems.push('DATABASE_URL is not a database address. It should look like postgres://ledgerline:PASSWORD@localhost:5440/ledgerline' + (/^DATABASE_URL=/i.test(env.DATABASE_URL) ? ' — that line says “DATABASE_URL=” twice; it should say it once.' : '.'));
  else if(/YOUR_|CHANGE-ME/i.test(env.DATABASE_URL)) problems.push('DATABASE_URL still has a placeholder where the real password goes.'); }
for(const k of ['PUBLIC_URL', 'SALES_URL', 'APP_URL']) if(env[k] && !/^https?:\/\/[^\s]+$/.test(env[k])) problems.push(k + ' must start with https:// (or http://)' + (env[k].startsWith(k + '=') ? ' — that line says “' + k + '=” twice.' : '.'));
if(/CHANGE-ME/.test(env.APP_SECRET || '')) problems.push('APP_SECRET is still the example — setup.bat makes a real one.');
if(problems.length){ console.error('\n  server.env needs fixing first:\n' + problems.map(x => '   • ' + x).join('\n') + '\n\n  Easiest: make the line DATABASE_URL= (empty), save, and double-click setup.bat — it fills it in for you.\n'); process.exit(1); }
if(env.LL_PG_DATA && env.LL_PG_BIN){
  const pgctl = path.join(env.LL_PG_BIN, exe('pg_ctl')), log = path.join(path.dirname(env.LL_PG_DATA), 'postgres.log');
  if(!fs.existsSync(pgctl)){ console.error('\n  PostgreSQL’s programs are no longer at ' + env.LL_PG_BIN + '. Install PostgreSQL again, then run setup.bat and keep the\n  existing database — your data in ' + env.LL_PG_DATA + ' is safe.\n'); process.exit(1); }
  const conf = path.join(env.LL_PG_DATA, 'postgresql.conf');
  const MARK = "# Ledgerline's settings (v2)", txt = fs.existsSync(conf) ? fs.readFileSync(conf, 'utf8') : '';
  if(txt && !txt.includes(MARK)){ const port = ((txt.match(/^port\s*=\s*\d+/gm) || []).pop() || 'port = 5440').replace(/\D/g, '');
    fs.appendFileSync(conf, `\n${MARK} — appended last, so they win over anything earlier in this file\nlisten_addresses = 'localhost'\nport = ${port}\nunix_socket_directories = ''\nlogging_collector = off\n`); }
  if(spawnSync(pgctl, ['-D', env.LL_PG_DATA, 'status'], { stdio:'ignore' }).status !== 0){
    console.log('  Starting Ledgerline’s own PostgreSQL server…');
    if(spawnSync(pgctl, ['-D', env.LL_PG_DATA, '-l', log, '-w', 'start'], { stdio:'ignore' }).status !== 0){ let why = ''; try{ why = fs.readFileSync(log, 'utf8').trim().split('\n').slice(-4).join('\n    '); }catch(e){} console.error('\n  It could not start. PostgreSQL said:\n    ' + why + '\n  (full log: ' + log + ')\n'); process.exit(1); }
  }
}
const child = spawn(process.execPath, ['--env-file=' + envFile, '--disable-warning=ExperimentalWarning', path.join(root, 'server.js')], { stdio:'inherit', cwd:root });
child.on('exit', code => process.exit(code ?? 0));
for(const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
