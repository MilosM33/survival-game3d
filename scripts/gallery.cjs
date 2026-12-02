// Close-up screenshots of individual models, for checking model detail.
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(process.env.URL || 'http://localhost:5173/');
  await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
  await page.evaluate(() => localStorage.clear());
  await page.click('#btn-new');
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__stranded.intro.finish());
  await page.waitForTimeout(1500);
  const shot = async (name, fn, wait = 6000) => { await page.evaluate(fn); await page.waitForTimeout(wait); await page.screenshot({ path: `screenshots/gallery-${name}.png`, timeout: 180000 }); };
  const lookAt = `(g, from, to) => { g.player.teleport(from); g.player.yaw = Math.atan2(-(to.x - from.x), -(to.z - from.z)); g.player.pitch = Math.atan2(to.y - (from.y + 1.6), Math.hypot(to.x - from.x, to.z - from.z)); }`;
  await page.evaluate(`window.__look = ${lookAt}`);
  await shot('1-animals', () => {
    const g = window.__stranded; const M = g.debug.models; const T = g.world.terrain; const L = g.world.layout;
    const V = L.wake.constructor;
    const base = L.wake.clone().add(new V(14, 0, -10));
    const put = (geo, dx, dz, rot, lift = 0) => { const m = M.mesh(geo); const x = base.x + dx, z = base.z + dz; m.position.set(x, T.height(x, z) + lift, z); m.rotation.y = rot; g.scene.add(m); };
    put(M.boar(), -2.6, 0, 2.2); put(M.dog(), -0.8, 0.3, 2.4); put(M.crab(), 0.4, 1.2, 2.6); put(M.shark(), 2.2, -0.6, 2.0, 0.55); put(M.fishMesh(), 0.9, 1.6, 1.2, 0.1);
    put(M.crate(), -3.6, -1.6, 0.4); put(M.campfire(), 0.2, -1.8, 0); put(M.rock(51, 0.9), 3.6, 1.4, 0);
    g.time = 11; g.hotbarIndex = 5;
    const from = base.clone().add(new V(0.6, 0, 5.2)); from.y = T.height(from.x, from.z);
    window.__look(g, from, new V(base.x, T.height(base.x, base.z) + 0.6, base.z));
    const info = g.renderer.info; window.__tri = info.render.triangles;
  });
  for (const [name, type, dist, up] of [['2-tree', 'tree', 7.5, 3.2], ['3-palm', 'palm', 9, 5.5], ['4-bush', 'berry_bush', 2.6, 0.6], ['5-boulder', 'boulder', 3.6, 0.7]]) {
    await shot(name, new Function(`
      const g = window.__stranded; const T = g.world.terrain;
      const list = [...g.world.entities.values()].filter((e) => e.type === '${type}' && !e.removed && e.pos.z > -400);
      const e = list[Math.floor(list.length / 2)];
      const V = e.pos.constructor;
      const from = e.pos.clone().add(new V(${dist} * 0.7, 0, ${dist} * 0.7)); from.y = T.height(from.x, from.z);
      window.__look(g, from, e.pos.clone().add(new V(0, ${up}, 0)));
      g.time = 10.5; g.hotbarIndex = 5;
    `));
  }
  await shot('6-helicopter', () => {
    const g = window.__stranded; const L = g.world.layout; const V = L.peak.constructor; const pad = L.helipad;
    g.tower.heliState = 'landed'; g.tower.heli.visible = true; g.tower.heli.position.set(pad.x, pad.y + 0.2, pad.z); g.tower.heli.rotation.y = 0.6;
    const p = pad.clone().add(new V(9, 0, 7));
    window.__look(g, p, pad.clone().add(new V(0, 1.8, -1)));
    g.time = 24 + 10;
  }, 9000);
  await shot('7-raft', () => {
    const g = window.__stranded; const L = g.world.layout; const V = L.peak.constructor;
    g.raft.stage = 4; g.raft.rebuild();
    const p = L.raftSite.clone().add(new V(-6, 0, 6)); p.y = g.world.terrain.height(p.x, p.z);
    window.__look(g, p, L.raftSite.clone().add(new V(0, 2, 0)));
    g.time = 24 + 10; g.give('stone_axe', 1); g.hotbarIndex = g.inv.firstIndex('stone_axe');
  }, 9000);
  const stats = await page.evaluate(() => { const g = window.__stranded; return { tris: g.renderer.info.render.triangles, calls: g.renderer.info.render.calls, fps: g.__fps }; });
  console.log('STATS', JSON.stringify(stats));
  console.log('ERRORS:\n' + errors.join('\n'));
  await browser.close();
})();
