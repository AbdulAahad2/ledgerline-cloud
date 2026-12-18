'use strict';
// Builds Ledgerline.exe for Windows (and optionally Linux). Run on your own computer:
//   LICENSE_SERVER=https://your-site.onrender.com LICENSE_PUBLIC_KEY=<from your licence console> node tools/build-exe.js [--linux]
// The public key comes from the owner console on your website (Licences). It is built in, so licences only work if they come from your site.
const fs = require('node:fs'), path = require('node:path'), { execFileSync, execSync } = require('node:child_process');
const root = path.join(__dirname, '..'), linux = process.argv.includes('--linux');
const server = (process.env.LICENSE_SERVER || '').replace(/\/$/, ''), publicKey = process.env.LICENSE_PUBLIC_KEY || '';
const stop = m => { console.error('\n  ' + m + '\n'); process.exit(1); };
const first = fs.readFileSync(path.join(root, 'server.js'), 'utf8').split('\n')[0].trim();
if(first !== "'use strict';") stop('server.js has been changed (it should start with \'use strict\';). Take a fresh server.js from the ledgerline-cloud zip — and turn on “File name extensions” in File Explorer, so server.js and server.env no longer look the same.');
if(server && !/^https?:\/\/[^\s]+$/.test(server)) stop('The website address must start with https:// — for example https://ledgerline.onrender.com');
if(publicKey){ try{ const k = require('node:crypto').createPublicKey({ key:Buffer.from(publicKey, 'base64'), format:'der', type:'spki' }); if(k.asymmetricKeyType !== 'ed25519') throw new Error(); }
  catch(e){ stop('That LICENSE_PUBLIC_KEY is incomplete. A public key starts with MCowBQYDK2VwAyEA and is 60 characters long, usually ending with “=”. Copy it again — every character.'); } }
if(!server || !publicKey) console.warn('Note: no website address or public key was given — this build can only run the Community edition.');
const pkgJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
fs.writeFileSync(path.join(root, 'lib', 'build-info.json'), JSON.stringify({ licenseServer:server, publicKey, version:pkgJson.version, builtAt:new Date().toISOString() }, null, 2));
const target = linux ? 'node22-linux-x64' : 'node22-win-x64', out = path.join(root, 'dist', linux ? 'ledgerline-linux' : 'Ledgerline.exe');
const bin = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'pkg.cmd' : 'pkg');
const args = [path.join(root, 'desktop.js'), '--targets', target, '--output', out, '--config', path.join(root, 'package.json')], exe = fs.existsSync(bin) ? bin : 'pkg';
if(process.platform === 'win32') execSync([exe].concat(args).map(a => '"' + a + '"').join(' '), { stdio:'inherit', cwd:root });   // .cmd files need the shell on Windows
else execFileSync(exe, args, { stdio:'inherit', cwd:root });
console.log('\nBuilt ' + out);
