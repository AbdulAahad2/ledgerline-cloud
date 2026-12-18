'use strict';
// Ledgerline on a desktop (the .exe): runs the server on this computer, keeps the data in the user's folder, and opens the browser.
// Other computers in the office can use it too, at this computer's address.
const os = require('node:os'), path = require('node:path'), fs = require('node:fs'), net = require('node:net'), { exec } = require('node:child_process');
process.removeAllListeners('warning'); process.on('warning', w => { if(w.name !== 'ExperimentalWarning') console.warn(w.message); });
let info = {}; try{ info = JSON.parse(fs.readFileSync(path.join(__dirname, 'lib', 'build-info.json'), 'utf8')); }catch(e){}
const home = process.env.LEDGERLINE_DATA || (process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Ledgerline') : path.join(os.homedir(), '.ledgerline'));
fs.mkdirSync(home, { recursive:true });
const port = Number(process.env.PORT || 8080), url = 'http://localhost:' + port;
const open = () => { if(process.env.LL_NO_BROWSER === '1') return; exec(process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`, () => {}); };
const probe = net.createServer().once('error', () => { console.log('Ledgerline is already running — opening it.'); open(); setTimeout(() => process.exit(0), 1500); })
  .once('listening', () => probe.close(() => {
    Object.assign(process.env, { LL_MODE:'desktop', DATA_DIR:home, PORT:String(port), PUBLIC_URL:process.env.PUBLIC_URL || url, BOOTSTRAP_ADMIN:'0', FX_AUTO:process.env.FX_AUTO || '0',
      LICENSE_SERVER:process.env.LICENSE_SERVER || info.licenseServer || '', LICENSE_PUBLIC_KEY:process.env.LICENSE_PUBLIC_KEY || info.publicKey || '', LL_VERSION:info.version || process.env.LL_VERSION || '1.0.0' });
    require('./server.js');
    const lan = Object.values(os.networkInterfaces()).flat().filter(n => n && n.family === 'IPv4' && !n.internal).map(n => 'http://' + n.address + ':' + port);
    console.log('\n  Ledgerline is running. Keep this window open while you use it.\n  On this computer: ' + url + (lan.length ? '\n  From other computers in the office: ' + lan.join('  ') : '') + '\n  Your data is kept in: ' + home + '\n');
    setTimeout(open, 1200);
  }));
probe.listen(port);
