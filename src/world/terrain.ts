import * as THREE from 'three';
import { Simplex2, clamp, lerp, smoothstep } from '../core/noise';

// World axes: +x east, -z north, y up. Sea level is y = 0.
// Two hand-placed islands are described by analytic shape functions so the
// same height can be sampled for rendering, collision and object placement.

export interface IslandShape {
  id: 1 | 2;
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  baseHeight: number;
  hillAmp: number;
}

export interface Bump { x: number; z: number; r: number; h: number }
export interface Flat { x: number; z: number; r: number; target?: number; offset?: number }

export const ISLANDS: IslandShape[] = [
  { id: 1, cx: 0, cz: 0, rx: 310, rz: 230, baseHeight: 4, hillAmp: 14 },
  { id: 2, cx: 210, cz: -1120, rx: 360, rz: 300, baseHeight: 6, hillAmp: 16 },
];

const BUMPS: Bump[] = [
  { x: -50, z: -140, r: 75, h: 30 }, // Island 1: cliff lookout hill
  { x: 120, z: 40, r: 70, h: 8 },    // Island 1: forest rise
  { x: 250, z: -1190, r: 150, h: 52 }, // Island 2: tower peak
  { x: 90, z: -1060, r: 90, h: 14 },   // Island 2: jungle ridge
];

export const POND = { x: -70, z: -30, r: 24 };
const _c2 = new THREE.Color();
export const SEA_FLOOR = -26;

export class Terrain {
  private n = new Simplex2(1337);
  private n2 = new Simplex2(4242);
  private flats: Flat[] = [];
  readonly pondLevel: number;

  constructor() {
    this.pondLevel = this.rawHeight(POND.x, POND.z) - 1.2;
  }

  /** Register an area to be flattened (computed from the unflattened terrain). */
  addFlat(f: Flat) {
    const target = f.target ?? this.heightNoFlats(f.x, f.z) + (f.offset ?? 0);
    this.flats.push({ ...f, target });
  }

  islandMask(x: number, z: number): number {
    let best = 0;
    for (const isl of ISLANDS) {
      const dx = (x - isl.cx) / isl.rx;
      const dz = (z - isl.cz) / isl.rz;
      let d = Math.sqrt(dx * dx + dz * dz);
      d += 0.16 * this.n.fbm(x * 0.0045, z * 0.0045, 3);
      const m = smoothstep(1.05, 0.62, d);
      if (m > best) best = m;
    }
    return best;
  }

  rawHeight(x: number, z: number): number {
    let h = SEA_FLOOR;
    for (const isl of ISLANDS) {
      const dx = (x - isl.cx) / isl.rx;
      const dz = (z - isl.cz) / isl.rz;
      let d = Math.sqrt(dx * dx + dz * dz);
      d += 0.16 * this.n.fbm(x * 0.0045, z * 0.0045, 3);
      if (d > 1.5) continue;
      const m = smoothstep(1.08, 0.62, d);
      // shore profile: deep sea -> shallow shelf -> beach -> inland
      let ih = lerp(SEA_FLOOR, -3, smoothstep(1.5, 1.05, d));
      ih = lerp(ih, 1.2, smoothstep(1.02, 0.88, d));
      const inland = smoothstep(0.86, 0.55, d);
      const hills = (this.n2.fbm(x * 0.009, z * 0.009, 4) * 0.5 + 0.5) * isl.hillAmp;
      ih += inland * (isl.baseHeight + hills * inland);
      ih += m * 0.6 * this.n.noise(x * 0.06, z * 0.06);
      if (ih > h) h = ih;
    }
    for (const b of BUMPS) {
      const dx = x - b.x, dz = z - b.z;
      const g = Math.exp(-(dx * dx + dz * dz) / (b.r * b.r));
      h += g * b.h * clamp((h + 2) / 6, 0, 1);
    }
    return h;
  }

  private heightNoFlats(x: number, z: number): number {
    let h = this.rawHeight(x, z);
    // freshwater pond bowl on Island 1
    const pd = Math.hypot(x - POND.x, z - POND.z);
    if (pd < POND.r * 1.8) {
      const bowl = this.pondLevel - 2.4 + (pd / POND.r) * (pd / POND.r) * 2.4;
      const t = smoothstep(POND.r * 1.8, POND.r * 1.0, pd);
      h = lerp(h, Math.min(h, bowl), t);
    }
    return h;
  }

  height(x: number, z: number): number {
    let h = this.heightNoFlats(x, z);
    for (const f of this.flats) {
      const d = Math.hypot(x - f.x, z - f.z);
      if (d < f.r) h = lerp(h, f.target!, smoothstep(f.r, f.r * 0.55, d));
    }
    return h;
  }

  normal(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
    const e = 0.8;
    const hl = this.height(x - e, z), hr = this.height(x + e, z);
    const hd = this.height(x, z - e), hu = this.height(x, z + e);
    return out.set(hl - hr, 2 * e, hd - hu).normalize();
  }

  /** Which island (1 or 2) a point belongs to, or 0 for open sea. */
  islandAt(x: number, z: number): 0 | 1 | 2 {
    for (const isl of ISLANDS) {
      const dx = (x - isl.cx) / (isl.rx * 1.25);
      const dz = (z - isl.cz) / (isl.rz * 1.25);
      if (dx * dx + dz * dz < 1) return isl.id;
    }
    return 0;
  }

  /** Walk from an island's centre outwards along an angle and return the first point at the given height. */
  shorePoint(islandId: 1 | 2, angle: number, atHeight = 0.6): THREE.Vector3 {
    const isl = ISLANDS[islandId - 1];
    const dx = Math.cos(angle), dz = Math.sin(angle);
    let last = new THREE.Vector3(isl.cx, 0, isl.cz);
    for (let r = 0; r < 700; r += 1) {
      const x = isl.cx + dx * r, z = isl.cz + dz * r;
      const h = this.height(x, z);
      if (h < atHeight && r > 40) return new THREE.Vector3(x, h, z);
      last.set(x, h, z);
    }
    return last;
  }

  isInPond(x: number, z: number) {
    return Math.hypot(x - POND.x, z - POND.z) < POND.r * 1.05 && this.height(x, z) < this.pondLevel + 0.3;
  }

  colorAt(x: number, z: number, h: number, slope: number, out: THREE.Color) {
    const v = this.n2.noise(x * 0.05, z * 0.05) * 0.5 + 0.5;
    const patch = this.n2.noise(x * 0.013 + 40, z * 0.013 - 17) * 0.5 + 0.5;
    const isl2 = z < -600;
    if (h < -0.4) {
      // sea bed: pale sand in the shallows so the water reads turquoise, darker with depth
      out.setHex(0xe6dcae).lerp(_c2.setHex(0x5f8f86), smoothstep(-1.5, -14, h));
    } else if (h < 0.7) out.setHex(0xcbb685).lerp(_c2.setHex(0xe6d39c), smoothstep(0.1, 0.7, h));
    else if (h < 2.0) out.setHex(0xf2e0ae).lerp(_c2.setHex(0xe4cf98), v);
    else if (slope > 0.55 || h > 58) {
      out.setHex(0x8f887c).lerp(_c2.setHex(0x6a655e), v);
      if (slope > 0.9) out.lerp(_c2.setHex(0x57534e), 0.5);
    } else {
      // meadow / forest floor patches, drier towards the hilltops
      const light = isl2 ? 0x6fa548 : 0x8cc152, dark = isl2 ? 0x2f6b34 : 0x3f8438;
      out.setHex(light).lerp(_c2.setHex(dark), smoothstep(0.25, 0.75, patch * 0.75 + v * 0.25));
      out.lerp(_c2.setHex(0x9aa24e), smoothstep(26, 50, h) * 0.7);
      if (slope > 0.38) out.lerp(_c2.setHex(0x7d7a5c), smoothstep(0.38, 0.55, slope) * 0.7);
      // sandy scrub where the beach meets the grass
      if (h < 3.6) out.lerp(_c2.setHex(0xd9cc8c), 1 - smoothstep(2.0, 3.6, h + (v - 0.5) * 1.2));
    }
    // per-facet variation keeps large flat areas from looking like one sheet
    const j = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
    out.multiplyScalar(0.94 + (j - Math.floor(j)) * 0.12);
    return out;
  }

  /** Build flat-shaded low-poly meshes for every island. */
  buildMeshes(): THREE.Group {
    const group = new THREE.Group();
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    for (const isl of ISLANDS) {
      const step = 5;
      const hw = isl.rx * 1.55, hd = isl.rz * 1.55;
      const nx = Math.ceil((hw * 2) / step), nz = Math.ceil((hd * 2) / step);
      const x0 = isl.cx - hw, z0 = isl.cz - hd;
      const heights = new Float32Array((nx + 1) * (nz + 1));
      const jitter = new Simplex2(isl.id * 99);
      const px = new Float32Array((nx + 1) * (nz + 1));
      const pz = new Float32Array((nx + 1) * (nz + 1));
      for (let j = 0; j <= nz; j++) {
        for (let i = 0; i <= nx; i++) {
          const k = j * (nx + 1) + i;
          // small jitter makes the triangle grid read as hand-made low poly
          const edge = i === 0 || j === 0 || i === nx || j === nz;
          const jx = edge ? 0 : jitter.noise(i * 0.7, j * 0.7) * step * 0.3;
          const jz = edge ? 0 : jitter.noise(j * 0.7 + 50, i * 0.7) * step * 0.3;
          px[k] = x0 + i * step + jx;
          pz[k] = z0 + j * step + jz;
          heights[k] = this.height(px[k], pz[k]);
        }
      }
      const pos: number[] = [];
      const col: number[] = [];
      const c = new THREE.Color();
      const tri = (a: number, b: number, d: number) => {
        const ha = heights[a], hb = heights[b], hdd = heights[d];
        if (ha < SEA_FLOOR + 1 && hb < SEA_FLOOR + 1 && hdd < SEA_FLOOR + 1) return;
        pos.push(px[a], ha, pz[a], px[b], hb, pz[b], px[d], hdd, pz[d]);
        const cx = (px[a] + px[b] + px[d]) / 3, cz = (pz[a] + pz[b] + pz[d]) / 3;
        const ch = (ha + hb + hdd) / 3;
        const slope = (Math.max(ha, hb, hdd) - Math.min(ha, hb, hdd)) / step;
        this.colorAt(cx, cz, ch, slope, c);
        for (let q = 0; q < 3; q++) col.push(c.r, c.g, c.b);
      };
      for (let j = 0; j < nz; j++) {
        for (let i = 0; i < nx; i++) {
          const a = j * (nx + 1) + i, b = a + 1, cc = a + nx + 1, d = cc + 1;
          if ((i + j) % 2 === 0) { tri(a, cc, b); tri(b, cc, d); }
          else { tri(a, cc, d); tri(a, d, b); }
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      mesh.name = `island-${isl.id}`;
      group.add(mesh);
    }
    // Deep sea floor so the ocean never shows a void underneath.
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2),
      new THREE.MeshLambertMaterial({ color: 0x1a4f66 }),
    );
    floor.position.y = SEA_FLOOR - 0.5;
    group.add(floor);
    return group;
  }
}
