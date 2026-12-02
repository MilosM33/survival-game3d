import * as THREE from 'three';
import { Input } from '../core/input';
import { World, NODES } from '../world/world';
import { SkySystem } from '../world/sky';
import { PlayerController } from '../player/controller';
import { Stats } from './stats';
import { Inventory, Stack } from './inventory';
import { ITEMS, RECIPES, STRUCTURES, Recipe, item } from './items';
import { Structures, StructureSave, structureGeo } from './structures';
import { Animals } from './animals';
import { Weather, WeatherSave } from './weather';
import { Raft, RaftSave } from './raft';
import { Tower, TowerSave } from './tower';
import { Quests, Objective, OBJECTIVES } from './quests';
import { ViewModel } from './viewmodel';
import { UI, CONTROLS } from '../ui/ui';
import { Intro } from '../intro/intro';
import { audio } from '../audio/audio';
import type { Entity } from '../world/entities';
import * as M from '../world/models';
import { NOTES } from './notes';
import { clamp } from '../core/noise';
import { PostFX } from '../render/postfx';

type GameState = 'loading' | 'title' | 'intro' | 'play' | 'paused' | 'dead' | 'ending';
type Target = { kind: 'entity'; e: Entity; dist: number } | { kind: 'water'; fresh: boolean; point: THREE.Vector3; depth: number };

const SAVE_KEY = 'stranded.save.v1';
const SETTINGS_KEY = 'stranded.settings.v1';

interface SaveData {
  version: 1;
  time: number;
  difficulty: number;
  flags: Record<string, any>;
  quest: number;
  player: { x: number; y: number; z: number; yaw: number; walked: number };
  stats: ReturnType<Stats['toJSON']>;
  inv: (Stack | null)[];
  backpack: boolean;
  hotbar: number;
  respawn: [number, number, number];
  entities: Record<string, { hp?: number; depletedUntil?: number; removed?: boolean; data?: Record<string, any> }>;
  structures: StructureSave[];
  raft: RaftSave;
  tower: TowerSave;
  weather: WeatherSave;
  bag: { x: number; y: number; z: number; items: (Stack | null)[] } | null;
  totals: { crafted: number; deaths: number; startedReal: number; playSeconds: number };
}

const $ = (id: string) => document.getElementById(id)!;

export class Game {
  renderer: THREE.WebGLRenderer;
  fx!: PostFX;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  input: Input;
  world: World;
  sky: SkySystem;
  player: PlayerController;
  stats = new Stats();
  inv = new Inventory(20);
  hasBackpack = false;
  hotbarIndex = 0;
  structures: Structures;
  animals: Animals;
  weather: Weather;
  raft: Raft;
  tower: Tower;
  quests: Quests;
  ui: UI;
  view: ViewModel;
  intro: Intro;
  flags: Record<string, any> = {};
  /** absolute in-game time in hours; day 1 starts at 0 */
  time = 14;
  /** real seconds of simulation, for animation */
  clock = 0;
  difficulty = 1;
  state: GameState = 'loading';
  busy = false;
  openStorage: Entity | null = null;
  modal: string | null = null;
  target: Target | null = null;
  hurtFlash = 0;
  respawnPoint = new THREE.Vector3();
  totals = { crafted: 0, deaths: 0, startedReal: Date.now(), playSeconds: 0 };
  private build: { type: string; ghost: THREE.Mesh; rot: number; valid: boolean; pos: THREE.Vector3 } | null = null;
  private action: { t: number; dur: number; e: Entity; done: () => void } | null = null;
  private swingCd = 0;
  private depleted = new Set<Entity>();
  private dirty = new Set<Entity>();
  private timers: { at: number; fn: () => void }[] = [];
  private respawnAcc = 0;
  private autosaveAcc = 0;
  private bag: Entity | null = null;
  private bagItems: (Stack | null)[] = [];
  private last = performance.now();
  private endingT = 0;
  private flareLight: THREE.PointLight;
  private flareT = 0;
  private titleT = 0;
  private fpsFrames = 0;
  private fpsT = 0;
  __fps = 0;
  settings = { sensitivity: 1, volume: 0.7, shadows: true, effects: true, detail: true };

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.93;
    this.camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.08, 3500);
    this.scene.add(this.camera);
    this.fx = new PostFX(this.renderer, this.scene, this.camera);
    this.input = new Input(canvas);
    this.world = new World(this.scene);
    this.sky = new SkySystem(this.scene);
    this.player = new PlayerController(this.camera, this.world);
    this.structures = new Structures(this);
    this.animals = new Animals(this);
    this.weather = new Weather(this.scene);
    this.raft = new Raft(this);
    this.tower = new Tower(this);
    this.quests = new Quests(this);
    this.view = new ViewModel(this.camera);
    this.ui = new UI(this);
    this.intro = new Intro(window.innerWidth / window.innerHeight);
    this.flareLight = new THREE.PointLight(0xff3020, 0, 120, 1.2);
    this.scene.add(this.flareLight);
    this.addShelterCots();
    this.animals.spawnInitial();
    this.respawnPoint.copy(this.world.layout.wake);
    this.player.onStep = (s) => audio.play(`step_${s}`);
    this.player.onLand = (fall) => {
      if (fall > 4) { this.hurt((fall - 4) * 10, 'a fall'); }
    };
    this.loadSettings();
    window.addEventListener('resize', () => this.resize());
    this.wireMenus();
    this.input.onLockChange = (locked) => {
      if (!locked && this.state === 'play' && !this.modal && !this.ui.panelOpen && !this.build) this.pause();
    };
  }

  // ---------------- convenience ----------------

  get hour() { return ((this.time % 24) + 24) % 24; }
  get day() { return Math.floor(this.time / 24) + 1; }
  get held(): Stack | null { return this.inv.slots[this.hotbarIndex] ?? null; }

  feed(t: string) { this.ui.feed(t); }
  toast(t: string, ms?: number) { this.ui.toast(t, ms); }
  subtitle(h: string, ms?: number) { this.ui.subtitle(h, ms); }

  give(id: string, n = 1, d?: number) {
    const left = this.inv.add(id, n, d);
    const got = n - left;
    if (got > 0) this.feed(`+${got} ${ITEMS[id].icon} ${ITEMS[id].name}`);
    if (left > 0) this.toast('Your inventory is full!');
    if (NOTES[id] && !this.flags[`note:${id}`]) {
      this.flags[`note:${id}`] = true;
      setTimeout(() => this.ui.showNote(id), 400);
    }
    this.onInventoryChanged();
    return got;
  }

  later(hours: number, fn: () => void) { this.timers.push({ at: this.time + hours, fn }); }

  hurt(n: number, cause: string) {
    if (this.state !== 'play') return;
    this.stats.damage(n * (this.difficulty > 1 ? 1.5 : this.difficulty < 1 ? 0.5 : 1), cause);
    this.hurtFlash = 1;
    this.player.shake = Math.max(this.player.shake, 0.25);
    audio.play('hurt');
  }

  onInventoryChanged() {
    this.ui.renderHotbar();
    this.ui.refreshPanel();
  }

  uiOpen() {
    return this.ui.panelOpen || !!this.modal || this.busy;
  }

  heldTorchLit() {
    return this.held?.id === 'torch' && this.state === 'play';
  }

  inShelter() {
    const p = this.player.pos;
    if (this.structures.shelterAt(p)) return true;
    const L = this.world.layout;
    return [L.radioHut, L.outpost, L.dockShed].some((h) => h.distanceTo(p) < 2.4);
  }

  nearbyStations(): string[] {
    const p = this.player.pos;
    const out: string[] = [];
    if (this.structures.list.some((s) => s.type === 'campfire' && this.structures.isFire(s) && s.pos.distanceTo(p) < 3.5)) out.push('campfire');
    if (this.structures.list.some((s) => s.type === 'workbench' && s.pos.distanceTo(p) < 3.5) || this.world.entities.get('outpost_bench')!.pos.distanceTo(p) < 3.5) out.push('workbench');
    return out;
  }

  private markDirty(e: Entity) { this.dirty.add(e); }

  private addShelterCots() {
    const L = this.world.layout;
    for (const [id, base, rot] of [['cot_radio', L.radioHut, L.radioHutRot], ['cot_outpost', L.outpost, L.outpostRot]] as const) {
      const c = Math.cos(rot), s = Math.sin(rot);
      const lx = 1.2, lz = 0.8;
      const p = new THREE.Vector3(base.x + lx * c + lz * s, base.y, base.z - lx * s + lz * c);
      const obj = M.mesh(new M.ModelBuilder().add(new THREE.BoxGeometry(0.8, 0.4, 1.9), 0x5a6a4a, [0, 0.2, 0]).add(new THREE.BoxGeometry(0.7, 0.1, 0.4), 0xd8d0c0, [0, 0.45, -0.7]).build());
      obj.position.copy(p);
      obj.rotation.y = rot;
      this.world.group.add(obj);
      this.world.addEntity({ id, kind: 'special', type: 'cot', label: 'Old cot', pos: p, rot, radius: 0, reach: 0.9, focusY: 0.4, object: obj, data: {} });
    }
  }

  // ---------------- menus and states ----------------

  private wireMenus() {
    $('btn-new').addEventListener('click', () => { audio.init(); audio.play('ui'); this.newGame(); });
    $('btn-continue').addEventListener('click', () => { audio.init(); audio.play('ui'); this.continueGame(); });
    $('btn-controls').addEventListener('click', () => this.showControls());
    $('btn-pause-controls').addEventListener('click', () => this.showControls());
    $('btn-settings').addEventListener('click', () => this.showSettings());
    $('btn-pause-settings').addEventListener('click', () => this.showSettings());
    $('btn-resume').addEventListener('click', () => this.resume());
    $('btn-quit').addEventListener('click', () => { this.save(); location.reload(); });
    $('btn-respawn').addEventListener('click', () => this.respawn());
    $('btn-ending-title').addEventListener('click', () => location.reload());
    document.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.state === 'paused' && !this.modal) this.resume();
    });
    // clicking the canvas grabs the mouse again
    this.renderer.domElement.addEventListener('click', () => {
      if ((this.state === 'play' && !this.uiOpen()) || this.state === 'intro') this.input.lock();
    });
  }

  showTitle() {
    this.state = 'title';
    $('loading').classList.add('hidden');
    $('title').classList.remove('hidden');
    $('btn-continue').classList.toggle('hidden', !localStorage.getItem(SAVE_KEY));
    this.time = 17.2;
  }

  private showControls() {
    this.ui.dialog('Controls', `<pre style="font-family:inherit;white-space:pre-wrap;line-height:1.7">${CONTROLS}</pre>`, [{ label: 'Got it' }]);
  }

  private showSettings() {
    const s = this.settings;
    this.ui.dialog('Settings', `
      <div class="row"><span>Mouse sensitivity</span><input id="set-sens" type="range" min="0.3" max="2.5" step="0.1" value="${s.sensitivity}"></div><br>
      <div class="row"><span>Volume</span><input id="set-vol" type="range" min="0" max="1" step="0.05" value="${s.volume}"></div><br>
      <div class="row"><span>Shadows</span><select id="set-shadows"><option value="1" ${s.shadows ? 'selected' : ''}>On</option><option value="0" ${s.shadows ? '' : 'selected'}>Off (faster)</option></select></div>
      <div class="row"><span>Model detail</span><select id="set-detail"><option value="1" ${s.detail ? 'selected' : ''}>High</option><option value="0" ${s.detail ? '' : 'selected'}>Low (faster)</option></select></div>
      <div class="row"><span>Bloom and colour grade</span><select id="set-effects"><option value="1" ${s.effects ? 'selected' : ''}>On</option><option value="0" ${s.effects ? '' : 'selected'}>Off (faster)</option></select></div>`,
      [{ label: 'Done', action: () => this.saveSettings() }]);
    const sens = document.getElementById('set-sens') as HTMLInputElement;
    const vol = document.getElementById('set-vol') as HTMLInputElement;
    const sh = document.getElementById('set-shadows') as HTMLSelectElement;
    const dSel = document.getElementById('set-detail') as HTMLSelectElement;
    dSel.addEventListener('change', () => { s.detail = dSel.value === '1'; });
    const fxSel = document.getElementById('set-effects') as HTMLSelectElement;
    fxSel.addEventListener('change', () => { s.effects = fxSel.value === '1'; this.applySettings(); });
    sens.addEventListener('input', () => { s.sensitivity = Number(sens.value); this.applySettings(); });
    vol.addEventListener('input', () => { s.volume = Number(vol.value); this.applySettings(); });
    sh.addEventListener('change', () => { s.shadows = sh.value === '1'; this.applySettings(); });
  }

  private loadSettings() {
    try { Object.assign(this.settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}')); } catch { /* defaults */ }
    this.applySettings();
  }

  private saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings)); } catch { /* ignore */ }
  }

  private applySettings() {
    this.player.sensitivity = 0.0022 * this.settings.sensitivity;
    audio.setVolume(this.settings.volume);
    this.sky.sun.castShadow = this.settings.shadows;
    this.fx.enabled = this.settings.effects;
  }

  newGame() {
    localStorage.removeItem(SAVE_KEY);
    this.difficulty = Number((document.getElementById('difficulty') as HTMLSelectElement).value) || 1;
    $('title').classList.add('hidden');
    this.state = 'intro';
    this.fade(1, 0);
    this.intro.start();
    this.input.lock();
  }

  continueGame() {
    $('title').classList.add('hidden');
    if (!this.load()) { this.newGame(); return; }
    this.enterPlay();
    this.toast(`Day ${this.day}. Welcome back.`);
  }

  /** After the crash intro: wake up on the beach. */
  private startAfterIntro() {
    const L = this.world.layout;
    this.time = 14;
    this.flags = {};
    this.stats = new Stats();
    if (this.intro.braced < 2) { this.stats.health = 65; }
    this.player.teleport(L.wake, Math.atan2(-(L.fuselage.x - L.wake.x), -(L.fuselage.z - L.wake.z)));
    this.player.pitch = -0.1;
    this.enterPlay();
    this.fade(1, 0);
    setTimeout(() => this.fade(0), 300);
    setTimeout(() => this.subtitle('Your head is pounding. Salt water in your mouth. The plane... where is everyone?', 5000), 1500);
    this.quests.index = 0;
    this.save();
  }

  private enterPlay() {
    this.state = 'play';
    $('hud').classList.remove('hidden');
    this.input.lock();
  }

  pause() {
    if (this.state !== 'play') return;
    this.state = 'paused';
    $('pause').classList.remove('hidden');
    this.input.unlock();
  }

  resume() {
    if (this.state !== 'paused') return;
    $('pause').classList.add('hidden');
    this.state = 'play';
    this.input.lock();
  }

  fade(v: number, transition?: number) {
    const el = $('fade') as HTMLElement;
    if (transition !== undefined) { el.style.transition = 'none'; el.style.opacity = String(v); void el.offsetWidth; el.style.transition = ''; return; }
    el.style.opacity = String(v);
  }

  closeAllPanels() {
    this.ui.closePanel();
    for (const id of ['raft-panel', 'radio-panel', 'dialog']) $(id).classList.add('hidden');
    this.modal = null;
    this.openStorage = null;
    if (this.state === 'play') this.input.lock();
  }

  openModal(id: 'raft-panel' | 'radio-panel' | 'dialog') {
    for (const m of ['raft-panel', 'radio-panel', 'dialog']) $(m).classList.add('hidden');
    $(id).classList.remove('hidden');
    this.modal = id;
    this.input.unlock();
  }

  private togglePanel(tab: string) {
    if (this.ui.panelOpen) { this.closeAllPanels(); return; }
    this.ui.openPanel(tab);
    this.input.unlock();
  }

  onObjective(o: Objective) {
    audio.play('objective');
    this.toast(`New objective: ${o.title}`);
    if (o.id !== 'wreck') this.save();
  }

  // ---------------- main loop ----------------

  start() {
    const tick = () => {
      const now = performance.now();
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      try { this.frame(dt); } catch (err) { console.error(err); }
      this.fpsFrames++;
      if (now - this.fpsT > 1000) { this.__fps = this.fpsFrames; this.fpsFrames = 0; this.fpsT = now; }
      this.input.endFrame();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  private frame(dt: number) {
    switch (this.state) {
      case 'title': {
        this.titleT += dt;
        const c = this.world.layout.crashShore;
        const a = this.titleT * 0.03;
        this.camera.position.set(c.x + Math.cos(a) * 160, 45, c.z - 120 + Math.sin(a) * 160);
        this.camera.lookAt(c.x, 5, c.z - 120);
        this.world.ocean.update(this.clock += dt, this.camera.position);
        this.world.updateDetail(this.camera.position, !this.settings.detail);
        this.sky.update(this.hour, this.camera.position, this.world.ocean, this.weather);
        this.structures.update(this.clock, this.camera.position);
        audio.loop('surf', 0.1);
        this.fx.render(this.scene, this.camera);
        return;
      }
      case 'intro': {
        this.intro.camera.aspect = this.camera.aspect;
        this.intro.camera.updateProjectionMatrix();
        const done = this.intro.update(dt, this.input, (v) => this.fade(v));
        this.fx.render(this.intro.scene, this.intro.camera);
        if (done) this.startAfterIntro();
        return;
      }
      case 'play': this.update(dt); break;
      case 'ending': this.updateEnding(dt); break;
      default: break;
    }
    this.fx.render(this.scene, this.camera);
  }

  private update(dt: number) {
    const input = this.input;
    this.clock += dt;
    this.totals.playSeconds += dt;
    const dtH = this.busy ? 0 : dt / 60;
    this.time += dtH;

    // ---- keyboard UI ----
    if (!this.busy) {
      if (input.hit('Tab')) this.togglePanel('inventory');
      if (input.hit('KeyJ')) this.togglePanel('journal');
      if (input.hit('KeyM')) this.togglePanel('map');
      if (input.hit('Escape')) {
        if (this.build) this.cancelBuild();
        else if (this.uiOpen()) this.closeAllPanels();
      }
    }
    const enabled = !this.uiOpen() && (input.locked || navigator.webdriver);

    // hotbar
    for (let i = 0; i < 6; i++) if (input.hit(`Digit${i + 1}`)) this.hotbarIndex = i;
    if (input.wheel && enabled && !this.build) this.hotbarIndex = (this.hotbarIndex + (input.wheel > 0 ? 1 : 5)) % 6;
    this.view.set(this.held?.id ?? null);

    // ---- player ----
    const swimming = this.player.mode === 'swim';
    this.player.update(dt, input, { canSprint: this.stats.stamina > 5, speedMul: this.stats.speedMultiplier(), time: this.clock, enabled });
    if (this.player.mode === 'climb') {
      const onLedge = [8, 16, 25].some((y) => Math.abs(this.player.climbY - y) < 0.4);
      this.stats.tickStamina(dt, this.player.climbing ? 'climb' : onLedge ? 'idle' : 'climb', false);
      if (this.stats.stamina <= 0) { this.player.stopClimb(true); this.toast('Your grip fails!'); }
    } else if (this.player.mode !== 'raft') {
      const mode = swimming ? 'swim' : this.player.sprinting ? 'sprint' : this.player.moving ? 'walk' : 'idle';
      this.stats.tickStamina(dt, mode, this.sky.night > 0.5);
    }
    if (this.player.mode === 'swim' && this.stats.stamina <= 0) { this.stats.damage(10 * dt, 'drowning'); this.hurtFlash = 0.5; }

    // ---- world systems ----
    this.raft.update(dt);
    this.animals.update(dt);
    this.weather.update(dt, this.time, this.camera.position);
    this.structures.tick(dtH, this.weather.raining);
    this.structures.update(this.clock, this.camera.position);
    this.tower.update(dt);
    this.world.ocean.update(this.clock, this.camera.position);
    this.world.updateDetail(this.camera.position, !this.settings.detail);
    this.sky.update(this.hour, this.player.pos, this.world.ocean, this.weather);

    // ---- vitals ----
    const h = this.hour;
    const cold = h >= 21 || h < 5 ? 1 : h >= 19 || h < 7 ? 0.5 : 0;
    this.stats.tick(dtH, {
      sprinting: this.player.sprinting, swimming: this.player.mode === 'swim', coldFactor: cold,
      nearFire: this.structures.fireNear(this.player.pos, 4.5), inShelter: this.inShelter(),
      raining: this.weather.raining > 0.3, blanket: this.inv.count('blanket') > 0, difficulty: this.difficulty,
    });
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 2);

    // torch burns while held
    const held = this.held;
    if (held?.id === 'torch' && held.d !== undefined) {
      held.d -= dt;
      if (held.d <= 0) { this.inv.slots[this.hotbarIndex] = null; this.feed('Your torch burned out'); this.onInventoryChanged(); }
    }
    this.view.update(dt, this.player.moving, this.heldTorchLit(), this.clock);
    if (this.flareT > 0) { this.flareT -= dt; this.flareLight.intensity = Math.max(0, this.flareT) * 40; this.flareLight.position.y += dt * 25; }

    // ---- interaction ----
    if (this.build) this.updateBuild(input, enabled);
    else if (this.player.mode !== 'raft') this.updateInteraction(dt, input, enabled);
    else {
      this.ui.prompt('');
      if (enabled && input.clicked[0]) this.useHeld();
    }

    // ---- timers ----
    this.respawnAcc += dt;
    if (this.respawnAcc > 1) {
      this.respawnAcc = 0;
      for (const e of this.depleted) if (this.time >= (e.depletedUntil ?? 0)) {
        e.depletedUntil = undefined;
        e.hp = 100;
        this.world.setVisible(e, true);
        this.depleted.delete(e);
        this.markDirty(e);
      }
      const due = this.timers.filter((t) => this.time >= t.at);
      this.timers = this.timers.filter((t) => this.time < t.at);
      due.forEach((t) => t.fn());
      this.checkTriggers();
      this.quests.update();
    }
    this.autosaveAcc += dt;
    if (this.autosaveAcc > 180) { this.autosaveAcc = 0; this.save(); }

    // ---- ambience ----
    const p = this.player.pos;
    const ground = this.world.terrain.height(p.x, p.z);
    const coastal = clamp(1 - (ground - 1) / 14, 0, 1);
    audio.loop('surf', 0.06 + coastal * 0.22);
    audio.loop('wind', 0.03 + clamp(p.y / 70, 0, 1) * 0.12 + this.weather.storm * 0.2);
    audio.loop('insects', this.sky.night > 0.6 && ground > 2 ? 0.015 : 0);
    const nearFire = this.structures.list.filter((s) => this.structures.isFire(s)).reduce((m, s) => Math.min(m, s.pos.distanceTo(p)), 99);
    audio.loop('fire', nearFire < 12 ? 0.12 * (1 - nearFire / 12) : 0);

    this.ui.updateHUD();
    if (this.stats.dead) this.die();
  }

  // ---------------- interaction ----------------

  private near: Entity[] = [];

  private findTarget(): Target | null {
    const eye = this.player.eye;
    const fwd = this.player.forward();
    this.world.hash.query(eye.x, eye.z, 7, this.near);
    let best: Target | null = null;
    let bestScore = Infinity;
    const v = new THREE.Vector3();
    const reachBonus = this.held && item(this.held.id).tool?.reach ? 1.4 : 0;
    for (const e of this.near) {
      if (e.removed || e.type === 'trigger' || (e.type === 'raft' && this.raft.stage === 0)) continue;
      if (e.depletedUntil && e.type !== 'palm') continue;
      if (e.type === 'water') continue;
      v.copy(e.pos); v.y += e.focusY;
      v.sub(eye);
      const t = v.dot(fwd);
      if (t < 0) continue;
      const perp = Math.sqrt(Math.max(0, v.lengthSq() - t * t));
      const maxDist = 2.6 + e.reach + (e.kind === 'animal' ? reachBonus : 0);
      if (t > maxDist) continue;
      const allowed = e.reach + 0.45;
      if (perp > allowed) continue;
      const score = perp / allowed + t * 0.08;
      if (score < bestScore) { bestScore = score; best = { kind: 'entity', e, dist: t }; }
    }
    if (best) return best;
    // water under the crosshair
    for (let d = 0.6; d < 3.4; d += 0.2) {
      const p = eye.clone().addScaledVector(fwd, d);
      const ground = this.world.terrain.height(p.x, p.z);
      const pond = this.world.terrain.isInPond(p.x, p.z);
      const level = pond ? this.world.terrain.pondLevel : 0.1;
      if (p.y < level + 0.2 && ground < level) return { kind: 'water', fresh: pond, point: p, depth: level - ground };
      if (p.y < ground) break;
    }
    return null;
  }

  private toolOf(s: Stack | null) {
    return s ? item(s.id).tool : undefined;
  }

  private canHarvest(e: Entity): { ok: boolean; why?: string; verb: string } {
    const spec = NODES[e.type];
    const tool = this.toolOf(this.held);
    const verb = e.type === 'tree' || e.type === 'big_tree' ? 'Chop' : e.type === 'palm' ? 'Cut leaves' : e.type === 'boulder' ? 'Break' : e.type === 'scrap' ? 'Pry loose' : 'Cut';
    if (!spec || spec.harvest === 'hand') return { ok: false, verb };
    if (spec.harvest.includes('any')) return { ok: true, verb };
    const types = spec.harvest as string[];
    if (!tool || !types.includes(tool.type)) {
      const need = types.map((t) => (t === 'axe' ? 'an axe' : t === 'knife' ? 'a knife' : 'a pickaxe')).join(' or ');
      return { ok: false, why: `Needs ${need}`, verb };
    }
    if ((spec.minTier ?? 0) > tool.tier) return { ok: false, why: 'Needs a metal axe', verb };
    return { ok: true, verb };
  }

  private promptFor(t: Target): { html: string; hp?: number } {
    if (t.kind === 'water') {
      const hasEmpty = this.inv.count('bottle_empty') + this.inv.count('cup_empty') > 0;
      const fishing = this.held && this.toolOf(this.held)?.type === 'spear' && t.depth > 0.4;
      if (!t.fresh) return { html: `<b>E</b> Drink seawater${fishing ? ' · <b>LMB</b> Spear fish' : ''}` };
      return { html: `<b>E</b> Drink${hasEmpty ? ' · <b>F</b> Fill container' : ''}${fishing ? ' · <b>LMB</b> Spear fish' : ''}` };
    }
    const e = t.e;
    const name = e.label;
    switch (e.kind) {
      case 'pickup':
        if (e.type === 'loot') return { html: `<b>E</b> Search ${name}` };
        if (e.type === 'loot_static') return { html: `<b>E</b> Take ${name}` };
        return { html: `<b>E</b> Pick up ${name}` };
      case 'animal':
        return { html: `<b>LMB</b> Attack ${name}`, hp: ((e.hp ?? 0) / (e.maxHp ?? 1)) * 100 };
      case 'node': {
        const spec = NODES[e.type];
        if (e.type === 'palm') {
          const leaves = !(e.data.leavesUntil > this.time);
          const parts = [];
          if (e.data.coconuts > 0) parts.push(`<b>E</b> Shake for coconuts`);
          if (leaves) parts.push(`<b>LMB</b> Cut palm leaves`);
          return { html: `${name}\n${parts.join(' · ') || 'Nothing to take right now'}`, hp: leaves ? e.hp : undefined };
        }
        if (spec.harvest === 'hand') return { html: `<b>E</b> Gather ${name}` };
        const c = this.canHarvest(e);
        return { html: c.ok ? `<b>LMB</b> ${c.verb} ${name}` : `${name}\n<span class="miss">${c.why}</span>`, hp: e.hp };
      }
      case 'structure': return { html: this.structurePrompt(e) };
      default: return { html: this.specialPrompt(e) };
    }
  }

  private structurePrompt(e: Entity) {
    const d = e.data;
    switch (e.type) {
      case 'campfire':
        if (this.structures.isFire(e)) return `Campfire (${d.fuel.toFixed(1)} h of fuel)\n<b>E</b> Cook / boil · <b>F</b> Add stick`;
        return `Campfire${d.fuel > 0 ? '' : ' (no fuel)'}\n${d.fuel > 0 ? '<b>E</b> Light fire · ' : ''}<b>F</b> Add stick`;
      case 'signal_fire':
        if (this.structures.isFire(e)) return `Signal fire (${d.fuel.toFixed(1)} h)\n<b>F</b> Add log (+2 h)`;
        return `Signal fire\n<b>E</b> Light it${d.fuel < 14 ? ' · <b>F</b> Add log' : ''}`;
      case 'lean_to': case 'shelter': return `${e.label}\n<b>E</b> Sleep`;
      case 'workbench': return '<b>E</b> Use workbench';
      case 'storage_box': return '<b>E</b> Open storage box';
      case 'rain_collector': return `Rain collector (${Math.floor(d.water)}/5)\n${d.water >= 1 ? '<b>E</b> Drink' : 'Empty, waiting for rain'}${d.water >= 1 && this.inv.count('bottle_empty') + this.inv.count('cup_empty') ? ' · <b>F</b> Fill container' : ''}`;
    }
    return e.label;
  }

  private specialPrompt(e: Entity) {
    switch (e.type) {
      case 'water': return '<b>E</b> Drink';
      case 'raft_site': return this.flags.raftPlan ? '<b>E</b> Raft build site' : 'A sheltered cove';
      case 'raft':
        if (this.raft.at === 'site') return this.flags.raftPlan ? '<b>E</b> Raft build site' : 'A sheltered cove';
        return this.raft.launchable ? '<b>E</b> Board raft' : 'Raft';
      case 'note': return `<b>E</b> Read ${e.label}`;
      case 'ladder': return '<b>E</b> Climb the ladder';
      case 'antenna': return this.tower.antennaPrompt();
      case 'generator': return this.tower.generatorPrompt();
      case 'fuse_box': return this.tower.fuseBoxPrompt();
      case 'radio': return '<b>E</b> Use radio';
      case 'cot': return '<b>E</b> Sleep on the cot';
      case 'structure_static': return '<b>E</b> Use workbench';
      case 'dark_loot': return this.heldTorchLit() ? `<b>E</b> Search ${e.label}` : 'Too dark to see anything. Hold a torch.';
      case 'lost_bag': return '<b>E</b> Recover your things';
      case 'helipad': return 'Helipad';
    }
    return e.label;
  }

  private updateInteraction(dt: number, input: Input, enabled: boolean) {
    this.swingCd = Math.max(0, this.swingCd - dt);
    // timed hand gathering
    if (this.action) {
      const a = this.action;
      a.t += dt;
      this.ui.actionBar(a.t / a.dur);
      if (a.e.pos.distanceTo(this.player.pos) > 4.5 || !enabled) { this.action = null; this.ui.actionBar(null); }
      else if (a.t >= a.dur) { this.action = null; this.ui.actionBar(null); a.done(); }
      return;
    }
    this.target = enabled ? this.findTarget() : null;
    if (!enabled && !this.uiOpen()) this.ui.prompt('Click to resume');
    else if (this.target) {
      const p = this.promptFor(this.target);
      this.ui.prompt(p.html, p.hp);
    } else this.ui.prompt(this.player.mode === 'climb' ? 'W/S climb · Space let go' : '');
    if (!enabled) return;
    if (input.hit('KeyE') && this.target) this.primary(this.target);
    else if (input.hit('KeyF') && this.target) this.secondary(this.target);
    if (input.clicked[0]) this.useHeld();
  }

  private gather(e: Entity, dur: number, fn: () => void) {
    this.action = { t: 0, dur, e, done: fn };
  }

  private yieldFrom(e: Entity) {
    const spec = NODES[e.type];
    for (const [id, a, b] of spec.yield) this.give(id, a + Math.floor(Math.random() * (b - a + 1)));
    audio.play('pickup');
  }

  private deplete(e: Entity) {
    const spec = NODES[e.type];
    if (spec?.respawnH && e.type !== 'palm') {
      e.depletedUntil = this.time + spec.respawnH;
      this.world.setVisible(e, false);
      this.depleted.add(e);
    } else if (e.kind === 'pickup' && e.data.respawnH) {
      e.depletedUntil = this.time + e.data.respawnH;
      this.world.setVisible(e, false);
      this.depleted.add(e);
    } else {
      this.removeNode(e);
    }
    this.markDirty(e);
  }

  private removeNode(e: Entity) {
    this.world.removeEntity(e);
    if (e.type === 'tree' || e.type === 'big_tree') this.world.poolAt('stump', e.pos.z).add(e.pos, e.rot, e.inst?.scale ?? 1);
  }

  private primary(t: Target) {
    if (t.kind === 'water') {
      if (t.fresh) {
        this.stats.thirst = Math.min(100, this.stats.thirst + 25);
        audio.play('drink');
        if (Math.random() < 0.3) { this.stats.sick = Math.max(this.stats.sick, 2); this.toast('The water tasted off. You feel queasy. (Boil water at a campfire to be safe.)'); }
        else this.feed('Drank fresh water +25');
      } else {
        this.stats.thirst = Math.max(0, this.stats.thirst - 10);
        this.stats.damage(5, 'drinking seawater');
        audio.play('drink');
        this.toast('Salt water! That only made you thirstier.');
      }
      return;
    }
    const e = t.e;
    if (e.kind === 'pickup') {
      if (e.type === 'loot' || e.type === 'loot_static') {
        for (const l of e.data.loot as { item: string; n: number }[]) {
          if (l.item === '__backpack') {
            this.hasBackpack = true;
            this.inv.resize(30);
            this.toast('Found a backpack! +10 inventory slots');
          } else this.give(l.item, l.n);
        }
        this.flags[`looted:${e.id}`] = true;
        audio.play('pickup');
        this.world.removeEntity(e);
        this.markDirty(e);
        return;
      }
      const id = e.data.item as string;
      if (this.inv.spaceFor(id) < 1) { this.toast('Your inventory is full!'); audio.play('deny'); return; }
      this.give(id, e.data.n ?? 1);
      audio.play('pickup');
      this.deplete(e);
      return;
    }
    if (e.kind === 'node') {
      const spec = NODES[e.type];
      if (e.type === 'palm') {
        if (e.data.coconuts > 0) {
          this.gather(e, 0.8, () => {
            e.data.coconuts--;
            this.give('coconut', 1);
            audio.play('hit');
            if (e.data.coconuts <= 0) this.later(72, () => { e.data.coconuts = 2; this.markDirty(e); });
            this.markDirty(e);
          });
        }
        return;
      }
      if (spec.harvest === 'hand') {
        this.gather(e, spec.actionTime ?? 0.8, () => { this.yieldFrom(e); this.deplete(e); });
      }
      return;
    }
    if (e.kind === 'structure') return this.useStructure(e);
    this.useSpecial(e);
  }

  private secondary(t: Target) {
    if (t.kind === 'water') {
      if (t.fresh) this.fillContainer(false);
      return;
    }
    const e = t.e;
    if (e.type === 'campfire') {
      if (e.data.fuel >= 8) { this.toast('The fire has plenty of fuel.'); return; }
      if (!this.inv.remove('stick', 1)) { this.toast('You need sticks to fuel the fire.'); audio.play('deny'); return; }
      e.data.fuel = Math.min(8, e.data.fuel + 1);
      audio.play('ignite');
      this.onInventoryChanged();
    } else if (e.type === 'signal_fire') {
      if (e.data.fuel >= 14) return;
      if (!this.inv.remove('log', 1)) { this.toast('You need logs to feed the signal fire.'); audio.play('deny'); return; }
      e.data.fuel = Math.min(14, e.data.fuel + 2);
      audio.play('ignite');
      this.onInventoryChanged();
    } else if (e.type === 'rain_collector') {
      if (e.data.water >= 1) { const n = this.fillContainer(true, Math.floor(e.data.water)); e.data.water -= n; }
    }
  }

  /** Fill an empty bottle or cup. Returns charges used. */
  private fillContainer(clean: boolean, max = 99): number {
    const bi = this.inv.firstIndex('bottle_empty');
    if (bi >= 0) {
      const n = Math.min(2, max);
      this.inv.slots[bi] = { id: clean ? 'bottle_clean' : 'bottle_dirty', n: 1, d: n };
      audio.play('drink');
      this.feed(`Filled the bottle${clean ? ' with clean water' : ''}`);
      this.onInventoryChanged();
      return n;
    }
    if (this.inv.count('cup_empty') > 0) {
      this.inv.remove('cup_empty', 1);
      this.give(clean ? 'cup_clean' : 'cup_dirty', 1);
      audio.play('drink');
      return 1;
    }
    this.toast('You need an empty bottle or cup.');
    return 0;
  }

  private lightFire(e: Entity): boolean {
    if (e.data.fuel <= 0) { this.toast('Add fuel first (F).'); audio.play('deny'); return false; }
    const lighter = this.inv.slots.find((s) => s?.id === 'lighter');
    const drill = this.inv.slots.find((s) => s?.id === 'bow_drill');
    if (this.heldTorchLit()) { /* use the torch flame */ }
    else if (lighter && lighter.d! > 0) {
      lighter.d!--;
      if (lighter.d! <= 0) { this.inv.remove('lighter', 1); this.toast('The lighter is out of fuel. Craft a bow drill (2 sticks, 1 rope).'); }
    } else if (drill) {
      drill.d!--;
      if (drill.d! <= 0) { this.inv.remove('bow_drill', 1); this.feed('Your bow drill broke'); }
    } else { this.toast('You need a lighter, a bow drill or a lit torch.'); audio.play('deny'); return false; }
    e.data.lit = true;
    audio.play('ignite');
    this.markDirty(e);
    this.onInventoryChanged();
    return true;
  }

  private useStructure(e: Entity) {
    switch (e.type) {
      case 'campfire':
        if (!this.structures.isFire(e)) { this.lightFire(e); return; }
        this.ui.openPanel('inventory');
        this.input.unlock();
        return;
      case 'signal_fire':
        if (!this.structures.isFire(e)) { if (this.lightFire(e)) this.toast('The signal fire roars up, pouring smoke into the sky.'); }
        return;
      case 'lean_to': case 'shelter': this.sleep(e); return;
      case 'workbench': this.ui.openPanel('inventory'); this.input.unlock(); return;
      case 'storage_box': this.openStorage = e; this.ui.openPanel('inventory'); this.input.unlock(); return;
      case 'rain_collector':
        if (e.data.water >= 1) { e.data.water -= 1; this.stats.thirst = Math.min(100, this.stats.thirst + 30); audio.play('drink'); this.feed('Drank rain water +30'); }
        return;
    }
  }

  private useSpecial(e: Entity) {
    switch (e.type) {
      case 'water': return;
      case 'raft_site':
      case 'raft':
        if (e.type === 'raft' && this.raft.at !== 'site') { this.raft.board(); return; }
        if (!this.flags.raftPlan) { this.toast('A gentle sandy slope into calm water. A good place to launch something... if you had a plan.'); return; }
        this.ui.renderRaft();
        this.openModal('raft-panel');
        return;
      case 'note': this.ui.showNote(e.data.note); return;
      case 'ladder': this.player.startClimb(this.world.layout.tower, 25); this.toast('W/S to climb, Space to let go. Rest on the platforms.'); return;
      case 'antenna': this.tower.useAntenna(); return;
      case 'generator': this.tower.useGenerator(); return;
      case 'fuse_box': this.tower.useFuseBox(); return;
      case 'radio': this.ui.openRadio(); this.openModal('radio-panel'); return;
      case 'cot': this.sleep(e); return;
      case 'structure_static': this.ui.openPanel('inventory'); this.input.unlock(); return;
      case 'dark_loot':
        if (!this.heldTorchLit()) { this.toast("It's pitch black back here. You need to hold a torch."); audio.play('deny'); return; }
        for (const l of e.data.loot) this.give(l.item, l.n);
        this.toast('A rusty key tagged "FUSE BOX" lies beside the bones. Poor Marco.');
        this.world.removeEntity(e);
        this.flags[`looted:${e.id}`] = true;
        return;
      case 'lost_bag': this.recoverBag(); return;
    }
  }

  // ---------------- held item use ----------------

  useItemAt(i: number) {
    const s = this.inv.slots[i];
    if (!s) return;
    const d = item(s.id);
    if (d.heal) {
      if (this.stats.health >= 100 && this.stats.sick <= 0) { this.toast("You're not hurt."); return; }
      this.stats.health = Math.min(100, this.stats.health + d.heal);
      if (s.id !== 'bandage') this.stats.sick = 0;
      this.inv.remove(s.id, 1);
      audio.play('craft');
      this.feed(`Used ${d.name}`);
    } else if (d.food) {
      const sick = this.stats.eat(d.food);
      audio.play(d.kind === 'drink' ? 'drink' : 'eat');
      if (s.d !== undefined && d.charges) {
        s.d--;
        if (s.d <= 0) this.inv.slots[i] = { id: d.food.becomes!, n: 1 };
      } else {
        this.inv.remove(s.id, 1);
        if (d.food.becomes) this.inv.add(d.food.becomes, 1);
      }
      if (sick) this.toast('Your stomach turns. You feel sick.');
      if (s.id === 'red_berries') this.toast('Those berries were poisonous!');
      this.feed(`${d.kind === 'drink' ? 'Drank' : 'Ate'} ${d.name}`);
    }
    this.onInventoryChanged();
  }

  private useHeld() {
    const s = this.held;
    const d = s ? item(s.id) : null;
    if (d && (d.food || d.heal)) { this.useItemAt(this.hotbarIndex); return; }
    if (this.swingCd > 0) return;
    if (d?.tool?.type === 'flare') { this.fireFlare(); return; }
    if (d?.tool?.type === 'lighter' || d?.tool?.type === 'firestarter') return;
    // swing
    this.swingCd = 0.55;
    this.view.swing();
    audio.play('swing');
    this.stats.stamina = Math.max(0, this.stats.stamina - 5);
    const tool = d?.tool;
    const tier = tool && (tool.type === 'axe' || tool.type === 'pickaxe' || tool.type === 'knife') ? tool.tier : 0;
    if (this.player.mode === 'raft') {
      if (tool?.type === 'spear' && this.raft.tryHitShark(tool.reach ?? 3)) this.wear(1);
      else if (tool?.type === 'spear' && Math.random() < 0.3) { this.give('raw_fish', 1); this.wear(1); }
      return;
    }
    const t = this.target;
    if (!t) return;
    if (t.kind === 'water') {
      if (tool?.type === 'spear' && t.depth > 0.4) {
        this.wear(1);
        audio.play('splash');
        if (Math.random() < (t.fresh ? 0.25 : 0.4)) this.give('raw_fish', 1); else this.feed('Missed!');
      }
      return;
    }
    const e = t.e;
    if (e.kind === 'animal') {
      const dmg = tool?.damage ?? 3;
      audio.play('hit');
      const died = this.animals.hit(e, dmg);
      if (tool) this.wear(1);
      if (died) audio.play('pickup');
      return;
    }
    if (e.kind === 'node') {
      const spec = NODES[e.type];
      if (spec.harvest === 'hand') return;
      if (e.type === 'palm' && e.data.leavesUntil > this.time) return;
      const c = this.canHarvest(e);
      if (!c.ok) { this.toast(c.why ?? 'You need a better tool.'); audio.play('deny'); return; }
      const hits = spec.hits![Math.min(2, e.type === 'palm' ? (tool ? 1 : 0) : tier)];
      e.hp = (e.hp ?? 100) - 100 / hits;
      audio.play(e.type === 'scrap' ? 'clang' : 'chop');
      if (tool) this.wear(1);
      this.markDirty(e);
      if (e.hp <= 0.01) {
        this.yieldFrom(e);
        if (e.type === 'palm') { e.data.leavesUntil = this.time + (spec.respawnH ?? 48); e.hp = 100; }
        else this.deplete(e);
        if (e.type === 'tree' || e.type === 'big_tree') audio.play('crack');
      }
    }
  }

  private wear(n: number) {
    const s = this.held;
    if (!s || s.d === undefined || item(s.id).kind !== 'tool') return;
    s.d -= n;
    if (s.d <= 0) {
      this.inv.slots[this.hotbarIndex] = null;
      this.toast(`Your ${item(s.id).name} broke!`);
      audio.play('crack');
      const mat = s.id.startsWith('metal') || s.id === 'machete' ? 'scrap' : s.id === 'spear' ? 'stick' : 'stone';
      this.inv.add(mat, 1);
    }
    this.onInventoryChanged();
  }

  private fireFlare() {
    const s = this.held!;
    if ((s.d ?? 0) <= 0) { this.toast('No flares left.'); return; }
    s.d!--;
    audio.play('flare');
    this.flareT = 4;
    this.flareLight.position.copy(this.player.eye).addScaledVector(this.player.forward(), 2);
    this.animals.scare(120);
    this.tower.flare();
    this.feed(`Flare fired (${s.d} left)`);
    if (s.d! <= 0) { this.inv.slots[this.hotbarIndex] = null; }
    this.onInventoryChanged();
  }

  // ---------------- crafting and building ----------------

  craft(r: Recipe) {
    if (r.station !== 'hand' && !this.nearbyStations().includes(r.station)) return;
    if (r.requires && !r.requires.every((id) => this.inv.count(id) > 0)) return;
    if (!this.inv.has(r.needs)) return;
    if (r.transform) {
      const i = this.inv.firstIndex(r.transform.from);
      this.inv.slots[i]!.id = r.transform.to;
    } else {
      // make sure the result fits (consuming may free a slot)
      const snapshot = this.inv.toJSON();
      this.inv.consume(r.needs);
      if (this.inv.spaceFor(r.out, r.count) < r.count) { this.inv.load(snapshot); this.toast('No room in your inventory.'); audio.play('deny'); return; }
      this.inv.add(r.out, r.count);
    }
    if (r.out === 'spear') this.flags.madeSpear = true;
    this.totals.crafted++;
    audio.play('craft');
    this.feed(`Crafted ${ITEMS[r.out].name}${r.count > 1 ? ` ×${r.count}` : ''}`);
    this.onInventoryChanged();
  }

  startBuild(type: string) {
    const def = STRUCTURES.find((s) => s.id === type)!;
    if (!this.inv.has(def.needs)) return;
    this.closeAllPanels();
    const ghostMat = new THREE.MeshBasicMaterial({ color: 0x66ff88, transparent: true, opacity: 0.45, depthWrite: false });
    const ghost = new THREE.Mesh(structureGeo(type), ghostMat);
    this.scene.add(ghost);
    this.build = { type, ghost, rot: this.player.yaw + Math.PI, valid: false, pos: new THREE.Vector3() };
    this.toast('Left click to place · R to rotate · Right click to cancel', 3000);
  }

  private cancelBuild() {
    if (!this.build) return;
    this.scene.remove(this.build.ghost);
    this.build = null;
  }

  private updateBuild(input: Input, enabled: boolean) {
    const b = this.build!;
    const fwd = this.player.forward();
    const flat = new THREE.Vector3(fwd.x, 0, fwd.z).normalize();
    const def = STRUCTURES.find((s) => s.id === b.type)!;
    const dist = 2.2 + def.radius * 1.6;
    const p = this.player.pos.clone().addScaledVector(flat, dist);
    const t = this.world.terrain;
    p.y = t.height(p.x, p.z);
    b.pos.copy(p);
    const n = t.normal(p.x, p.z);
    let valid = p.y > 0.35 && !t.isInPond(p.x, p.z) && n.y > 0.82 && this.player.mode === 'walk';
    if (valid) {
      for (const e of this.world.hash.query(p.x, p.z, 8, this.near)) {
        if (e.removed || e.depletedUntil) continue;
        if (e.kind === 'structure' || e.radius > 0) {
          const r = (e.kind === 'structure' ? e.reach : e.radius) + def.radius * 0.8;
          if (Math.hypot(e.pos.x - p.x, e.pos.z - p.z) < r) { valid = false; break; }
        }
      }
    }
    b.valid = valid;
    b.ghost.position.copy(p);
    b.ghost.rotation.y = b.rot;
    (b.ghost.material as THREE.MeshBasicMaterial).color.set(valid ? 0x66ff88 : 0xff5544);
    this.ui.prompt(valid ? `Place ${def.name}` : `Can't build here`);
    if (!enabled) return;
    if (input.hit('KeyR')) b.rot += Math.PI / 4;
    if (input.clicked[2]) { this.cancelBuild(); return; }
    if (input.clicked[0] && valid) {
      if (!this.inv.consume(def.needs)) { this.cancelBuild(); return; }
      const data: Record<string, any> = {};
      if (b.type === 'campfire') data.fuel = 3;
      if (b.type === 'signal_fire') data.fuel = 10;
      this.structures.create(b.type, p, b.rot, data);
      audio.play('build');
      this.feed(`Built ${def.name}`);
      this.cancelBuild();
      this.onInventoryChanged();
      if (b.type === 'lean_to' || b.type === 'shelter') this.toast('Sleep here at night to skip to morning and save.');
      if (b.type === 'campfire') this.toast('Press E at the fire to light it. F adds sticks.');
    }
  }

  // ---------------- sleep, death, triggers ----------------

  private sleep(bed: Entity) {
    const h = this.hour;
    if (!(h >= 18 || h < 5)) { this.toast("You're not tired yet. You can sleep after 18:00."); return; }
    if (this.animals.hostileNear(this.player.pos, 20)) { this.toast("You can't sleep with animals nearby!"); audio.play('deny'); return; }
    const day = Math.floor(this.time / 24);
    const target = h < 6 ? day * 24 + 6 : (day + 1) * 24 + 6;
    this.busy = true;
    this.fade(1);
    audio.play('sleep');
    setTimeout(() => {
      const ctxBase = { sprinting: false, swimming: false, inShelter: true, raining: false, blanket: this.inv.count('blanket') > 0, difficulty: this.difficulty };
      while (this.time < target && !this.stats.dead) {
        const step = Math.min(0.25, target - this.time);
        this.time += step;
        const hh = this.hour;
        this.weather.plan(this.time);
        const raining = this.time >= this.weather.rainStart && this.time < this.weather.rainEnd;
        this.structures.tick(step, raining ? 1 : 0);
        this.stats.tick(step, { ...ctxBase, raining, coldFactor: hh >= 21 || hh < 5 ? 1 : 0.5, nearFire: this.structures.fireNear(bed.pos, 5) });
      }
      // remove leftover night animals
      for (const a of [...this.animals.list]) if (a.type === 'dog') this.animals.despawn(a);
      this.flags.slept = true;
      this.flags.nights = (Number(this.flags.nights) || 0) + 1;
      const f = new THREE.Vector3(Math.sin(bed.rot), 0, Math.cos(bed.rot));
      this.respawnPoint.copy(bed.pos).addScaledVector(f, bed.type === 'cot' ? 0 : 2.5);
      this.busy = false;
      this.fade(0);
      if (!this.stats.dead) {
        this.save();
        this.toast(`Day ${this.day}, 06:00. You wake up stiff but rested. Game saved.`);
      }
    }, 1300);
  }

  private die() {
    if (this.state !== 'play') return;
    this.state = 'dead';
    this.cancelBuild();
    this.closeAllPanels();
    this.input.unlock();
    this.totals.deaths++;
    $('death').classList.remove('hidden');
    $('death-cause').textContent = `Cause: ${this.stats.lastHarm || 'exhaustion'}`;
    $('death-info').textContent = 'You will wake up at your last bed. You keep your tools; everything else stays where you fell.';
    audio.stopAllLoops();
  }

  private respawn() {
    $('death').classList.add('hidden');
    const deathPos = this.player.pos.clone();
    const onLand = this.world.terrain.height(deathPos.x, deathPos.z) > 0.3;
    // keep tools and story items, drop the rest
    const dropped: (Stack | null)[] = [];
    this.inv.slots.forEach((s, i) => {
      if (!s) return;
      const k = item(s.id).kind;
      if (k === 'tool' || k === 'quest') return;
      dropped.push(s);
      this.inv.slots[i] = null;
    });
    if (dropped.length) this.placeBag(onLand ? deathPos : this.world.layout.wake.clone(), [...this.bagItems, ...dropped]);
    this.stats.health = 50;
    this.stats.hunger = Math.max(this.stats.hunger, 50);
    this.stats.thirst = Math.max(this.stats.thirst, 50);
    this.stats.warmth = Math.max(this.stats.warmth, 60);
    this.stats.stamina = 100;
    this.stats.sick = 0;
    this.stats.wet = 0;
    if (this.player.mode === 'raft') this.raft.disembark(true);
    this.player.teleport(this.respawnPoint);
    for (const a of [...this.animals.list]) if (a.type === 'dog') this.animals.despawn(a);
    this.time += 2;
    this.state = 'play';
    this.input.lock();
    this.toast(dropped.length ? 'Your backpack contents are where you fell. They are marked on your compass.' : 'You come to, aching all over.');
    this.save();
  }

  private placeBag(p: THREE.Vector3, items: (Stack | null)[]) {
    if (this.bag) this.world.removeEntity(this.bag);
    this.bagItems = items.filter(Boolean);
    const obj = M.mesh(M.suitcase(0xd8312a));
    obj.position.copy(p).setY(this.world.terrain.height(p.x, p.z));
    this.world.group.add(obj);
    this.bag = this.world.addEntity({ id: `bag_${Date.now()}`, kind: 'special', type: 'lost_bag', label: 'Your things', pos: obj.position.clone(), rot: 0, radius: 0, reach: 0.8, focusY: 0.2, object: obj, data: {} });
  }

  private recoverBag() {
    const rest: (Stack | null)[] = [];
    for (const s of this.bagItems) if (s) {
      const left = this.inv.add(s.id, s.n, s.d);
      if (left > 0) rest.push({ ...s, n: left });
    }
    this.bagItems = rest;
    audio.play('pickup');
    if (!rest.length && this.bag) { this.world.removeEntity(this.bag); this.bag = null; this.feed('Recovered your things'); }
    else this.toast('Not everything fit. Come back for the rest.');
    this.onInventoryChanged();
  }

  bagPosition() {
    return this.bag && !this.bag.removed ? this.bag.pos : null;
  }

  private checkTriggers() {
    const p = this.player.pos;
    for (const e of this.world.hash.query(p.x, p.z, 45, this.near)) {
      if (e.type !== 'trigger' || !e.data.flag || this.flags[e.data.flag]) continue;
      if (Math.hypot(e.pos.x - p.x, e.pos.z - p.z) > e.data.triggerR) continue;
      this.flags[e.data.flag] = true;
      this.onTrigger(e.data.flag);
    }
  }

  private onTrigger(flag: string) {
    switch (flag) {
      case 'foundWater': this.toast('Fresh water! Drink with E. Boiled water is safer.'); break;
      case 'lookout':
        this.flags.raftPlan = true;
        this.ui.dialog('The view from the hill', `<p>From up here you can see the whole strait. Across the water lies a bigger, steeper island, and on its peak stands a thin red-and-white radio mast.</p><p>The beach on the north-east side of this island slopes gently into a sheltered cove: the perfect place to build and launch a raft.</p><p><b>Raft plan unlocked.</b> Paddle and sail recipes are now available at the workbench.</p>`, [{ label: "Let's build a raft" }]);
        audio.play('objective');
        break;
      case 'island2': this.toast('Tower Island. The mast looms on the summit above you.'); this.save(); break;
      case 'sawOutpost': this.toast('An abandoned research outpost.'); break;
      case 'atTower': this.toast('The radio tower. A hut, a generator and an old helipad.'); break;
    }
  }

  // ---------------- ending ----------------

  beginEnding() {
    if (this.state !== 'play') return;
    this.state = 'ending';
    this.endingT = 0;
    this.closeAllPanels();
    this.input.unlock();
    $('hud').classList.add('hidden');
    audio.play('victory');
    this.player.mode = 'locked';
    localStorage.removeItem(SAVE_KEY);
  }

  private updateEnding(dt: number) {
    this.endingT += dt;
    this.clock += dt;
    this.time += dt / 60;
    this.tower.update(dt);
    this.world.ocean.update(this.clock, this.camera.position);
    this.world.updateDetail(this.camera.position, !this.settings.detail);
    this.sky.update(this.hour, this.tower.heli.position, this.world.ocean, this.weather);
    this.structures.update(this.clock, this.camera.position);
    const heli = this.tower.heli.position;
    const a = 0.6 + this.endingT * 0.12;
    const r = 14 + this.endingT * 6;
    this.camera.position.set(heli.x + Math.cos(a) * r, heli.y + 4 + this.endingT * 2.5, heli.z + Math.sin(a) * r);
    this.camera.lookAt(heli.x, heli.y + 2, heli.z);
    if (this.endingT > 14 && this.endingT < 15) this.fade(1);
    if (this.endingT > 16 && $('ending').classList.contains('hidden')) this.showEndScreen();
  }

  private showEndScreen() {
    this.fade(0);
    const mins = Math.round(this.totals.playSeconds / 60);
    const stats: [string, string][] = [
      ['Days survived', String(this.day)],
      ['Play time', `${Math.floor(mins / 60)} h ${mins % 60} min`],
      ['Items crafted', String(this.totals.crafted)],
      ['Distance walked', `${(this.player.walked / 1000).toFixed(1)} km`],
      ['Distance sailed', `${(this.raft.sailed / 1000).toFixed(2)} km`],
      ['Times you passed out', String(this.totals.deaths)],
      ['Difficulty', this.difficulty < 1 ? 'Easy' : this.difficulty > 1 ? 'Hard' : 'Normal'],
    ];
    $('ending-stats').innerHTML = stats.map(([k, v]) => `<span>${k}</span><span>${v}</span>`).join('');
    $('credits').textContent = `The helicopter climbs over the strait. Below, the little island with its broken plane and its raft beach shrinks into the blue.

STRANDED
Design, code, models and sound generated procedurally with Three.js and WebAudio.
Thanks for playing.`;
    $('ending').classList.remove('hidden');
  }

  // ---------------- save / load ----------------

  save() {
    if (this.state !== 'play' && this.state !== 'paused') return;
    if (this.player.mode === 'raft' || this.player.mode === 'climb' || this.busy) return;
    const entities: SaveData['entities'] = {};
    for (const e of this.dirty) {
      const data: Record<string, any> = {};
      if (e.data.coconuts !== undefined) data.coconuts = e.data.coconuts;
      if (e.data.leavesUntil !== undefined) data.leavesUntil = e.data.leavesUntil;
      entities[e.id] = { hp: e.hp, depletedUntil: e.depletedUntil, removed: e.removed, data };
    }
    const p = this.player.pos;
    const d: SaveData = {
      version: 1, time: this.time, difficulty: this.difficulty, flags: this.flags, quest: this.quests.index,
      player: { x: p.x, y: p.y, z: p.z, yaw: this.player.yaw, walked: this.player.walked },
      stats: this.stats.toJSON(), inv: this.inv.toJSON(), backpack: this.hasBackpack, hotbar: this.hotbarIndex,
      respawn: [this.respawnPoint.x, this.respawnPoint.y, this.respawnPoint.z],
      entities, structures: this.structures.toJSON(), raft: this.raft.toJSON(), tower: this.tower.toJSON(), weather: this.weather.toJSON(),
      bag: this.bag && !this.bag.removed ? { x: this.bag.pos.x, y: this.bag.pos.y, z: this.bag.pos.z, items: this.bagItems } : null,
      totals: this.totals,
    };
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(d)); } catch (err) { console.warn('save failed', err); }
  }

  load(): boolean {
    let d: SaveData;
    try { d = JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null'); } catch { return false; }
    if (!d || d.version !== 1) return false;
    this.time = d.time;
    this.difficulty = d.difficulty;
    this.flags = d.flags ?? {};
    this.quests.index = d.quest;
    this.stats.load(d.stats);
    this.hasBackpack = d.backpack;
    this.inv = new Inventory(d.backpack ? 30 : 20);
    this.inv.load(d.inv);
    this.hotbarIndex = d.hotbar ?? 0;
    this.respawnPoint.set(...d.respawn);
    for (const [id, s] of Object.entries(d.entities)) {
      const e = this.world.entities.get(id);
      if (!e) continue;
      e.hp = s.hp;
      Object.assign(e.data, s.data ?? {});
      if (s.removed) { if (e.kind === 'node' && (e.type === 'tree' || e.type === 'big_tree')) this.removeNode(e); else this.world.removeEntity(e); }
      else if (s.depletedUntil) { e.depletedUntil = s.depletedUntil; this.world.setVisible(e, false); this.depleted.add(e); }
      this.dirty.add(e);
    }
    this.structures.load(d.structures ?? []);
    this.raft.load(d.raft);
    this.tower.load(d.tower);
    this.weather.load(d.weather);
    if (d.bag) this.placeBag(new THREE.Vector3(d.bag.x, d.bag.y, d.bag.z), d.bag.items);
    this.totals = d.totals ?? this.totals;
    this.player.teleport(new THREE.Vector3(d.player.x, d.player.y, d.player.z), d.player.yaw);
    this.player.walked = d.player.walked ?? 0;
    return true;
  }

  private resize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.fx.setSize(window.innerWidth, window.innerHeight, this.renderer.getPixelRatio());
  }

  // ---------------- debug helpers (used by automated tests) ----------------

  debug = {
    give: (id: string, n = 1) => this.give(id, n),
    teleport: (name: string) => {
      const L = this.world.layout as unknown as Record<string, THREE.Vector3>;
      const p = L[name];
      if (p) this.player.teleport(p.clone().add(new THREE.Vector3(0, 0, 3)));
    },
    setTime: (h: number) => { this.time = Math.floor(this.time / 24) * 24 + h; },
    flag: (k: string, v: any = true) => { this.flags[k] = v; },
    objectives: () => OBJECTIVES.map((o) => o.id),
    recipes: () => RECIPES.map((r) => r.id),
    models: M,
    three: THREE,
  };
}

