/* Run from the repository with: node marketing/landing/share-card.cjs */
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const {brand} = require('../site/layout.cjs');

const assets = path.resolve(__dirname, '../../assets/landing');
const shared = fs.readFileSync(path.join(assets, '../styles/brand.css'), 'utf8')
  .replace(/\.\.\/brand\/([\w-]+\.woff2)/g, (_, file) => 'data:font/woff2;base64,' +
    fs.readFileSync(path.join(assets, '../brand', file)).toString('base64'));
function inlineImage(file, type) {
  return 'data:image/' + type + ';base64,' + fs.readFileSync(path.join(assets, file)).toString('base64');
}

(async () => {
  const browser = await chromium.launch({headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE});
  try {
    const page = await browser.newPage({viewport: {width: 1200, height: 630}});
    await page.setContent(`<!doctype html><html lang="en-GB"><meta charset="utf-8">
      <style>
        ${shared}
        * { box-sizing: border-box; }
        body { margin: 0; height: 630px; overflow: hidden; color: var(--text-primary); background: var(--surface-0); }
        main { position: relative; z-index: 1; width: 580px; padding: 64px 0 0 64px; }
        .logo { display: inline-flex; align-items: center; gap: var(--brand-gap); text-decoration: none;
          transform-origin: top left; transform: scale(1.65); }
        h1 { margin: 76px 0 32px; font-size: 72px; font-weight: 800; letter-spacing: -.058em; line-height: .99; }
        h1 em { color: var(--brand-fill); font-style: normal; }
        p { margin: 0; max-width: 420px; color: var(--text-secondary); font-size: 25px; line-height: 1.4; }
        .screen { position: absolute; top: 98px; left: 594px; width: 704px;
          border: 1px solid var(--border-strong); border-radius: 18px; padding: 8px; background: var(--surface-2);
          box-shadow: 0 28px 70px #03050ab3; transform: rotate(-3deg); }
        .screen img { display: block; width: 100%; border-radius: 10px; }
      </style>
      <main>
        ${brand()}
        <h1>You find the<br>bargains.<br><em>We track the<br>margins.</em></h1>
        <p>Stock, sales and profit tracking for UK resellers.</p>
      </main>
      <div class="screen"><img alt="RETRADE example dashboard" src="${inlineImage('open-dashboard-7d.webp', 'webp')}"></div>
      </html>`);
    await page.evaluate(() => Promise.all([...document.images].map(image => image.decode())));
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({path: path.join(assets, 'share-card.png')});
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
