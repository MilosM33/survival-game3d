import { ITEMS, RECIPES, STRUCTURES, RAFT_STAGES, item, Recipe } from '../game/items';
import type { Game } from '../game/game';
import type { Stack, Inventory } from '../game/inventory';
import { NOTES, TIPS } from '../game/notes';
import { OBJECTIVES } from '../game/quests';
import { audio } from '../audio/audio';
import { ISLANDS } from '../world/terrain';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export const CONTROLS = `WASD  move   ·   Shift  sprint   ·   Space  jump
Mouse  look   ·   Left click  use / hit / eat held item
E  interact   ·   F  secondary action (add fuel, fill container)
1-6 / wheel  hotbar   ·   Tab  inventory & crafting
J  journal   ·   M  map   ·   Esc  pause
Building: left click place · R rotate · right click cancel
Raft: W/S paddle · A/D steer · Space sail · R repair · E step ashore`;

export class UI {
  hotbarEl = $('hotbar');
  private statEls: Record<string, HTMLElement> = {};
  private panelTab = 'inventory';
  selectedSlot: { inv: 'player' | 'storage'; index: number } | null = null;
  private toastTimer = 0;
  private subTimer = 0;
  private mapImage: HTMLCanvasElement | null = null;
  private lastHotbar = '';

  constructor(private g: Game) {
    document.querySelectorAll<HTMLElement>('.stat').forEach((el) => (this.statEls[el.dataset.stat!] = el));
    // compass strip
    const dirs = ['N', '15', '30', 'NE', '60', '75', 'E', '105', '120', 'SE', '150', '165', 'S', '195', '210', 'SW', '240', '255', 'W', '285', '300', 'NW', '330', '345'];
    const strip = $('compass-strip');
    strip.innerHTML = [...dirs, ...dirs, ...dirs].map((d) => `<span class="${isNaN(Number(d)) ? 'c' : ''}">${isNaN(Number(d)) ? d : '·'}</span>`).join('');
    // panel tabs
    document.querySelectorAll<HTMLButtonElement>('.panel-tabs button[data-tab]').forEach((b) => b.addEventListener('click', () => { audio.play('ui'); this.showTab(b.dataset.tab!); }));
    $('panel-close').addEventListener('click', () => this.g.closeAllPanels());
    document.querySelectorAll('.modal .close').forEach((b) => b.addEventListener('click', () => this.g.closeAllPanels()));
    $('raft-launch').addEventListener('click', () => this.confirmLaunch());
    const step = (d: number) => () => { this.g.tower.freq = Math.min(136.9, Math.max(118, Math.round((this.g.tower.freq + d) * 10) / 10)); $('freq').textContent = this.g.tower.freq.toFixed(1); audio.play('ui'); };
    $('freq-up').addEventListener('click', step(0.1));
    $('freq-down').addEventListener('click', step(-0.1));
    $('freq-up2').addEventListener('click', step(1));
    $('freq-down2').addEventListener('click', step(-1));
    $('radio-transmit').addEventListener('click', () => {
      if (this.g.busy) return;
      const log = $('radio-log');
      log.textContent = '';
      this.g.tower.transmit((s) => { log.textContent += s + '\n'; $('radio-status').textContent = this.g.tower.radioStatus(); });
    });
  }

  // ---------------- HUD ----------------

  updateHUD() {
    const g = this.g;
    const s = g.stats;
    const vals: Record<string, number> = { health: s.health, hunger: s.hunger, thirst: s.thirst, warmth: s.warmth, stamina: (s.stamina / 100) * 100 };
    for (const [k, v] of Object.entries(vals)) {
      const el = this.statEls[k];
      (el.querySelector('i') as HTMLElement).style.width = `${v}%`;
      el.classList.toggle('low', v < 25);
      el.style.opacity = k === 'stamina' && v > 98 ? '0.45' : '1';
    }
    const fx: string[] = [];
    if (s.sick > 0) fx.push('🤢 Sick');
    if (s.wet > 0) fx.push('💦 Wet');
    if (s.warmth < 25) fx.push('🥶 Freezing');
    if (g.structures.fireNear(g.player.pos, 4)) fx.push('🔥 Warm');
    if (g.inShelter()) fx.push('🛖 Sheltered');
    $('effects').innerHTML = fx.map((f) => `<span>${f}</span>`).join('');

    // vignette and blur
    const hurt = Math.max(0, (35 - s.health) / 35);
    $('vignette').style.boxShadow = `inset 0 0 ${120 + hurt * 120}px rgba(180,0,0,${hurt * 0.7 + g.hurtFlash * 0.6})`;
    $('blur-overlay').style.backdropFilter = s.thirst < 20 || s.sick > 0 ? `blur(${s.sick > 0 ? 1.2 : 0.8}px)` : 'none';

    // clock
    const h = g.hour;
    const hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
    $('clock-day').textContent = `Day ${g.day}`;
    $('clock-time').textContent = `${String(hh).padStart(2, '0')}:${String(mm - (mm % 5)).padStart(2, '0')}`;
    $('clock-weather').textContent = g.weather.storm > 0.3 ? '⛈ Squall' : g.weather.rain > 0.3 ? '🌧 Rain' : h >= 21 || h < 5 ? '🌙 Night' : h >= 19 ? '🌆 Dusk' : h < 7 ? '🌅 Dawn' : '☀ Clear';

    // objective
    const o = g.quests.current;
    $('objective-text').textContent = o.title;
    $('objective-sub').textContent = o.sub ? o.sub(g) : '';

    // compass
    const yawDeg = ((-g.player.yaw * 180) / Math.PI + 3600) % 360; // 0 = north (-z)
    const strip = $('compass-strip');
    const pxPerDeg = 40 / 15;
    const w = $('compass').clientWidth;
    strip.style.transform = `translateX(${w / 2 - (360 + yawDeg) * pxPerDeg - 20}px)`;
    const target = o.target ? o.target(g) : null;
    const marker = $('compass-marker');
    if (target) {
      const dx = target.x - g.player.pos.x, dz = target.z - g.player.pos.z;
      const bearing = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
      let rel = bearing - yawDeg;
      while (rel > 180) rel -= 360;
      while (rel < -180) rel += 360;
      const x = w / 2 + rel * pxPerDeg;
      marker.style.display = x < 6 || x > w - 6 ? 'none' : 'block';
      marker.style.left = `${x}px`;
      const dist = Math.hypot(dx, dz);
      marker.title = `${Math.round(dist)} m`;
      marker.textContent = dist < 15 ? '▼' : '◆';
    } else marker.style.display = 'none';

    this.renderHotbar();

    // raft hud
    const onRaft = g.player.mode === 'raft';
    $('raft-hud').classList.toggle('hidden', !onRaft);
    if (onRaft) {
      const r = g.raft.hudInfo();
      $('raft-hp').style.width = `${r.hp * 100}%`;
      const windAng = Math.atan2(r.wind.dir.x, -r.wind.dir.z) - -g.player.yaw;
      $('raft-wind').style.transform = `rotate(${windAng}rad)`;
      $('raft-wind-text').textContent = r.wind.favourable ? 'toward the tower island' : 'toward the home island';
      $('raft-sail').textContent = r.sail ? 'up' : 'down';
      $('raft-dist').textContent = `${r.dist} m to landing`;
    }

    if (this.toastTimer > 0 && performance.now() > this.toastTimer) { $('toast').classList.remove('show'); this.toastTimer = 0; }
    if (this.subTimer > 0 && performance.now() > this.subTimer) { $('subtitle').classList.remove('show'); this.subTimer = 0; }
  }

  slotHTML(s: Stack | null, key?: string, selected = false) {
    if (!s) return `<div class="slot ${selected ? 'sel' : ''}">${key ? `<span class="k">${key}</span>` : ''}</div>`;
    const d = item(s.id);
    const max = d.tool?.durability ?? d.charges;
    const dur = max && s.d !== undefined && d.kind === 'tool' ? `<span class="dur"><i style="width:${(s.d / max) * 100}%"></i></span>` : '';
    const n = s.n > 1 ? s.n : d.charges && s.d !== undefined ? `${s.d}/${d.charges}` : '';
    return `<div class="slot ${selected ? 'sel' : ''}" title="${d.name}">${key ? `<span class="k">${key}</span>` : ''}${d.icon}<span class="n">${n}</span>${dur}</div>`;
  }

  renderHotbar() {
    const g = this.g;
    const html = g.inv.slots.slice(0, 6).map((s, i) => this.slotHTML(s, String(i + 1), i === g.hotbarIndex)).join('');
    if (html !== this.lastHotbar) { this.hotbarEl.innerHTML = html; this.lastHotbar = html; }
  }

  prompt(html: string, hp?: number) {
    const el = $('prompt');
    el.innerHTML = html + (hp !== undefined && hp < 100 ? `<div class="hp"><i style="width:${hp}%"></i></div>` : '');
  }

  actionBar(p: number | null) {
    const el = $('action-bar');
    el.style.display = p === null ? 'none' : 'block';
    if (p !== null) (el.querySelector('i') as HTMLElement).style.width = `${p * 100}%`;
  }

  feed(text: string) {
    const div = document.createElement('div');
    div.textContent = text;
    $('feed').appendChild(div);
    setTimeout(() => div.remove(), 3500);
  }

  toast(text: string, ms = 3500) {
    const el = $('toast');
    el.innerHTML = text;
    el.classList.add('show');
    this.toastTimer = performance.now() + ms;
  }

  subtitle(html: string, ms = 4000) {
    const el = $('subtitle');
    el.innerHTML = html;
    el.classList.add('show');
    this.subTimer = performance.now() + ms;
  }

  // ---------------- main panel ----------------

  get panelOpen() {
    return !$('panel').classList.contains('hidden');
  }

  openPanel(tab = 'inventory') {
    $('panel').classList.remove('hidden');
    this.showTab(tab);
  }

  closePanel() {
    $('panel').classList.add('hidden');
    $('storage-wrap').classList.add('hidden');
    this.selectedSlot = null;
  }

  showTab(tab: string) {
    this.panelTab = tab;
    document.querySelectorAll<HTMLButtonElement>('.panel-tabs button[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll<HTMLElement>('.panel-body').forEach((b) => b.classList.toggle('hidden', b.dataset.body !== tab));
    this.refreshPanel();
  }

  refreshPanel() {
    if (!this.panelOpen) return;
    if (this.panelTab === 'inventory') this.renderInventory();
    if (this.panelTab === 'journal') this.renderJournal();
    if (this.panelTab === 'map') this.renderMap();
  }

  private gridHTML(inv: Inventory, which: 'player' | 'storage') {
    return inv.slots.map((s, i) => {
      const sel = this.selectedSlot?.inv === which && this.selectedSlot.index === i;
      return this.slotHTML(s, which === 'player' && i < 6 ? String(i + 1) : undefined, sel).replace('<div class="slot', `<div draggable="true" data-inv="${which}" data-i="${i}" class="slot${which === 'player' && i < 6 ? ' hot' : ''}`);
    }).join('');
  }

  renderInventory() {
    const g = this.g;
    $('slot-count').textContent = `(${g.inv.slots.length - g.inv.freeSlots()}/${g.inv.slots.length})`;
    const grid = $('inv-grid');
    grid.innerHTML = this.gridHTML(g.inv, 'player');
    const storage = g.openStorage;
    $('storage-wrap').classList.toggle('hidden', !storage);
    if (storage) $('storage-grid').innerHTML = this.gridHTML(g.structures.storageOf(storage), 'storage');
    this.wireGrid(grid);
    if (storage) this.wireGrid($('storage-grid'));
    this.renderDetail();
    this.renderCraft();
  }

  private invOf(which: string): Inventory {
    return which === 'storage' && this.g.openStorage ? this.g.structures.storageOf(this.g.openStorage) : this.g.inv;
  }

  private wireGrid(grid: HTMLElement) {
    grid.querySelectorAll<HTMLElement>('.slot').forEach((el) => {
      const which = el.dataset.inv as 'player' | 'storage';
      const i = Number(el.dataset.i);
      el.addEventListener('click', () => {
        audio.play('ui');
        this.selectedSlot = { inv: which, index: i };
        this.renderInventory();
      });
      el.addEventListener('dblclick', () => this.quickMove(which, i));
      el.addEventListener('dragstart', (e) => e.dataTransfer?.setData('text/plain', `${which}:${i}`));
      el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('drag-over'); });
      el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        const [fw, fi] = (e.dataTransfer?.getData('text/plain') ?? '').split(':');
        if (!fw) return;
        const from = this.invOf(fw), to = this.invOf(which);
        const a = from.slots[Number(fi)], b = to.slots[i];
        if (a && b && a.id === b.id && item(a.id).stack > 1 && a.d === undefined) {
          const space = item(a.id).stack - b.n;
          const mv = Math.min(space, a.n);
          b.n += mv; a.n -= mv;
          if (a.n <= 0) from.slots[Number(fi)] = null;
        } else {
          from.slots[Number(fi)] = b;
          to.slots[i] = a;
        }
        this.selectedSlot = { inv: which, index: i };
        this.g.onInventoryChanged();
      });
    });
  }

  /** Double click: move between storage and backpack. */
  private quickMove(which: 'player' | 'storage', i: number) {
    if (!this.g.openStorage) return;
    const from = this.invOf(which), to = this.invOf(which === 'player' ? 'storage' : 'player');
    const s = from.slots[i];
    if (!s) return;
    const left = to.add(s.id, s.n, s.d);
    if (left === 0) from.slots[i] = null; else s.n = left;
    this.g.onInventoryChanged();
  }

  private renderDetail() {
    const el = $('item-detail');
    const sel = this.selectedSlot;
    const inv = sel ? this.invOf(sel.inv) : null;
    const s = sel && inv ? inv.slots[sel.index] : null;
    if (!s) { el.innerHTML = 'Select an item. Drag items to rearrange; slots 1 to 6 are your hotbar.'; return; }
    const d = item(s.id);
    let stats = '';
    if (d.food) stats = `Hunger ${d.food.hunger >= 0 ? '+' : ''}${d.food.hunger} · Thirst ${d.food.thirst >= 0 ? '+' : ''}${d.food.thirst}${d.food.health ? ` · Health ${d.food.health > 0 ? '+' : ''}${d.food.health}` : ''}${d.food.sickness ? ` · ${Math.round(d.food.sickness * 100)}% sickness` : ''}`;
    if (d.tool && s.d !== undefined) stats = `Durability ${Math.ceil(s.d)}/${d.tool.durability}${d.tool.damage ? ` · Damage ${d.tool.damage}` : ''}`;
    if (d.heal) stats = `Heals ${d.heal}`;
    const acts: string[] = [];
    if (sel!.inv === 'player') {
      if (d.food || d.heal) acts.push(`<button data-act="use">${d.kind === 'drink' ? 'Drink' : d.heal ? 'Use' : 'Eat'}</button>`);
      if (NOTES[s.id]) acts.push('<button data-act="read">Read</button>');
      if (sel!.index >= 6) acts.push('<button data-act="hotbar">To hotbar</button>');
      if (this.g.openStorage) acts.push('<button data-act="store">Store</button>');
      acts.push('<button data-act="drop">Drop</button>');
    } else acts.push('<button data-act="take">Take</button>');
    el.innerHTML = `<b>${d.icon} ${d.name}</b>${s.n > 1 ? ` ×${s.n}` : ''}<div>${d.desc}</div><div>${stats}</div><div class="acts">${acts.join('')}</div>`;
    el.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.addEventListener('click', () => {
      const act = b.dataset.act;
      const i = sel!.index;
      if (act === 'use') this.g.useItemAt(i);
      if (act === 'read') this.showNote(s.id);
      if (act === 'hotbar') {
        const target = this.g.inv.slots.slice(0, 6).findIndex((x) => !x);
        this.g.inv.swap(i, target >= 0 ? target : this.g.hotbarIndex);
        this.selectedSlot = { inv: 'player', index: target >= 0 ? target : this.g.hotbarIndex };
      }
      if (act === 'store' || act === 'take') this.quickMove(sel!.inv, i);
      if (act === 'drop') { inv!.slots[i] = null; this.g.feed(`Dropped ${d.name}`); }
      this.g.onInventoryChanged();
    }));
  }

  renderCraft() {
    const g = this.g;
    const stations = g.nearbyStations();
    $('station-label').textContent = stations.length ? `(near ${stations.join(', ')})` : '(by hand)';
    const list = RECIPES.filter((r) => (r.station === 'hand' || stations.includes(r.station)) && (!r.unlock || g.flags[r.unlock]));
    const craftEl = $('craft-list');
    craftEl.innerHTML = list.map((r) => this.recipeHTML(r)).join('') || '<div class="recipe">Nothing to craft here.</div>';
    const hidden = RECIPES.filter((r) => r.station !== 'hand' && !stations.includes(r.station) && (!r.unlock || g.flags[r.unlock]));
    if (hidden.length) craftEl.innerHTML += `<div class="recipe locked"><span class="rn"><small>${hidden.some((r) => r.station === 'campfire') ? 'Stand by a lit campfire to cook and boil water. ' : ''}${hidden.some((r) => r.station === 'workbench') ? 'Stand by a workbench for metal tools and raft parts.' : ''}</small></span></div>`;
    craftEl.querySelectorAll<HTMLButtonElement>('button[data-r]').forEach((b) => b.addEventListener('click', () => { g.craft(RECIPES.find((r) => r.id === b.dataset.r)!); }));

    const buildEl = $('build-list');
    buildEl.innerHTML = STRUCTURES.filter((s) => !s.unlock || g.flags[s.unlock]).map((s) => {
      const ok = g.inv.has(s.needs);
      return `<div class="recipe"><span class="ri">🏗️</span><span class="rn">${s.name}<small>${this.needsHTML(s.needs)} · ${s.desc}</small></span><button data-b="${s.id}" ${ok ? '' : 'disabled'}>Build</button></div>`;
    }).join('');
    buildEl.querySelectorAll<HTMLButtonElement>('button[data-b]').forEach((b) => b.addEventListener('click', () => g.startBuild(b.dataset.b!)));
  }

  needsHTML(needs: Record<string, number>) {
    return Object.entries(needs).map(([id, n]) => {
      const have = this.g.inv.count(id);
      return `<span class="${have < n ? 'miss' : ''}">${ITEMS[id].icon} ${ITEMS[id].name} ${have}/${n}</span>`;
    }).join(', ');
  }

  private recipeHTML(r: Recipe) {
    const g = this.g;
    const reqOk = !r.requires || r.requires.every((id) => g.inv.count(id) > 0);
    const ok = g.inv.has(r.needs) && reqOk;
    const out = ITEMS[r.out];
    const req = r.requires ? ` · needs ${r.requires.map((id) => `<span class="${g.inv.count(id) ? '' : 'miss'}">${ITEMS[id].name}</span>`).join(', ')}` : '';
    return `<div class="recipe"><span class="ri">${out.icon}</span><span class="rn">${out.name}${r.count > 1 ? ` ×${r.count}` : ''}<small>${this.needsHTML(r.needs)}${req}</small></span><button data-r="${r.id}" ${ok ? '' : 'disabled'}>Craft</button></div>`;
  }

  renderJournal() {
    const g = this.g;
    $('journal-objectives').innerHTML = OBJECTIVES.slice(0, g.quests.index + 1).map((o, i) => `<div class="${i < g.quests.index ? 'done' : ''}">${i < g.quests.index ? '✓' : '➤'} ${o.title}${i === g.quests.index && o.sub ? `<br><small style="white-space:pre-line;color:var(--ink-dim)">${o.sub(g)}</small>` : ''}</div>`).join('');
    $('journal-tips').innerHTML = TIPS.map((t) => `<div>${t}</div>`).join('');
    const notes = Object.keys(NOTES).filter((k) => g.flags[`note:${k}`]);
    $('journal-notes').innerHTML = notes.length ? notes.map((k) => `<div class="note"><h4>${NOTES[k].title}</h4>${NOTES[k].body}</div>`).join('') : '<div style="color:var(--ink-dim)">No notes yet. Look around the wreck.</div>';
  }

  renderMap() {
    const g = this.g;
    const c = $<HTMLCanvasElement>('map-canvas');
    const x0 = -420, x1 = 640, z0 = -1480, z1 = 300;
    const W = 440, H = Math.round((W * (z1 - z0)) / (x1 - x0));
    if (c.width !== W) { c.width = W; c.height = H; }
    const ctx = c.getContext('2d')!;
    if (!this.mapImage) {
      this.mapImage = document.createElement('canvas');
      this.mapImage.width = W; this.mapImage.height = H;
      const mctx = this.mapImage.getContext('2d')!;
      const img = mctx.createImageData(W, H);
      const t = g.world.terrain;
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const x = x0 + (i / W) * (x1 - x0), z = z0 + (j / H) * (z1 - z0);
        const h = t.height(x, z);
        let r: number, gg: number, b: number;
        if (t.isInPond(x, z)) { r = 70; gg = 150; b = 170; }
        else if (h < -2) { const d = Math.min(1, -h / 20); r = 40 - d * 20; gg = 120 - d * 50; b = 150 - d * 40; }
        else if (h < 0.2) { r = 80; gg = 170; b = 175; }
        else if (h < 2) { r = 230; gg = 215; b = 160; }
        else { const k = Math.min(1, h / 60); r = 90 + k * 80; gg = 150 - k * 30; b = 70 + k * 60; }
        const shade = Math.floor(h / 8) % 2 === 0 || h < 2 ? 1 : 0.93;
        const o = (j * W + i) * 4;
        img.data[o] = r * shade; img.data[o + 1] = gg * shade; img.data[o + 2] = b * shade; img.data[o + 3] = 255;
      }
      mctx.putImageData(img, 0, 0);
    }
    ctx.drawImage(this.mapImage, 0, 0);
    const toMap = (x: number, z: number) => [((x - x0) / (x1 - x0)) * W, ((z - z0) / (z1 - z0)) * H];
    const L = g.world.layout;
    const pin = (x: number, z: number, label: string, color = '#3a2e1e') => {
      const [px, py] = toMap(x, z);
      ctx.fillStyle = color; ctx.beginPath(); ctx.arc(px, py, 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.font = '11px Trebuchet MS'; ctx.fillStyle = '#1a140c'; ctx.fillText(label, px + 6, py + 4);
    };
    pin(L.fuselage.x, L.fuselage.z, 'Crash site');
    if (g.flags.foundWater) pin(L.pond.x, L.pond.z, 'Fresh water', '#2a6a9a');
    if (g.flags.lookout || g.flags['note:logbook']) pin(L.lookout.x, L.lookout.z, 'Lookout');
    if (g.flags.lookout) pin(L.raftSite.x, L.raftSite.z, 'Raft Beach');
    if (g.flags['note:logbook'] || g.flags.lookout) pin(L.tower.x, L.tower.z, 'Radio tower', '#b5452f');
    if (g.flags.sawOutpost || g.flags.island2) pin(L.outpost.x, L.outpost.z, 'Outpost');
    if (g.flags.readOutpost || g.flags.sawCave) pin(L.cave.x, L.cave.z, 'Cave');
    if (g.flags.island2) pin(L.dockShed.x, L.dockShed.z, 'Dock');
    if (g.flags['note:fishing'] || g.flags.sawCamp) pin(L.fishingCamp.x, L.fishingCamp.z, 'Fishing camp');
    for (const s of g.structures.list) if (s.type === 'shelter' || s.type === 'lean_to') pin(s.pos.x, s.pos.z, 'Camp', '#7a5634');
    if (g.raft.stage > 0) pin(g.raft.pos.x, g.raft.pos.z, 'Raft', '#c08a52');
    // objective
    const tgt = g.quests.current.target?.(g);
    if (tgt) { const [ox, oy] = toMap(tgt.x, tgt.z); ctx.strokeStyle = '#f0b350'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(ox, oy, 8, 0, Math.PI * 2); ctx.stroke(); }
    // player arrow
    const [px, py] = toMap(g.player.pos.x, g.player.pos.z);
    ctx.save(); ctx.translate(px, py); ctx.rotate(-g.player.yaw);
    ctx.fillStyle = '#e2584a'; ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(5, 6); ctx.lineTo(0, 3); ctx.lineTo(-5, 6); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.font = 'bold 13px Trebuchet MS'; ctx.fillStyle = '#1a140c';
    ctx.fillText('N ↑', W - 36, 18);
    void ISLANDS;
  }

  showNote(id: string) {
    const n = NOTES[id];
    if (!n) return;
    this.g.flags[`note:${id}`] = true;
    if (id === 'outpost') this.g.flags.readOutpost = true;
    this.dialog(n.title, `<div class="note">${n.body}</div>`, [{ label: 'Close' }]);
  }

  // ---------------- modals ----------------

  dialog(title: string, bodyHTML: string, buttons: { label: string; action?: () => void }[]) {
    this.g.openModal('dialog');
    $('dialog-title').textContent = title;
    $('dialog-body').innerHTML = bodyHTML;
    const btns = $('dialog-buttons');
    btns.innerHTML = '';
    for (const b of buttons) {
      const el = document.createElement('button');
      el.textContent = b.label;
      el.addEventListener('click', () => { audio.play('ui'); this.g.closeAllPanels(); b.action?.(); });
      btns.appendChild(el);
    }
  }

  renderRaft() {
    const g = this.g;
    const r = g.raft;
    $('raft-stages').innerHTML = RAFT_STAGES.map((s, i) => {
      const done = r.stage > i;
      const current = r.stage === i;
      const ok = current && g.inv.has(s.needs);
      return `<div class="stage ${done ? 'done' : ''}"><span class="sn">${i + 1}. ${s.name}<small>${done ? s.desc : this.needsHTML(s.needs)}</small></span>${current ? `<button data-stage="${i}" ${ok ? '' : 'disabled'}>Build</button>` : ''}</div>`;
    }).join('') + `<div class="stage ${g.inv.count('paddle') ? 'done' : ''}"><span class="sn">Paddle<small>Craft at a workbench: 2 planks, 1 rope</small></span></div>`;
    $('raft-stages').querySelectorAll<HTMLButtonElement>('button[data-stage]').forEach((b) => b.addEventListener('click', () => { r.buildStage(); this.renderRaft(); }));
    const launch = $<HTMLButtonElement>('raft-launch');
    launch.disabled = !(r.launchable && g.inv.count('paddle'));
  }

  private confirmLaunch() {
    const g = this.g;
    const drinks = g.inv.slots.reduce((a, s) => a + (s && item(s.id).kind === 'drink' ? (s.d ?? s.n) : 0), 0);
    const food = g.inv.slots.reduce((a, s) => a + (s && item(s.id).kind === 'food' && !s.id.startsWith('raw') && s.id !== 'red_berries' ? s.n : 0), 0);
    const warn = drinks < 2 || food < 2 ? `<p class="miss">You are carrying only ${drinks} drink(s) and ${food} meal(s). The crossing takes several minutes and you may need to wait out the night on the other side.</p>` : '';
    const wind = g.raft.windDir();
    const windTxt = wind.favourable ? 'The wind is blowing toward the tower island. Good time to sail.' : 'The wind is blowing back toward this island right now (it turns favourable 08:00 to 16:00). You can still paddle.';
    this.dialog('Launch the raft?', `${windTxt}${warn}<p>Pack logs or planks for repairs. You can sail back later.</p>`, [
      { label: 'Not yet' },
      { label: 'Launch', action: () => g.raft.board() },
    ]);
  }

  openRadio() {
    $('freq').textContent = this.g.tower.freq.toFixed(1);
    $('radio-status').textContent = this.g.tower.radioStatus();
    $('radio-log').textContent = '';
  }
}
