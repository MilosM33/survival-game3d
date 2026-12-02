import * as THREE from 'three';
import { LOWPOLY, mesh } from './models';

export type EntityKind = 'node' | 'pickup' | 'structure' | 'special' | 'animal';

export interface Entity {
  id: string;
  kind: EntityKind;
  type: string;
  pos: THREE.Vector3;
  rot: number;
  /** collision radius, 0 for walk-through */
  radius: number;
  /** extra distance the player can interact from */
  reach: number;
  /** label used in the interaction prompt */
  label: string;
  hp?: number;
  maxHp?: number;
  /** absolute game hour when it becomes available again */
  depletedUntil?: number;
  removed?: boolean;
  data: Record<string, any>;
  object?: THREE.Object3D;
  inst?: { pool: InstancePool; index: number; scale: number };
  /** height of the interaction focus point above pos */
  focusY: number;
}

/** Uniform grid for fast "what is near me" queries. */
export class SpatialHash {
  private cells = new Map<string, Set<Entity>>();
  constructor(private size = 10) {}
  private key(x: number, z: number) {
    return `${Math.floor(x / this.size)},${Math.floor(z / this.size)}`;
  }
  insert(e: Entity) {
    const k = this.key(e.pos.x, e.pos.z);
    let s = this.cells.get(k);
    if (!s) this.cells.set(k, (s = new Set()));
    s.add(e);
    e.data.__cell = k;
  }
  remove(e: Entity) {
    const k = e.data.__cell as string | undefined;
    if (k) this.cells.get(k)?.delete(e);
  }
  move(e: Entity) {
    const k = this.key(e.pos.x, e.pos.z);
    if (k !== e.data.__cell) { this.remove(e); this.insert(e); }
  }
  query(x: number, z: number, r: number, out: Entity[] = []): Entity[] {
    out.length = 0;
    const x0 = Math.floor((x - r) / this.size), x1 = Math.floor((x + r) / this.size);
    const z0 = Math.floor((z - r) / this.size), z1 = Math.floor((z + r) / this.size);
    for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) {
      const s = this.cells.get(`${i},${j}`);
      if (s) for (const e of s) out.push(e);
    }
    return out;
  }
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/** One InstancedMesh per model variant; hiding an instance scales it to zero. */
export class InstancePool {
  mesh: THREE.InstancedMesh;
  /** Light stand-in drawn instead of `mesh` when the camera is far away. Shares the instance transforms. */
  lod: THREE.InstancedMesh | null = null;
  count = 0;
  constructor(geo: THREE.BufferGeometry, capacity: number, castShadow = true, material: THREE.Material = LOWPOLY, lodGeo?: THREE.BufferGeometry) {
    this.mesh = new THREE.InstancedMesh(geo, material, capacity);
    this.mesh.castShadow = castShadow;
    this.mesh.receiveShadow = true;
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    if (lodGeo) {
      this.lod = new THREE.InstancedMesh(lodGeo, material, capacity);
      this.lod.instanceMatrix = this.mesh.instanceMatrix;
      this.lod.castShadow = castShadow;
      this.lod.receiveShadow = true;
      this.lod.count = 0;
      this.lod.frustumCulled = false;
      this.lod.visible = false;
    }
  }
  /** near: full detail. far: the stand-in, or nothing for small decoration. */
  setDetail(mode: 'near' | 'far' | 'hidden') {
    this.mesh.visible = mode === 'near' || (mode === 'far' && !this.lod);
    if (this.lod) this.lod.visible = mode === 'far';
  }
  add(pos: THREE.Vector3, rot: number, scale: number): number {
    const i = this.count++;
    this.mesh.count = this.count;
    if (this.lod) this.lod.count = this.count;
    this.set(i, pos, rot, scale);
    return i;
  }
  set(i: number, pos: THREE.Vector3, rot: number, scale: number) {
    _q.setFromAxisAngle(_up, rot);
    _s.setScalar(scale);
    _m.compose(pos, _q, _s);
    this.mesh.setMatrixAt(i, _m);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export interface CircleCollider { kind: 'circle'; x: number; z: number; r: number; top: number; owner?: Entity }
export interface BoxCollider { kind: 'box'; x: number; z: number; hw: number; hd: number; rot: number; top: number; bottom: number }
export type Collider = CircleCollider | BoxCollider;

export class Colliders {
  boxes: BoxCollider[] = [];
  addBox(x: number, z: number, w: number, d: number, rot: number, bottom: number, top: number) {
    this.boxes.push({ kind: 'box', x, z, hw: w / 2, hd: d / 2, rot, bottom, top });
  }
  /** Adds the four walls of a hut built with models.concreteHut (door on local +z). */
  addHutWalls(x: number, z: number, rot: number, w: number, d: number, y: number, doorW = 1.4) {
    const c = Math.cos(rot), s = Math.sin(rot);
    const local = (lx: number, lz: number) => [x + lx * c + lz * s, z - lx * s + lz * c];
    const t = 0.3;
    const add = (lx: number, lz: number, ww: number, dd: number) => {
      const [wx, wz] = local(lx, lz);
      this.addBox(wx, wz, ww, dd, rot, y - 1, y + 2.8);
    };
    add(0, -d / 2, w, t);
    add(-w / 2, 0, t, d);
    add(w / 2, 0, t, d);
    const side = (w - doorW) / 2;
    add(-(w / 2) + side / 2, d / 2, side, t);
    add(w / 2 - side / 2, d / 2, side, t);
  }
  /** Push a point (player feet at y) out of every box. */
  resolveBoxes(p: THREE.Vector3, radius: number) {
    for (const b of this.boxes) {
      if (p.y > b.top || p.y + 1.7 < b.bottom) continue;
      const dx = p.x - b.x, dz = p.z - b.z;
      if (Math.abs(dx) > b.hw + b.hd + radius + 1 && Math.abs(dz) > b.hw + b.hd + radius + 1) continue;
      const c = Math.cos(b.rot), s = Math.sin(b.rot);
      // to local
      const lx = dx * c - dz * s;
      const lz = dx * s + dz * c;
      const cx = Math.max(-b.hw, Math.min(b.hw, lx));
      const cz = Math.max(-b.hd, Math.min(b.hd, lz));
      let ox = lx - cx, oz = lz - cz;
      const d2 = ox * ox + oz * oz;
      if (d2 >= radius * radius) continue;
      let nx: number, nz: number;
      if (d2 > 1e-6) {
        const d = Math.sqrt(d2);
        nx = (ox / d) * (radius - d); nz = (oz / d) * (radius - d);
      } else {
        // inside the box: push out along the smallest axis
        const px = b.hw - Math.abs(lx), pz = b.hd - Math.abs(lz);
        if (px < pz) { nx = Math.sign(lx) * (px + radius); nz = 0; }
        else { nx = 0; nz = Math.sign(lz) * (pz + radius); }
      }
      // back to world
      p.x += nx * c + nz * s;
      p.z += -nx * s + nz * c;
    }
  }
}

export function placeObject(geo: THREE.BufferGeometry, pos: THREE.Vector3, rot = 0, scale = 1, mat: THREE.Material = LOWPOLY) {
  const m = mesh(geo, mat);
  m.position.copy(pos);
  m.rotation.y = rot;
  m.scale.setScalar(scale);
  return m;
}
