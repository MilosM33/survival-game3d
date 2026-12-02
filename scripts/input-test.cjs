// Drives the game with real keyboard and mouse events: pick up, gather, chop, craft, build, eat.
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message + (e.stack || '').slice(0, 300)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(process.env.URL || 'http://localhost:5173/');
  await page.waitForSelector('#title:not(.hidden)', { timeout: 120000 });
  await page.evaluate(() => localStorage.clear());
  await page.click('#btn-new');
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__stranded.intro.finish());
  await page.waitForTimeout(1500);
  // aim at an entity: stand 1.6 m away and look at its focus point
  const aimAt = (type) => page.evaluate((type) => {
    const g = window.__stranded;
    const p = g.player.pos;
    const list = [...g.world.entities.values()].filter((e) => e.type === type && !e.removed && !e.depletedUntil && g.world.terrain.height(e.pos.x, e.pos.z) > 1);
    list.sort((a, b) => a.pos.distanceTo(p) - b.pos.distanceTo(p));
    const e = list[0];
    const V = p.constructor;
    let best = null;
    for (let a = 0; a < 16; a++) {
      const ang = (a / 16) * Math.PI * 2;
      const q = new V(e.pos.x + Math.cos(ang) * 1.6, 0, e.pos.z + Math.sin(ang) * 1.6);
      q.y = g.world.terrain.height(q.x, q.z);
      if (q.y < 0.5) continue;
      g.player.teleport(q);
      const fx = e.pos.x - q.x, fz = e.pos.z - q.z;
      g.player.yaw = Math.atan2(-fx, -fz);
      const eye = g.player.eye;
      g.player.pitch = Math.atan2(e.pos.y + e.focusY - eye.y, Math.hypot(fx, fz));
      const t = g.findTarget();
      if (t && t.kind === 'entity' && t.e === e) { best = e.id; break; }
    }
    return best;
  }, type);
  const press = async (key, n = 1, wait = 400) => { for (let i = 0; i < n; i++) { await page.keyboard.press(key); await page.waitForTimeout(wait); } };
  const inv = (id) => page.evaluate((id) => window.__stranded.inv.count(id), id);
  const report = {};
  for (const type of ['stick', 'stone']) {
    for (let k = 0; k < 4; k++) { const id = await aimAt(type); if (id) await press('KeyE', 1, 700); }
    report[type] = await inv(type);
  }
  { const id = await aimAt('grass'); report.grassTarget = id; await press('KeyE', 1, 6000); report.fiber = await inv('fiber'); }
  // craft through the panel with real clicks
  await page.evaluate(() => { const g = window.__stranded; g.give('fiber', 6); g.give('stick', 4); g.give('stone', 2); g.give('palm_leaf', 6); g.give('log', 2); });
  await press('Tab', 1, 800);
  report.fiberBeforeRope = await inv('fiber');
  for (let i = 0; i < 3; i++) { await page.click('button[data-r="rope"]', { timeout: 3000 }).catch(() => {}); await page.waitForTimeout(300); }
  await page.click('button[data-r="stone_axe"]', { timeout: 3000 }).catch(() => {});
  report.axe = await inv('stone_axe');
  await page.screenshot({ path: 'screenshots/20-craft.png' });
  await press('Tab', 1, 600);
  // equip the axe and chop a tree with real mouse clicks
  await page.evaluate(() => { const g = window.__stranded; const i = g.inv.firstIndex('stone_axe'); g.inv.swap(i, 0); g.hotbarIndex = 0; g.stats.stamina = 100; });
  report.treeTarget = await aimAt('tree');
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'screenshots/21-chop.png' });
  for (let i = 0; i < 10; i++) { await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(1500); await page.evaluate(() => { window.__stranded.stats.stamina = 100; }); }
  report.logs = await inv('log');
  // build a campfire with the placement ghost
  await page.evaluate(() => { const g = window.__stranded; g.give('stone', 5); g.give('stick', 4); g.player.pitch = -0.3; });
  await press('Tab', 1, 800);
  await page.click('button[data-b="campfire"]');
  await page.waitForTimeout(1500);
  report.ghost = await page.evaluate(() => ({ valid: window.__stranded.build?.valid }));
  await page.screenshot({ path: 'screenshots/22-ghost.png' });
  await page.mouse.down(); await page.mouse.up();
  await page.waitForTimeout(1200);
  report.structures = await page.evaluate(() => window.__stranded.structures.list.map((s) => s.type));
  // eat a snack bar from the hotbar
  await page.evaluate(() => { const g = window.__stranded; g.give('snack', 1); const i = g.inv.firstIndex('snack'); g.inv.swap(i, 1); g.stats.hunger = 50; });
  await press('Digit2', 1, 500);
  await page.mouse.down(); await page.mouse.up();
  await page.waitForTimeout(1000);
  report.hunger = await page.evaluate(() => Math.round(window.__stranded.stats.hunger));
  // save and reload, then continue
  report.saved = await page.evaluate(() => { const g = window.__stranded; g.save(); return !!localStorage.getItem('stranded.save.v1'); });
  await page.reload();
  await page.waitForSelector('#title:not(.hidden)', { timeout: 120000 });
  report.continueVisible = await page.evaluate(() => !document.getElementById('btn-continue').classList.contains('hidden'));
  await page.click('#btn-continue');
  await page.waitForTimeout(1500);
  report.afterLoad = await page.evaluate(() => { const g = window.__stranded; return { state: g.state, axe: g.inv.count('stone_axe'), structures: g.structures.list.length, sticks: g.inv.count('stick') }; });
  console.log(JSON.stringify(report, null, 1));
  console.log('ERRORS:\n' + errors.join('\n'));
  await browser.close();
})();
