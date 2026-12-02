import * as THREE from 'three';
import { mulberry32 } from '../core/noise';
import { Terrain, ISLANDS, POND } from './terrain';
import { Layout, applyFlats, computeLayout } from './layout';
import { Colliders, Entity, EntityKind, InstancePool, SpatialHash, placeObject } from './entities';
import * as M from './models';
import { Ocean, makePond } from './water';

export interface NodeSpec {
  label: string;
  /** what can harvest it: 'hand' = E key, otherwise tool types for LMB */
  harvest: 'hand' | ('axe' | 'knife' | 'pickaxe' | 'any')[];
  minTier?: number;
  hits?: [number, number, number]; // hits needed per tier 0/1/2
  yield: [string, number, number][]; // item, min, max
  respawnH?: number; // in-game hours; undefined = never
  radius: number;
  actionTime?: number; // seconds for hand gathering
}

export const NODES: Record<string, NodeSpec> = {
  tree: { label: 'Tree', harvest: ['axe'], minTier: 1, hits: [99, 8, 4], yield: [['log', 3, 3], ['stick', 1, 2]], radius: 0.45 },
  big_tree: { label: 'Large tree', harvest: ['axe'], minTier: 2, hits: [99, 99, 10], yield: [['log', 6, 6], ['stick', 2, 3]], radius: 0.8 },
  palm: { label: 'Palm tree', harvest: ['any'], hits: [3, 2, 1], yield: [['palm_leaf', 2, 2]], respawnH: 48, radius: 0.35 },
  bush: { label: 'Dry bush', harvest: 'hand', yield: [['stick', 2, 3]], respawnH: 24, radius: 0, actionTime: 0.8 },
  berry_bush: { label: 'Berry bush', harvest: 'hand', yield: [['berries', 2, 4]], respawnH: 24, radius: 0, actionTime: 0.8 },
  red_berry_bush: { label: 'Berry bush', harvest: 'hand', yield: [['red_berries', 2, 4]], respawnH: 24, radius: 0, actionTime: 0.8 },
  grass: { label: 'Tall grass', harvest: 'hand', yield: [['fiber', 3, 3]], respawnH: 48, radius: 0, actionTime: 0.9 },
  bamboo: { label: 'Bamboo', harvest: ['knife', 'axe'], hits: [99, 4, 2], yield: [['bamboo', 2, 2]], respawnH: 72, radius: 0.6 },
  aloe: { label: 'Aloe plant', harvest: 'hand', yield: [['aloe', 1, 2]], respawnH: 48, radius: 0, actionTime: 0.6 },
  boulder: { label: 'Boulder', harvest: ['pickaxe'], hits: [99, 5, 3], yield: [['stone', 3, 4]], radius: 1.1 },
  scrap: { label: 'Wreck panel', harvest: ['pickaxe', 'axe'], hits: [99, 6, 4], yield: [['scrap', 3, 3]], radius: 0.6 },
};

export interface PickupSpec { item: string; n: number; label?: string }

export class World {
  terrain = new Terrain();
  layout: Layout;
  group = new THREE.Group();
  ocean = new Ocean();
  hash = new SpatialHash(12);
  colliders = new Colliders();
  entities = new Map<string, Entity>();
  pools = new Map<string, InstancePool>();
  /** objects animated every frame (fires, lamps) */
  flames: THREE.Object3D[] = [];
  towerLamp!: THREE.Mesh;
  private rnd = mulberry32(2024);

  constructor(scene: THREE.Scene) {
    this.layout = computeLayout(this.terrain);
    applyFlats(this.terrain, this.layout);
    this.group.add(this.terrain.buildMeshes());
    this.group.add(this.ocean.mesh);
    this.ocean.bakeDepth((x, z) => this.terrain.height(x, z));
    this.group.add(makePond(POND.x, POND.z, POND.r, this.terrain.pondLevel));
    scene.add(this.group);
    this.buildPools();
    this.populateNature();
    this.buildIsland1Places();
    this.buildIsland2Places();
  }

  // ---------------- helpers ----------------

/** Registers an instanced model. Pools are created per island on first use so each island can switch detail on its own. */
  pool(key: string, geo: () => THREE.BufferGeometry, cap: number, shadow = true, mat: THREE.Material = M.LOWPOLY, deco = false) {
    this.poolSpecs.set(key, { geo, cap, shadow, mat, deco });
  }

  /** The pool for `key` on the island that contains world z. */
  poolAt(key: string, z: number): InstancePool {
    const island = z < -600 ? 2 : 1;
    const id = `${key}#${island}`;
    let p = this.pools.get(id);
    if (!p) {
      const spec = this.poolSpecs.get(key)!;
      spec.hi ??= spec.geo();
      spec.lo ??= M.lowDetail(spec.geo);
      p = new InstancePool(spec.hi, spec.cap, spec.shadow, spec.mat, spec.lo);
      this.pools.set(id, p);
      this.poolMeta.set(p, { island, deco: spec.deco });
      this.detailKey = '';
      this.group.add(p.mesh);
      if (p.lod) this.group.add(p.lod);
    }
    return p;
  }

  /**
   * Level of detail: the island the camera is on (or near) gets the full
   * models, the other one gets light stand-ins and no small decoration.
   */
  updateDetail(cam: THREE.Vector3, forceLow = false) {
    const key = ISLANDS.map((isl) => (Math.hypot(cam.x - isl.cx, cam.z - isl.cz) > Math.max(isl.rx, isl.rz) + 240 ? 'f' : 'n')).join('') + (forceLow ? 'L' : '');
    if (key === this.detailKey) return;
    this.detailKey = key;
    for (const [p, meta] of this.poolMeta) {
      const far = key[meta.island - 1] === 'f';
      p.setDetail(far ? (meta.deco ? 'hidden' : 'far') : forceLow ? 'far' : 'near');
    }
  }
  private poolSpecs = new Map<string, { geo: () => THREE.BufferGeometry; cap: number; shadow: boolean; mat: THREE.Material; deco: boolean; hi?: THREE.BufferGeometry; lo?: THREE.BufferGeometry }>();
  private poolMeta = new Map<InstancePool, { island: number; deco: boolean }>();
  private detailKey = '';

  addEntity(e: Omit<Entity, 'data' | 'focusY'> & { data?: Record<string, any>; focusY?: number }): Entity {
    const ent: Entity = { data: {}, focusY: 0.5, ...e } as Entity;
    if (this.entities.has(ent.id)) throw new Error('dup entity ' + ent.id);
    this.entities.set(ent.id, ent);
    this.hash.insert(ent);
    return ent;
  }

  removeEntity(e: Entity) {
    e.removed = true;
    this.hash.remove(e);
    if (e.object) e.object.parent?.remove(e.object);
    if (e.inst) e.inst.pool.set(e.inst.index, e.pos, e.rot, 0);
  }

  setVisible(e: Entity, visible: boolean) {
    if (e.inst) e.inst.pool.set(e.inst.index, e.pos, e.rot, visible ? e.inst.scale : 0);
    if (e.object) e.object.visible = visible;
  }

  groundAt(x: number, z: number) {
    return new THREE.Vector3(x, this.terrain.height(x, z), z);
  }

  private instEntity(kind: EntityKind, type: string, poolKey: string, pos: THREE.Vector3, rot: number, scale: number, extra: Partial<Entity> = {}) {
    const pool = this.poolAt(poolKey, pos.z);
    const index = pool.add(pos, rot, scale);
    const spec = NODES[type];
    return this.addEntity({
      id: `${type}_${this.entities.size}`,
      kind, type, pos: pos.clone(), rot,
      radius: spec ? spec.radius * scale : 0,
      reach: spec && spec.radius ? spec.radius * scale : 0.3,
      label: spec?.label ?? type,
      inst: { pool, index, scale },
      ...extra,
    });
  }

  private buildPools() {
    for (let i = 0; i < 3; i++) {
      this.pool(`palm${i}`, () => M.palmTree(10 + i), 400, true, M.FOLIAGE_PALM);
      this.pool(`tree${i}`, () => M.broadTree(20 + i), 400, true, M.FOLIAGE_TREE);
      this.pool(`big${i}`, () => M.broadTree(30 + i, true), 60, true, M.FOLIAGE_TREE);
      this.pool(`bush${i}`, () => M.bush(40 + i), 200, true, M.FOLIAGE_LOW);
      this.pool(`rock${i}`, () => M.rock(50 + i, 1.4), 200);
    }
    this.pool('stump', () => M.stump(), 600);
    this.pool('berry_bush', () => M.bush(60, 0x3b4fc4), 120);
    this.pool('red_berry_bush', () => M.bush(61, 0xd2263a), 60);
    this.pool('grass', () => M.grassTuft(70), 400, false, M.FOLIAGE_LOW);
    this.pool('deco_grass', () => M.grassTuft(71), 4000, false, M.FOLIAGE_LOW, true);
    this.pool('bamboo', () => M.bambooCluster(80), 80, true, M.FOLIAGE_TREE_DS);
    this.pool('aloe', () => M.aloePlant(), 60, false, M.LOWPOLY_DS);
    [0xf4f1e8, 0xe86a8a, 0xf2c14e, 0x9a7ff0].forEach((c, i) => this.pool(`flower${i}`, () => M.flowerClump(90 + i, c), 500, false, M.FOLIAGE_LOW, true));
    this.pool('pebbles', () => M.pebbles(95), 1200, false, M.LOWPOLY, true);
    this.pool('fern', () => M.fern(96), 1400, false, M.FOLIAGE_LOW, true);
    this.pool('stick', () => M.stickPickup(), 400, false);
    this.pool('stone', () => M.stonePickup(), 400, false);
    this.pool('coconut', () => M.coconutGround(), 200, false);
    this.pool('scrap', () => M.metalDebris(5), 60);
  }

  // ---------------- nature ----------------

  private scatter(islandId: 1 | 2, count: number, test: (x: number, z: number, h: number, slope: number) => boolean, place: (p: THREE.Vector3, r: () => number) => void, minDist = 3) {
    const isl = ISLANDS[islandId - 1];
    const r = this.rnd;
    let placed = 0, tries = 0;
    const nrm = new THREE.Vector3();
    const near: Entity[] = [];
    while (placed < count && tries < count * 40) {
      tries++;
      const x = isl.cx + (r() * 2 - 1) * isl.rx * 1.1;
      const z = isl.cz + (r() * 2 - 1) * isl.rz * 1.1;
      const h = this.terrain.height(x, z);
      this.terrain.normal(x, z, nrm);
      const slope = 1 - nrm.y;
      if (!test(x, z, h, slope)) continue;
      if (this.inReserved(x, z)) continue;
      if (minDist > 0 && this.hash.query(x, z, minDist, near).some((e) => e.pos.distanceToSquared(new THREE.Vector3(x, e.pos.y, z)) < minDist * minDist)) continue;
      place(new THREE.Vector3(x, h, z), r);
      placed++;
    }
  }

  private reserved: { x: number; z: number; r: number }[] = [];
  private inReserved(x: number, z: number) {
    return this.reserved.some((q) => (x - q.x) ** 2 + (z - q.z) ** 2 < q.r * q.r);
  }

  private populateNature() {
    const L = this.layout;
    this.reserved.push(
      { x: L.fuselage.x, z: L.fuselage.z, r: 16 }, { x: L.cockpit.x, z: L.cockpit.z, r: 8 },
      { x: L.raftSite.x, z: L.raftSite.z, r: 14 }, { x: L.fishingCamp.x, z: L.fishingCamp.z, r: 9 },
      { x: L.outpost.x, z: L.outpost.z, r: 16 }, { x: L.peak.x + 2, z: L.peak.z + 6, r: 30 },
      { x: L.cave.x, z: L.cave.z, r: 11 }, { x: L.dockShed.x, z: L.dockShed.z, r: 9 },
      { x: L.lookout.x, z: L.lookout.z, r: 6 }, { x: L.wake.x, z: L.wake.z, r: 6 },
      { x: L.landing.x, z: L.landing.z, r: 10 },
    );
    const pond = this.terrain;
    const nearPond = (x: number, z: number, a: number, b: number) => { const d = Math.hypot(x - POND.x, z - POND.z); return d > a && d < b; };
    for (const id of [1, 2] as const) {
      const s = id === 1 ? 1 : 0.8;
      // palms on the beach ring
      this.scatter(id, 150 * s, (_x, _z, h, sl) => h > 1.6 && h < 6 && sl < 0.25, (p, r) => {
        const e = this.instEntity('node', 'palm', `palm${Math.floor(r() * 3)}`, p, r() * 6.28, 0.9 + r() * 0.35, { focusY: 1.5 });
        e.data.coconuts = 2;
        e.hp = 100;
      }, 5);
      // broadleaf forest
      this.scatter(id, 200 * s, (x, z, h, sl) => h > 4.5 && sl < 0.45 && !nearPond(x, z, 0, POND.r * 1.3), (p, r) => {
        this.instEntity('node', 'tree', `tree${Math.floor(r() * 3)}`, p, r() * 6.28, 0.85 + r() * 0.4, { focusY: 1.2 });
      }, 4.5);
      this.scatter(id, id === 1 ? 26 : 14, (x, _z, h, sl) => h > 6 && sl < 0.35 && (id === 2 || x > 30), (p, r) => {
        this.instEntity('node', 'big_tree', `big${Math.floor(r() * 3)}`, p, r() * 6.28, 1, { focusY: 1.4 });
      }, 9);
      this.scatter(id, 110 * s, (_x, _z, h, sl) => h > 2.5 && sl < 0.4, (p, r) => {
        this.instEntity('node', 'bush', `bush${Math.floor(r() * 3)}`, p, r() * 6.28, 0.8 + r() * 0.4);
      }, 3);
      this.scatter(id, 45 * s, (_x, _z, h, sl) => h > 3.5 && sl < 0.35, (p, r) => {
        const red = r() < 0.22;
        this.instEntity('node', red ? 'red_berry_bush' : 'berry_bush', red ? 'red_berry_bush' : 'berry_bush', p, r() * 6.28, 0.9 + r() * 0.2);
      }, 3);
      this.scatter(id, 160 * s, (_x, _z, h, sl) => h > 2.2 && sl < 0.4, (p, r) => {
        this.instEntity('node', 'grass', 'grass', p, r() * 6.28, 0.9 + r() * 0.4, { focusY: 0.4 });
      }, 2.5);
      this.scatter(id, 140 * s, (_x, _z, h, sl) => h > 0.8 && sl < 0.45, (p, r) => {
        const e = this.instEntity('pickup', 'stick', 'stick', p.add(new THREE.Vector3(0, 0.02, 0)), r() * 6.28, 1, { label: 'Stick', reach: 0.4, focusY: 0.1 });
        e.data.item = 'stick'; e.data.n = 1; e.data.respawnH = 24;
      }, 2);
      this.scatter(id, 130 * s, (_x, _z, h, sl) => h > 0.6 && sl < 0.5, (p, r) => {
        const e = this.instEntity('pickup', 'stone', 'stone', p, r() * 6.28, 1, { label: 'Stone', reach: 0.4, focusY: 0.1 });
        e.data.item = 'stone'; e.data.n = 1;
      }, 2);
      this.scatter(id, 55 * s, (_x, _z, h, _sl) => h > 0.5, (p, r) => {
        this.instEntity('node', 'boulder', `rock${Math.floor(r() * 3)}`, p, r() * 6.28, 0.8 + r() * 0.8, { focusY: 0.8 });
      }, 6);
      this.scatter(id, 60, (_x, _z, h, sl) => h > 1.2 && h < 3 && sl < 0.2, (p, r) => {
        const e = this.instEntity('pickup', 'coconut', 'coconut', p, r() * 6.28, 1, { label: 'Coconut', reach: 0.4, focusY: 0.1 });
        e.data.item = 'coconut'; e.data.n = 1; e.data.respawnH = 72;
      }, 4);
      // decorative grass, no entity
      const isl = ISLANDS[id - 1];
      const rr = this.rnd;
      const deco = (n: number, fn: (x: number, z: number, h: number) => void) => {
        for (let i = 0; i < n; i++) {
          const x = isl.cx + (rr() * 2 - 1) * isl.rx;
          const z = isl.cz + (rr() * 2 - 1) * isl.rz;
          const h = this.terrain.height(x, z);
          if (h < 0.4 || pond.isInPond(x, z)) continue;
          fn(x, z, h);
        }
      };
      deco(3600, (x, z, h) => { if (h > 3 && h < 55) this.poolAt('deco_grass', z).add(new THREE.Vector3(x, h - 0.02, z), rr() * 6.28, 0.45 + rr() * 0.5); });
      // flowers grow in loose drifts rather than evenly
      deco(260, (x, z, h) => {
        if (h < 3.2 || h > 45) return;
        const fk = `flower${Math.floor(rr() * 4)}`;
        for (let k = 0; k < 5; k++) {
          const fx = x + (rr() - 0.5) * 7, fz = z + (rr() - 0.5) * 7;
          const fh = this.terrain.height(fx, fz);
          if (fh > 3 && !this.inReserved(fx, fz)) this.poolAt(fk, fz).add(new THREE.Vector3(fx, fh - 0.02, fz), rr() * 6.28, 0.8 + rr() * 0.6);
        }
      });
      deco(1100, (x, z, h) => { if (h < 3 || h > 50) this.poolAt('pebbles', z).add(new THREE.Vector3(x, h, z), rr() * 6.28, 0.7 + rr() * 1.3); });
      deco(1300, (x, z, h) => { if (h > 4.5 && h < 50) this.poolAt('fern', z).add(new THREE.Vector3(x, h - 0.02, z), rr() * 6.28, 0.8 + rr() * 0.7); });
    }
    // bamboo and aloe around the pond on Island 1, more bamboo inland on Island 2
    this.scatter(1, 14, (x, z, h) => nearPond(x, z, POND.r * 1.3, POND.r * 3.2) && h > this.terrain.pondLevel, (p, r) => {
      this.instEntity('node', 'bamboo', 'bamboo', p, r() * 6.28, 1, { focusY: 1.2 });
    }, 4);
    this.scatter(1, 12, (x, z, h) => nearPond(x, z, POND.r * 1.2, POND.r * 4) && h > this.terrain.pondLevel, (p, r) => {
      this.instEntity('node', 'aloe', 'aloe', p, r() * 6.28, 1, { focusY: 0.3 });
    }, 3);
    this.scatter(2, 30, (_x, _z, h, sl) => h > 4 && h < 30 && sl < 0.35, (p, r) => {
      this.instEntity('node', 'bamboo', 'bamboo', p, r() * 6.28, 1, { focusY: 1.2 });
    }, 5);
    this.scatter(2, 10, (_x, _z, h) => h > 4 && h < 30, (p, r) => {
      this.instEntity('node', 'aloe', 'aloe', p, r() * 6.28, 1, { focusY: 0.3 });
    }, 3);
    for (const e of this.entities.values()) if (e.kind === 'node' && NODES[e.type]?.hits) {
      const sp = NODES[e.type];
      e.hp = 100; void sp;
    }
  }

  // ---------------- story places ----------------

  private special(id: string, type: string, label: string, pos: THREE.Vector3, opts: { object?: THREE.Object3D; radius?: number; reach?: number; focusY?: number; data?: Record<string, any>; kind?: EntityKind } = {}) {
    if (opts.object) this.group.add(opts.object);
    return this.addEntity({
      id, kind: opts.kind ?? 'special', type, label, pos: pos.clone(), rot: 0,
      radius: opts.radius ?? 0, reach: opts.reach ?? 0.6, object: opts.object, focusY: opts.focusY ?? 0.5, data: opts.data ?? {},
    });
  }

  /** A loot pickup with its own little mesh. */
  lootPickup(id: string, pos: THREE.Vector3, geo: THREE.BufferGeometry, label: string, loot: PickupSpec[], rot = 0) {
    const obj = placeObject(geo, pos, rot);
    return this.special(id, 'loot', label, pos, { object: obj, reach: 0.6, focusY: 0.2, data: { loot }, kind: 'pickup' });
  }

  private local(base: THREE.Vector3, rot: number, lx: number, ly: number, lz: number) {
    const c = Math.cos(rot), s = Math.sin(rot);
    return new THREE.Vector3(base.x + lx * c + lz * s, base.y + ly, base.z - lx * s + lz * c);
  }

  private buildIsland1Places() {
    const L = this.layout;
    const t = this.terrain;
    // fuselage (walk-in), open toward local +x
    const fus = placeObject(M.fuselage(), L.fuselage, L.fuselageRot);
    fus.name = 'fuselage';
    this.group.add(fus);
    {
      const r = L.fuselageRot;
      // hull walls as boxes along local x
      const c = Math.cos(r), s = Math.sin(r);
      for (const side of [-1.75, 1.75]) {
        const p = this.local(L.fuselage, r, 0, 0, side);
        this.colliders.addBox(p.x, p.z, 12, 0.3, r, L.fuselage.y - 1, L.fuselage.y + 3.2);
      }
      const back = this.local(L.fuselage, r, -6, 0, 0);
      this.colliders.addBox(back.x, back.z, 0.3, 3.4, r, L.fuselage.y - 1, L.fuselage.y + 3.2);
      void c; void s;
    }
    const lp = (lx: number, lz: number, ly = 0.15) => this.local(L.fuselage, L.fuselageRot, lx, ly, lz);
    this.special('wreck_check', 'trigger', 'Wreck', lp(2, 0), { reach: 0, data: { triggerR: 9, flag: 'sawWreck' } });
    // seats you can strip for cloth
    let k = 0;
    for (let i = 0; i < 4; i++) for (const side of [-0.85, 0.85]) {
      this.special(`seat_${k++}`, 'loot_static', 'Seat cushion', lp(-4 + i * 1.6, side, 0.5), { reach: 0.4, focusY: 0.2, data: { loot: [{ item: 'cloth', n: 1 }] }, kind: 'pickup' });
    }
    this.lootPickup('w_snack1', lp(-3.2, 0.2), M.suitcase(0x7a2a2a), 'Galley cart', [{ item: 'snack', n: 4 }, { item: 'water_bottle_sealed', n: 2 }]);
    this.lootPickup('w_firstaid', lp(-5.3, -0.8, 1.6), M.crate(), 'Overhead bin', [{ item: 'first_aid', n: 1 }, { item: 'blanket', n: 1 }]);
    this.lootPickup('w_backpack', lp(-1.0, 0.1), M.suitcase(0x3a5a2a), 'Backpack', [{ item: '__backpack', n: 1 }, { item: 'knife', n: 1 }]);
    // cockpit section, a few metres along the beach
    const cp = placeObject(M.cockpit(), L.cockpit, L.fuselageRot + 0.6);
    this.group.add(cp);
    const cpl = (lx: number, lz: number) => this.local(L.cockpit, L.fuselageRot + 0.6, lx, 0.1, lz);
    this.colliders.addBox(L.cockpit.x, L.cockpit.z, 3.0, 2.8, L.fuselageRot + 0.6, L.cockpit.y - 1, L.cockpit.y + 3);
    this.lootPickup('w_cockpit', cpl(2.3, 0.8), M.crate(), 'Cockpit locker', [
      { item: 'lighter', n: 1 }, { item: 'flare_gun', n: 1 }, { item: 'logbook', n: 1 }, { item: 'freq_note', n: 1 },
    ]);
    // wing on the beach
    const wingPos = t.shorePoint(1, Math.PI / 2 + 0.28, 1.4);
    this.group.add(placeObject(M.wing(), wingPos, 0.9));
    this.colliders.addBox(wingPos.x, wingPos.z, 9, 2.4, 0.9, wingPos.y - 1, wingPos.y + 0.6);
    // scattered luggage along the tide line
    const out = L.crashOut;
    const along = new THREE.Vector3(-out.z, 0, out.x);
    const r = mulberry32(77);
    const lootTable: PickupSpec[][] = [
      [{ item: 'cloth', n: 3 }, { item: 'rope', n: 1 }],
      [{ item: 'cloth', n: 2 }, { item: 'bandage', n: 1 }],
      [{ item: 'cloth', n: 3 }, { item: 'snack', n: 2 }],
      [{ item: 'rope', n: 2 }, { item: 'cloth', n: 1 }],
      [{ item: 'cloth', n: 2 }, { item: 'water_bottle_sealed', n: 1 }],
      [{ item: 'cloth', n: 2 }, { item: 'first_aid', n: 1 }, { item: 'snack', n: 2 }],
    ];
    lootTable.forEach((loot, i) => {
      const d = -36 + i * 13 + r() * 5;
      const p = L.crashShore.clone().addScaledVector(along, d).addScaledVector(out, -2 - r() * 6);
      p.y = t.height(p.x, p.z);
      const cols = [0x2d5d8a, 0x8a2d4a, 0x3a3a3a, 0x8a6a2d, 0x2d8a6a, 0x6a2d8a];
      this.lootPickup(`suitcase_${i}`, p, M.suitcase(cols[i]), 'Suitcase', loot, r() * 6);
    });
    // metal panels around the crash
    for (let i = 0; i < 12; i++) {
      const p = L.crashShore.clone().addScaledVector(along, -30 + r() * 70).addScaledVector(out, -1 - r() * 12);
      p.y = t.height(p.x, p.z);
      const e = this.instEntity('node', 'scrap', 'scrap', p, r() * 6.28, 1, { focusY: 0.3 });
      e.hp = 100;
    }
    this.special('wake_flag', 'trigger', '', L.wake, { reach: 0 });

    // lookout trigger
    this.special('lookout', 'trigger', 'Cliff lookout', L.lookout, { reach: 0, data: { triggerR: 9, flag: 'lookout' } });
    // pond
    this.special('pond', 'water', 'Fresh water pond', new THREE.Vector3(POND.x, t.pondLevel, POND.z), { reach: POND.r, focusY: 0, data: { fresh: true } });
    this.special('pond_trigger', 'trigger', '', new THREE.Vector3(POND.x, t.pondLevel, POND.z), { reach: 0, data: { triggerR: POND.r + 10, flag: 'foundWater' } });

    // raft build site
    const raft = this.special('raft_site', 'raft_site', 'Raft beach', L.raftSite, { reach: 3.5, focusY: 0.6 });
    raft.rot = L.raftRot;
    this.special('raft_trigger', 'trigger', '', L.raftSite, { reach: 0, data: { triggerR: 14, flag: 'sawRaftBeach' } });

    // abandoned fishing camp with a note and supplies
    this.group.add(placeObject(M.fishingCamp(), L.fishingCamp, L.fishingCampRot));
    const fc = (lx: number, lz: number) => this.local(L.fishingCamp, L.fishingCampRot, lx, 0, lz);
    this.lootPickup('camp_crate', fc(0.8, 0.3).add(new THREE.Vector3(0, 0.5, 0)), M.crate(), 'Old fishing crate', [{ item: 'rope', n: 3 }, { item: 'cloth', n: 4 }, { item: 'nails', n: 8 }]);
    this.special('camp_note', 'note', 'Weathered note', fc(-0.6, 0.2).add(new THREE.Vector3(0, 0.05, 0)), { object: placeObject(new M.ModelBuilder().add(new THREE.BoxGeometry(0.3, 0.02, 0.4), 0xf0ead0).build(), fc(-0.6, 0.2).add(new THREE.Vector3(0, 0.05, 0))), reach: 0.4, data: { note: 'fishing' } });

    // tail section on the reef
    this.group.add(placeObject(M.tailSection(), L.tail, 0.8));
    this.lootPickup('tail_loot', L.tail.clone().add(new THREE.Vector3(0.5, 1.5, 0.6)), M.crate(), 'Tail cargo hold', [{ item: 'rope', n: 3 }, { item: 'cloth', n: 3 }, { item: 'first_aid', n: 1 }]);
    for (let i = 0; i < 3; i++) {
      const p = L.tail.clone().add(new THREE.Vector3(-3 + i * 3, 0, 4 + (i % 2) * 2));
      p.y = Math.max(t.height(p.x, p.z), -1.2);
      const e = this.instEntity('node', 'scrap', 'scrap', p, i, 1, { focusY: 0.3 });
      e.hp = 100;
    }

    // washed-up crates around Island 1
    const crateLoot: PickupSpec[][] = [
      [{ item: 'rope', n: 2 }, { item: 'scrap', n: 2 }],
      [{ item: 'cloth', n: 3 }, { item: 'water_bottle_sealed', n: 1 }],
      [{ item: 'rope', n: 2 }, { item: 'snack', n: 2 }],
      [{ item: 'scrap', n: 3 }, { item: 'cloth', n: 2 }],
      [{ item: 'rope', n: 3 }],
    ];
    crateLoot.forEach((loot, i) => {
      const p = t.shorePoint(1, -2.3 + i * 1.1, 1.4);
      this.lootPickup(`beach_crate_${i}`, p, M.crate(), 'Washed-up crate', loot, i);
    });
  }

  private buildIsland2Places() {
    const L = this.layout;
    const t = this.terrain;
    // dock and shed with the first jerrycan
    const dock = placeObject(M.dock(), L.dock.clone().setY(0.8), L.dockRot);
    this.group.add(dock);
    this.group.add(placeObject(M.woodenShed(), L.dockShed, facing2(L.dockShed, L.dock)));
    this.colliders.addHutWalls(L.dockShed.x, L.dockShed.z, facing2(L.dockShed, L.dock), 3.4, 3, L.dockShed.y, 1.4);
    this.lootPickup('jerry_dock', this.local(L.dockShed, facing2(L.dockShed, L.dock), 0.8, 0, -0.8), M.jerrycan(), 'Jerrycan', [{ item: 'jerrycan', n: 1 }]);
    this.lootPickup('dock_crate', this.local(L.dockShed, facing2(L.dockShed, L.dock), -0.9, 0, -0.6), M.crate(), 'Supply crate', [{ item: 'rope', n: 2 }, { item: 'scrap', n: 2 }, { item: 'snack', n: 2 }]);
    this.special('landing_trigger', 'trigger', '', L.landing, { reach: 0, data: { triggerR: 40, flag: 'island2' } });

    // research outpost
    const or = L.outpostRot;
    this.group.add(placeObject(M.concreteHut(6, 5), L.outpost, or));
    this.colliders.addHutWalls(L.outpost.x, L.outpost.z, or, 6, 5, L.outpost.y);
    const ol = (lx: number, lz: number, ly = 0) => this.local(L.outpost, or, lx, ly, lz);
    this.lootPickup('jerry_outpost', ol(2.2, -1.8), M.jerrycan(), 'Jerrycan', [{ item: 'jerrycan', n: 1 }]);
    const fb = placeObject(M.fuseBox(), ol(-2.75, -1, 1.4), or + Math.PI / 2);
    this.special('fuse_box', 'fuse_box', 'Locked fuse box', ol(-2.6, -1, 1.4), { object: fb, reach: 0.5, focusY: 0 });
    this.special('outpost_note', 'note', 'Research log', ol(0.5, -2.0, 0.9), { object: placeObject(new M.ModelBuilder().add(new THREE.BoxGeometry(0.3, 0.03, 0.4), 0xf0ead0).build(), ol(0.5, -2.0, 0.9)), reach: 0.4, focusY: 0, data: { note: 'outpost' } });
    const wb = placeObject(M.workbench(), ol(0.5, -2.0), or);
    this.group.add(wb);
    this.special('outpost_bench', 'structure_static', 'Old workbench', ol(0.5, -2.0), { reach: 1.2, focusY: 0.9, data: { station: 'workbench' } });
    this.group.add(placeObject(M.fence(14), ol(0, 6), or));
    this.group.add(placeObject(M.fence(10), ol(-7, 1), or + Math.PI / 2));
    this.special('outpost_trigger', 'trigger', '', L.outpost, { reach: 0, data: { triggerR: 14, flag: 'sawOutpost' } });

    // cave with the key
    const cave = placeObject(M.caveRocks(), L.cave, L.caveRot, 1, M.LOWPOLY);
    this.group.add(cave);
    for (let i = 0; i < 11; i++) {
      const a = Math.PI * 0.1 + (i / 10) * Math.PI * 1.8 + Math.PI / 2;
      const p = this.local(L.cave, L.caveRot, Math.cos(a) * 3.6, 0, -Math.sin(a) * 3.6);
      this.colliders.boxes.push({ kind: 'box', x: p.x, z: p.z, hw: 1.1, hd: 1.1, rot: 0, bottom: L.cave.y - 2, top: L.cave.y + 3 });
    }
    const keyPos = this.local(L.cave, L.caveRot, 0.3, 0.02, -1.2);
    this.group.add(placeObject(M.skeleton(), keyPos.clone().setY(keyPos.y), L.caveRot));
    this.special('cave_key', 'dark_loot', 'Skeleton', keyPos, { object: placeObject(M.keyMesh(), this.local(L.cave, L.caveRot, 0.5, 0.05, -0.8)), reach: 0.8, focusY: 0.1, data: { loot: [{ item: 'cave_key', n: 1 }] } });
    this.special('cave_trigger', 'trigger', '', L.cave, { reach: 0, data: { triggerR: 10, flag: 'sawCave' } });

    // tower summit
    const tower = placeObject(M.radioTower(25), L.tower, 0);
    tower.name = 'tower';
    this.group.add(tower);
    this.colliders.addBox(L.tower.x, L.tower.z, 2.4, 2.4, 0, L.tower.y - 1, L.tower.y + 25);
    this.towerLamp = new THREE.Mesh(M.towerLamp(), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff2a1a).multiplyScalar(3) }));
    this.towerLamp.position.copy(L.tower).add(new THREE.Vector3(0, 27.2, 0));
    this.group.add(this.towerLamp);
    this.special('ladder', 'ladder', 'Tower ladder', L.tower.clone().add(new THREE.Vector3(0, 0, 1.4)), { reach: 0.8, focusY: 1.2 });
    this.special('antenna', 'antenna', 'Antenna cable', L.tower.clone().add(new THREE.Vector3(0, 25, 0)), { reach: 1.5, focusY: 0.8 });

    const hr = L.radioHutRot;
    this.group.add(placeObject(M.concreteHut(4.4, 4), L.radioHut, hr));
    this.colliders.addHutWalls(L.radioHut.x, L.radioHut.z, hr, 4.4, 4, L.radioHut.y);
    const hl = (lx: number, lz: number, ly = 0) => this.local(L.radioHut, hr, lx, ly, lz);
    this.group.add(placeObject(M.radioDesk(), hl(0, -1.4), hr));
    this.special('radio', 'radio', 'Radio set', hl(0, -1.4), { reach: 1.0, focusY: 1.1 });
    this.special('operator_log', 'note', 'Operator logbook', hl(1.4, -1.4, 0.9), { object: placeObject(new M.ModelBuilder().add(new THREE.BoxGeometry(0.3, 0.05, 0.4), 0x6a3a2a).build(), hl(1.4, -1.4, 0.9)), reach: 0.4, focusY: 0, data: { note: 'operator' } });

    const gen = placeObject(M.generator(), L.generator, hr);
    this.group.add(gen);
    this.special('generator', 'generator', 'Generator', L.generator, { reach: 1.2, focusY: 0.8, radius: 1.0 });

    this.group.add(placeObject(M.helipad(), L.helipad.clone().setY(L.helipad.y - 0.1), 0));
    this.special('helipad', 'helipad', 'Helipad', L.helipad, { reach: 0, focusY: 0 });
    this.special('tower_trigger', 'trigger', '', L.peak, { reach: 0, data: { triggerR: 22, flag: 'atTower' } });
    void t;
  }
}

function facing2(a: THREE.Vector3, b: THREE.Vector3) {
  return Math.atan2(b.x - a.x, b.z - a.z);
}
