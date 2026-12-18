'use strict';
const loadConfig = require('./lib/config'), { createApp } = require('./lib/app');
(async()=>{
const cfg = loadConfig(), app = await createApp(cfg);
app.server.listen(cfg.port, ()=>{ if(cfg.mode === 'website') console.log(`${cfg.productName} website is running on ${cfg.publicUrl} (port ${cfg.port}) — pages and the Get Ledgerline form; requests are emailed to the owner.`); else if(cfg.mode !== 'desktop') console.log(`${cfg.productName} is running on ${cfg.publicUrl} (port ${cfg.port}) — your own company is “main”; the owner console is at /owner`); });   // the desktop app prints its own, simpler message
for(const sig of ['SIGINT','SIGTERM']) process.on(sig, ()=>{ console.log('Shutting down…'); app.close().then(()=>process.exit(0)); });
process.on('unhandledRejection', e => console.error('A background task failed and was skipped — Ledgerline keeps running:', (e && e.message) || e));   // e.g. the database briefly unreachable
})().catch(e=>{ console.error('Could not start:', e.message); process.exit(1); });
