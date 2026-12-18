'use strict';
// ONLY for the desktop-app (.exe) plan. Not needed when Ledgerline runs on your laptop or AWS (server mode).
// Run it with Node.js — double-click make-keys.bat, or: node tools/make-keys.js (double-clicking this .js file opens Windows Script Host instead).
// Each run makes a brand-new random pair; it cannot recreate or reveal anyone else's keys.
// PRIVATE key: secret. Put it in your website's environment on Render (LICENSE_PRIVATE_KEY). Never share it, never put it in the .exe.
// PUBLIC key: goes into every Ledgerline.exe you build (LICENSE_PUBLIC_KEY), so the app only trusts licences from your website.
const L = require('../lib/license'), k = L.generateKeyPair();
console.log('\nLICENSE_PRIVATE_KEY=' + k.privateKey + '\nLICENSE_PUBLIC_KEY=' + k.publicKey +
  '\n\n1. In Render, add both lines to your website’s Environment (keep the private one secret).\n2. Build the app with the public key and your website’s address:\n   LICENSE_SERVER=https://<your-site>.onrender.com LICENSE_PUBLIC_KEY=' + k.publicKey + ' npm run build:exe\n   (on Windows, double-click build-ledgerline.bat instead)\n');
