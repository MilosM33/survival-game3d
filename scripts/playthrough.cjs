// Automated end-to-end check of the story chain using the game's internals.
// Run with the dev server up: node scripts/playthrough.cjs
const { chromium } = require('playwright');
const URL = process.env.URL || 'http://localhost:5173/';
(async () => {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message + '\n' + (e.stack || '').slice(0, 400)));
  const shot = (n) => page.screenshot({ path: `screenshots/${n}.png` });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const step = async (name, fn, arg) => { const r = await ev(fn, arg); console.log(name.padEnd(28), JSON.stringify(r)); return r; };
  await page.goto(URL);
  await page.waitForSelector('#title:not(.hidden)', { timeout: 120000 });
  await page.evaluate(() => localStorage.clear());
  await page.click('#btn-new');
  await page.waitForTimeout(500);
  await ev(() => window.__stranded.intro.finish());
  await page.waitForTimeout(1500);

  const q = () => { const g = window.__stranded; g.checkTriggers(); g.quests.update(); return { obj: g.quests.current.id, time: +g.time.toFixed(2), fps: g.__fps }; };
  await step('start', q);
  await step('salvage', () => {
    const g = window.__stranded;
    g.debug.teleport('fuselage');
    for (const id of ['w_backpack', 'w_snack1', 'w_cockpit', 'w_firstaid', 'suitcase_0', 'suitcase_1']) g.primary({ kind: 'entity', e: g.world.entities.get(id) });
    g.closeAllPanels();
    return { slots: g.inv.slots.length, items: g.inv.slots.filter(Boolean).map((s) => s.id + 'x' + s.n) };
  });
  await page.waitForTimeout(1500);
  await ev(() => window.__stranded.closeAllPanels());
  await step('after salvage', q);
  await step('pond', () => { const g = window.__stranded; g.debug.teleport('pond'); return g.player.pos.toArray().map((v) => +v.toFixed(1)); });
  await page.waitForTimeout(1500);
  await step('after pond', q);

  await step('gather', () => {
    const g = window.__stranded;
    const near = [...g.world.entities.values()].filter((e) => !e.removed && e.kind === 'node' && e.type === 'grass').slice(0, 2);
    for (const e of near) { g.yieldFrom(e); g.deplete(e); }
    g.give('stick', 20); g.give('stone', 12); g.give('fiber', 9); g.give('palm_leaf', 12); g.give('log', 5);
    return { fiber: g.inv.count('fiber') };
  });
  await step('craft via UI', () => {
    const g = window.__stranded;
    g.ui.openPanel('inventory');
    const click = (id) => document.querySelector(`button[data-r="${id}"]`)?.click();
    click('rope'); click('rope'); click('rope');
    click('stone_axe'); click('spear'); click('torch_leaf');
    g.ui.renderInventory();
    const out = { rope: g.inv.count('rope'), axe: g.inv.count('stone_axe'), spear: g.inv.count('spear'), torch: g.inv.count('torch') };
    return out;
  });
  await shot('05-inventory');
  await step('build camp2', () => {
    const g = window.__stranded;
    const V = g.player.pos.constructor;
    const T = g.world.terrain;
    const base = g.player.pos.clone().add(new V(25, 0, 25));
    const at = (dx, dz) => { const v = base.clone().add(new V(dx, 0, dz)); v.y = T.height(v.x, v.z); return v; };
    g.inv.consume({ stone: 5, stick: 4 });
    const fire = g.structures.create('campfire', at(0, 0), 0, { fuel: 3 });
    const lean = g.structures.create('lean_to', at(0, -4), 0, {});
    g.player.teleport(at(1.5, 1.5));
    g.lightFire(fire);
    window.__lean = lean.id;
    return { lit: fire.data.lit, structures: g.structures.list.length };
  });
  await page.waitForTimeout(1200);
  await step('after camp', q);
  await step('night + sleep', () => {
    const g = window.__stranded;
    g.debug.setTime(20.5);
    const lean = g.world.entities.get(window.__lean);
    g.sleep(lean);
    return 'sleeping';
  });
  await page.waitForTimeout(1200);
  await shot('06-night-fire');
  await page.waitForTimeout(1500);
  await step('after sleep', () => ({ ...{ obj: window.__stranded.quests.current.id }, time: +window.__stranded.time.toFixed(2), hour: window.__stranded.hour, stats: window.__stranded.stats.toJSON() }));
  await step('workbench', () => {
    const g = window.__stranded;
    const V = g.player.pos.constructor;
    const v = g.player.pos.clone().add(new V(2, 0, 0)); v.y = g.world.terrain.height(v.x, v.z);
    g.structures.create('workbench', v, 0, {});
    return g.nearbyStations();
  });
  await page.waitForTimeout(1200);
  await step('after workbench', q);
  await step('lookout', () => { const g = window.__stranded; g.debug.teleport('lookout'); g.player.pos.copy(g.world.layout.lookout); return 'ok'; });
  await page.waitForTimeout(1500);
  await shot('07-lookout');
  await step('after lookout', () => (window.__stranded.checkTriggers(), window.__stranded.quests.update(), { obj: window.__stranded.quests.current.id, raftPlan: window.__stranded.flags.raftPlan, modal: window.__stranded.modal }));
  await ev(() => window.__stranded.closeAllPanels());
  await step('raft build', () => {
    const g = window.__stranded;
    g.debug.teleport('raftSite');
    g.give('log', 25); g.give('stone', 6); g.give('rope', 20); g.give('plank', 8); g.give('nails', 24); g.give('sail', 1); g.give('paddle', 1);
    const built = [];
    for (let i = 0; i < 4; i++) built.push(g.raft.buildStage());
    return { built, stage: g.raft.stage, launchable: g.raft.launchable };
  });
  await page.waitForTimeout(1200);
  await shot('08-raft');
  await step('after raft', q);
  await step('sail', () => {
    const g = window.__stranded;
    g.debug.setTime(9);
    g.give('water_bottle_sealed', 2); g.give('snack', 3); g.give('spear', 1);
    g.raft.board();
    g.raft.sailUp = true;
    return { mode: g.player.mode, at: g.raft.at };
  });
  await page.waitForTimeout(3000);
  await shot('09-sailing');
  await step('mid-sea', () => {
    const g = window.__stranded;
    const L = g.world.layout;
    g.raft.pos.lerpVectors(L.raftSite, L.landing, 0.5);
    return g.raft.hudInfo();
  });
  await page.waitForTimeout(2500);
  await shot('10-squall');
  await step('arrive', () => {
    const g = window.__stranded;
    const L = g.world.layout;
    const V = g.player.pos.constructor;
    const dir = L.landing.clone().sub(L.raftSite).normalize();
    g.raft.pos.copy(L.landing).addScaledVector(dir, -6);
    g.raft.rot = Math.atan2(dir.x, dir.z);
    return { ok: g.raft.disembark(), mode: g.player.mode };
  });
  await page.waitForTimeout(1500);
  await step('after arrive', () => (window.__stranded.checkTriggers(), window.__stranded.quests.update(), { ...{ obj: window.__stranded.quests.current.id }, island2: window.__stranded.flags.island2, weather: window.__stranded.weather.stormTarget }));
  await step('outpost', () => { const g = window.__stranded; g.debug.teleport('outpost'); return 'ok'; });
  await page.waitForTimeout(1200);
  await shot('11-outpost');
  await step('tower', () => { const g = window.__stranded; g.debug.teleport('peak'); g.player.pos.copy(g.world.layout.peak); return 'ok'; });
  await page.waitForTimeout(1500);
  await shot('12-tower');
  await step('power', () => {
    const g = window.__stranded;
    g.primary({ kind: 'entity', e: g.world.entities.get('jerry_dock') });
    g.primary({ kind: 'entity', e: g.world.entities.get('jerry_outpost') });
    g.give('torch', 1);
    g.hotbarIndex = g.inv.firstIndex('torch');
    const key = g.world.entities.get('cave_key');
    g.debug.teleport('cave');
    g.useSpecial(key);
    g.useSpecial(g.world.entities.get('fuse_box'));
    for (let i = 0; i < 4; i++) g.tower.useGenerator();
    g.give('scrap', 2); g.give('rope', 2);
    g.tower.useAntenna();
    return g.tower.toJSON();
  });
  await page.waitForTimeout(1200);
  await step('after power', q);
  await step('radio', async () => {
    const g = window.__stranded;
    g.debug.teleport('radioHut');
    g.tower.freq = 120.0;
    const log = [];
    await g.tower.transmit((s) => log.push(s));
    g.tower.freq = 121.5;
    const p = g.tower.transmit((s) => log.push(s));
    window.__radioLog = log;
    return { wrong: log[0].slice(0, 60) };
  });
  await page.waitForTimeout(25000);
  await step('after call', () => (window.__stranded.quests.update(), { obj: window.__stranded.quests.current.id, called: window.__stranded.flags.called, busy: window.__stranded.busy, log: window.__radioLog.length, heliAt: window.__stranded.flags.heliAt, time: window.__stranded.time }));
  await step('signal fire', () => {
    const g = window.__stranded;
    const pad = g.world.layout.helipad.clone();
    const V = pad.constructor;
    const fire = g.structures.create('signal_fire', pad.clone().add(new V(3, 0, 0)), 0, { fuel: 10 });
    g.give('lighter', 1);
    g.lightFire(fire);
    g.player.teleport(pad.clone().add(new V(-8, 0, 0)));
    g.time = g.flags.heliAt - 0.79;
    return { lit: g.tower.signalFireLit() };
  });
  await page.waitForTimeout(2000);
  await step('heli inbound', () => { const g = window.__stranded; const pad = g.world.layout.helipad; g.tower.heli.position.set(pad.x + 60, pad.y + 40, pad.z); g.player.yaw = -Math.PI / 2; return g.tower.heliState; });
  await page.waitForTimeout(4000);
  await shot('13-heli');
  await page.waitForTimeout(12000);
  await step('heli', () => (window.__stranded.quests.update(), { state: window.__stranded.tower.heliState, landed: window.__stranded.flags.heliLanded, obj: window.__stranded.quests.current.id }));
  await shot('14-heli-landed');
  await step('board', () => { const g = window.__stranded; const h = g.tower.heli.position; const V = h.constructor; g.player.teleport(h.clone().add(new V(2.5, 0, 0.5))); return g.state; });
  await page.waitForTimeout(8000);
  await shot('15-ending-cam');
  await page.waitForTimeout(10000);
  await step('end', () => ({ state: window.__stranded.state, ending: !document.getElementById('ending').classList.contains('hidden') }));
  await shot('16-ending');
  console.log('ERRORS:\n' + errors.slice(0, 20).join('\n'));
  await browser.close();
})();
