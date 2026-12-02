// Takes a set of showcase screenshots at key story locations.
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto(process.env.URL || 'http://localhost:5173/');
  const t0 = Date.now();
  await page.waitForSelector('#title:not(.hidden)', { timeout: 180000 });
  console.log('load ms', Date.now() - t0);
  await page.evaluate(() => localStorage.clear());
  await page.click('#btn-new');
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__stranded.intro.finish());
  await page.waitForTimeout(1500);
  const shot = async (name, fn, wait = 2500) => { await page.evaluate(fn); await page.waitForTimeout(wait + 2500); await page.screenshot({ path: `screenshots/tour-${name}.png`, timeout: 180000 }); };
  // tree chop check
  const chop = await page.evaluate(() => {
    const g = window.__stranded;
    g.give('stone_axe', 1); g.hotbarIndex = g.inv.firstIndex('stone_axe');
    const tree = [...g.world.entities.values()].find((e) => e.type === 'tree' && !e.removed);
    g.target = { kind: 'entity', e: tree, dist: 1 };
    const hps = [];
    for (let i = 0; i < 8; i++) { g.swingCd = 0; g.target = { kind: 'entity', e: tree, dist: 1 }; g.useHeld(); hps.push(Math.round(tree.hp)); }
    return { hps, removed: tree.removed, logs: g.inv.count('log') };
  });
  console.log('chop', JSON.stringify(chop));
  await shot('1-beach', () => {
    const g = window.__stranded; const L = g.world.layout; const V = L.wake.constructor;
    g.player.teleport(L.wake.clone().add(new V(-8, 0, -6)));
    g.player.yaw = Math.atan2(-(L.fuselage.x - g.player.pos.x), -(L.fuselage.z - g.player.pos.z)) + 0.3; g.player.pitch = 0.02;
    g.time = 16; g.hotbarIndex = 5;
  });
  await shot('2-camp-night', () => {
    const g = window.__stranded; const T = g.world.terrain; const V = g.player.pos.constructor;
    const base = g.world.layout.wake.clone().add(new V(20, 0, -30));
    const at = (dx, dz) => { const v = base.clone().add(new V(dx, 0, dz)); v.y = T.height(v.x, v.z); return v; };
    g.structures.create('campfire', at(0, 0), 0, { fuel: 6, lit: true });
    g.structures.create('lean_to', at(-1, -4.5), 0.2, {});
    g.structures.create('workbench', at(3.5, -2), -0.8, {});
    g.structures.create('rain_collector', at(-3.5, -1), 0, {});
    g.player.teleport(at(1.5, 5.5)); g.player.yaw = 0.25; g.player.pitch = -0.2;
    g.give('torch', 1); g.hotbarIndex = g.inv.firstIndex('torch');
    g.time = 24 + 21.6;
  }, 3500);
  await shot('3-sailing', () => {
    const g = window.__stranded; const L = g.world.layout;
    g.raft.stage = 4; g.raft.rebuild(); g.give('paddle', 1); g.hotbarIndex = 0;
    g.raft.pos.lerpVectors(L.raftSite, L.landing, 0.3);
    const d = L.landing.clone().sub(L.raftSite); g.raft.rot = Math.atan2(d.x, d.z);
    g.raft.at = 'sea'; g.player.mode = 'raft'; g.raft.sailUp = true;
    g.player.yaw = g.raft.rot + Math.PI + 0.35; g.player.pitch = 0.02;
    g.time = 48 + 10;
  }, 3500);
  await shot('4-tower', () => {
    const g = window.__stranded; const L = g.world.layout; const V = L.peak.constructor;
    g.raft.at = 'moored'; g.player.mode = 'walk';
    const p = L.helipad.clone().add(new V(-6, 0, 12));
    g.player.teleport(p);
    g.player.yaw = Math.atan2(-(L.tower.x - p.x), -(L.tower.z - p.z)) - 0.15; g.player.pitch = 0.32;
    g.time = 48 + 15.5;
  }, 3500);
  await shot('5-rescue', () => {
    const g = window.__stranded; const L = g.world.layout; const V = L.peak.constructor;
    const pad = L.helipad;
    g.structures.create('signal_fire', pad.clone().add(new V(7, 0, 5)), 0, { fuel: 10, lit: true });
    g.tower.heliState = 'landed'; g.tower.heli.visible = true; g.tower.heli.position.set(pad.x, pad.y + 0.2, pad.z); g.tower.heli.rotation.y = 0.6;
    const p = pad.clone().add(new V(-14, 0, -10)); g.player.teleport(p);
    g.player.yaw = Math.atan2(-(pad.x - p.x), -(pad.z - p.z)) - 0.1; g.player.pitch = 0.05;
    g.time = 72 + 6.3; g.hotbarIndex = 5;
  }, 3500);
  await shot('6-island-view', () => {
    const g = window.__stranded; const L = g.world.layout;
    g.player.teleport(L.lookout); g.player.pitch = -0.08;
    g.player.yaw = Math.atan2(-(L.tower.x - L.lookout.x), -(L.tower.z - L.lookout.z));
    g.time = 96 + 17.8;
  }, 3500);
  console.log('ERRORS:\n' + errors.join('\n'));
  await browser.close();
})();
