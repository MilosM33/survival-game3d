import * as THREE from 'three';
import * as M from '../world/models';
import { STRUCTURES } from './items';
import type { Entity } from '../world/entities';
import type { Game } from './game';
import { Inventory } from './inventory';

export interface StructureSave { id: string; type: string; x: number; y: number; z: number; rot: number; data: Record<string, any> }

const GEOS: Record<string, () => THREE.BufferGeometry> = {
  campfire: M.campfire,
  lean_to: M.leanTo,
  shelter: M.shelter,
  workbench: M.workbench,
  rain_collector: M.rainCollector,
  storage_box: M.storageBox,
  signal_fire: M.signalFire,
};
const geoCache = new Map<string, THREE.BufferGeometry>();
export function structureGeo(type: string) {
  let g = geoCache.get(type);
  if (!g) { g = GEOS[type](); geoCache.set(type, g); }
  return g;
}

const flameMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.92 });
flameMat.color.setScalar(2.4); // brighter than white so fires bloom
const flameGeo = M.flame();

/** Fire light pool: a fixed number of point lights reassigned to the nearest fires (avoids shader recompiles). */
export class FireLights {
  lights: THREE.PointLight[] = [];
  constructor(scene: THREE.Scene, n = 4) {
    for (let i = 0; i < n; i++) {
      const l = new THREE.PointLight(0xff9a3a, 0, 16, 1.6);
      scene.add(l);
      this.lights.push(l);
    }
  }
}

export class Structures {
  list: Entity[] = [];
  private counter = 0;
  fireLights: FireLights;

  constructor(private game: Game) {
    this.fireLights = new FireLights(game.scene, 4);
  }

  create(type: string, pos: THREE.Vector3, rot: number, data: Record<string, any> = {}, id?: string): Entity {
    const def = STRUCTURES.find((s) => s.id === type)!;
    const group = new THREE.Group();
    const body = M.mesh(structureGeo(type));
    group.add(body);
    group.position.copy(pos);
    group.rotation.y = rot;
    if (type === 'campfire' || type === 'signal_fire') {
      const f = new THREE.Mesh(flameGeo, flameMat);
      f.name = 'flame';
      f.scale.setScalar(type === 'signal_fire' ? 2.6 : 1);
      if (type === 'signal_fire') f.position.y = 0.4;
      f.visible = false;
      group.add(f);
    }
    if (type === 'campfire') { data.fuel ??= 0; data.lit ??= false; }
    if (type === 'signal_fire') { data.fuel ??= 0; data.lit ??= false; }
    if (type === 'rain_collector') data.water ??= 0;
    if (type === 'storage_box') data.items ??= new Array(15).fill(null);
    this.game.world.group.add(group);
    const sid = id ?? `s_${Date.now().toString(36)}_${this.counter++}`;
    const e = this.game.world.addEntity({
      id: sid, kind: 'structure', type, label: def.name, pos: pos.clone(), rot,
      radius: type === 'campfire' ? 0.6 : type === 'lean_to' || type === 'shelter' ? 0 : def.radius * 0.8,
      reach: def.radius, object: group, focusY: type === 'shelter' ? 1.2 : 0.6, data,
    });
    if (type === 'shelter') this.game.world.colliders.addHutWalls(pos.x, pos.z, rot, 3.6, 3.2, pos.y, 1.6);
    this.list.push(e);
    return e;
  }

  remove(e: Entity) {
    this.list = this.list.filter((s) => s !== e);
    this.game.world.removeEntity(e);
  }

  storageOf(e: Entity): Inventory {
    if (!e.data.__inv) {
      const inv = new Inventory(15);
      inv.load(e.data.items);
      e.data.__inv = inv;
    }
    return e.data.__inv as Inventory;
  }

  isFire(e: Entity) {
    return (e.type === 'campfire' || e.type === 'signal_fire') && e.data.lit && e.data.fuel > 0;
  }

  /** Is there a burning fire within r metres of p? */
  fireNear(p: THREE.Vector3, r: number) {
    return this.list.some((s) => this.isFire(s) && s.pos.distanceToSquared(p) < r * r);
  }

  shelterAt(p: THREE.Vector3): Entity | undefined {
    return this.list.find((s) => (s.type === 'lean_to' && s.pos.distanceTo(p) < 2.2) || (s.type === 'shelter' && s.pos.distanceTo(p) < 2.0));
  }

  /** Advance burning fuel and rain collection by h in-game hours. */
  tick(h: number, raining: number) {
    for (const s of this.list) {
      if (s.type === 'campfire' || s.type === 'signal_fire') {
        if (s.data.lit) {
          const rainMul = raining > 0.3 && !this.roofed(s) ? 3 : 1;
          s.data.fuel = Math.max(0, s.data.fuel - h * rainMul);
          if (s.data.fuel <= 0) s.data.lit = false;
        }
      } else if (s.type === 'rain_collector' && raining > 0.3) {
        s.data.water = Math.min(5, s.data.water + h);
      }
    }
  }

  private roofed(s: Entity) {
    return this.list.some((o) => o !== s && (o.type === 'shelter' || o.type === 'lean_to') && o.pos.distanceTo(s.pos) < 3);
  }

  /** Visual update: flames flicker, nearest fires get the light pool. */
  update(t: number, camPos: THREE.Vector3) {
    const burning: Entity[] = [];
    for (const s of this.list) {
      if (s.type !== 'campfire' && s.type !== 'signal_fire') continue;
      const f = s.object!.getObjectByName('flame')!;
      const on = this.isFire(s);
      f.visible = on;
      if (on) {
        const k = s.type === 'signal_fire' ? 2.6 : 1;
        f.scale.set(k * (1 + Math.sin(t * 13 + s.pos.x) * 0.08), k * (1 + Math.sin(t * 17) * 0.15), k);
        f.rotation.y = t * 0.8;
        burning.push(s);
      }
    }
    burning.sort((a, b) => a.pos.distanceToSquared(camPos) - b.pos.distanceToSquared(camPos));
    this.fireLights.lights.forEach((l, i) => {
      const s = burning[i];
      if (!s) { l.intensity = 0; return; }
      const big = s.type === 'signal_fire';
      l.position.copy(s.pos).add(new THREE.Vector3(0, big ? 2.5 : 1.0, 0));
      l.distance = big ? 30 : 14;
      l.intensity = (big ? 34 : 12) * (0.85 + Math.sin(t * 20 + i) * 0.08 + Math.sin(t * 7.3) * 0.07);
    });
  }

  toJSON(): StructureSave[] {
    return this.list.map((s) => {
      const data = { ...s.data };
      delete data.__cell;
      if (s.data.__inv) data.items = (s.data.__inv as Inventory).toJSON();
      delete data.__inv;
      return { id: s.id, type: s.type, x: s.pos.x, y: s.pos.y, z: s.pos.z, rot: s.rot, data };
    });
  }

  load(list: StructureSave[]) {
    for (const s of [...this.list]) this.remove(s);
    for (const s of list) this.create(s.type, new THREE.Vector3(s.x, s.y, s.z), s.rot, s.data, s.id);
  }
}
