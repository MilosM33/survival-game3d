// Headless smoke test: loads the game, starts a new game, skips the intro, and checks for errors.
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.type() + ': ' + m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const t0 = Date.now();
  await page.goto(process.env.URL || 'http://localhost:5173/');
  await page.waitForSelector('#title:not(.hidden)', { timeout: 120000 });
  console.log('title after', Date.now() - t0, 'ms');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'screenshots/01-title.png' });
  await page.click('#btn-new');
  await page.waitForTimeout(4000);
  await page.screenshot({ path: 'screenshots/02-intro.png' });
  await page.evaluate(() => { const g = window.__stranded; g.intro.t = 12.5; });
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'screenshots/03-intro-fire.png' });
  await page.evaluate(() => window.__stranded.intro.finish());
  await page.waitForTimeout(3000);
  await page.screenshot({ path: 'screenshots/04-beach.png' });
  const info = await page.evaluate(() => { const g = window.__stranded; return { state: g.state, pos: g.player.pos.toArray().map(v=>+v.toFixed(1)), time: g.time, obj: g.quests.current.id, calls: g.renderer.info.render.calls, tris: g.renderer.info.render.triangles }; });
  console.log(JSON.stringify(info));
  console.log('ERRORS:\n' + errors.slice(0, 30).join('\n'));
  await browser.close();
})();
