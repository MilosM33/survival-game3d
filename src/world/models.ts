import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mulberry32 } from '../core/noise';

// Every model in the game is built here from parametric shapes, merged into one
// vertex-coloured geometry per model so it renders in a single draw call.
//
// Each generator can run at two detail levels. High detail is the default:
// rounded edges, dense round shapes, smooth shading. Low detail produces a
// light stand-in used for far-away islands (see lowDetail()).

type Part = THREE.BufferGeometry;

let HI = true;
/** Runs a generator at low detail, for distant level-of-detail meshes. */
export function lowDetail<T>(fn: () => T): T {
  const prev = HI;
  HI = false;
  try { return fn(); } finally { HI = prev; }
}

/** Smooth pseudo-noise in -1..1, a pure function of position so split vertices stay welded. */
function n3(x: number, y: number, z: number, seed = 0): number {
  return (
    Math.sin(x * 1.7 + seed) + Math.sin(y * 2.1 + seed * 1.3) + Math.sin(z * 1.9 + seed * 0.7) +
    (Math.sin((x + y) * 3.1 + seed * 2.1) + Math.sin((y + z) * 3.7 - seed) + Math.sin((z + x) * 2.9 + seed * 1.7)) * 0.5
  ) / 4.5;
}

/** Pushes vertices in and out along their direction from the origin: turns a sphere into a boulder or a leafy crown. */
function lump<T extends THREE.BufferGeometry>(g: T, seed: number, amp: number, freq: number, fine = 0.45): T {
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 1 + amp * (n3(x * freq, y * freq, z * freq, seed) + fine * n3(x * freq * 2.7, y * freq * 2.7, z * freq * 2.7, seed + 9));
    p.setXYZ(i, x * k, y * k, z * k);
  }
  return g;
}

const CREASE = THREE.MathUtils.degToRad(48);
/** For organic shapes: smooth nearly everything. */
const SOFT = THREE.MathUtils.degToRad(80);
const _col = new THREE.Color();

export class ModelBuilder {
  private parts: Part[] = [];
  /** Angle below which neighbouring faces are shaded as one smooth surface. */
  crease = CREASE;

  add(geo: THREE.BufferGeometry, color: number | THREE.Color, pos?: [number, number, number], rot?: [number, number, number], scale?: [number, number, number]) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(...(pos ?? [0, 0, 0])),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...(rot ?? [0, 0, 0]))),
      new THREE.Vector3(...(scale ?? [1, 1, 1])),
    );
    g.applyMatrix4(m);
    for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k);
    const c = color instanceof THREE.Color ? color : new THREE.Color(color);
    const n = g.attributes.position.count;
    const cols = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    this.parts.push(g);
    return this;
  }

  /** Varies the colour of the last part with smooth noise, so large surfaces are not one flat tone. */
  mottle(amp = 0.1, freq = 1.5, seed = 0) {
    const g = this.parts[this.parts.length - 1];
    const p = g.attributes.position, c = g.attributes.color;
    for (let i = 0; i < p.count; i++) {
      const k = 1 + amp * n3(p.getX(i) * freq, p.getY(i) * freq, p.getZ(i) * freq, seed);
      c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k);
    }
    return this;
  }

  /** Blends the last part towards another colour between two heights (moss on rocks, pale leaf tips). */
  tint(color: number, y0: number, y1: number, amount = 1) {
    const g = this.parts[this.parts.length - 1];
    const p = g.attributes.position, c = g.attributes.color;
    _col.set(color);
    for (let i = 0; i < p.count; i++) {
      let t = Math.min(1, Math.max(0, (p.getY(i) - y0) / (y1 - y0)));
      t = t * t * (3 - 2 * t) * amount;
      c.setXYZ(i, c.getX(i) + (_col.r - c.getX(i)) * t, c.getY(i) + (_col.g - c.getY(i)) * t, c.getZ(i) + (_col.b - c.getZ(i)) * t);
    }
    return this;
  }

  /**
   * Merges the parts. With a height range, vertex colours are darkened towards
   * y0 and brightened towards y1: a cheap baked ambient-occlusion gradient.
   */
  build(y0?: number, y1?: number, lo = 0.72, hi = 1.1): THREE.BufferGeometry {
    let g = mergeGeometries(this.parts, false)!;
    if (y0 !== undefined && y1 !== undefined) {
      const pos = g.attributes.position, col = g.attributes.color;
      for (let i = 0; i < pos.count; i++) {
        const t = Math.min(1, Math.max(0, (pos.getY(i) - y0) / (y1 - y0)));
        const k = lo + (hi - lo) * t * t * (3 - 2 * t);
        col.setXYZ(i, col.getX(i) * k, col.getY(i) * k, col.getZ(i) * k);
      }
    }
    // Smooth shading across gentle angles, hard edges kept where surfaces really turn.
    if (HI) g = toCreasedNormals(g, this.crease);
    else g.computeVertexNormals();
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

export const LOWPOLY = new THREE.MeshLambertMaterial({ vertexColors: true });
export const LOWPOLY_DS = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });

/** Shared wind uniforms for every swaying material. */
export const WIND = { uWindTime: { value: 0 }, uWindStr: { value: 1 } };

/**
 * Lambert material whose vertices sway in the wind. Sway grows with local
 * height between h0 and h1, so trunks stay planted and crowns move.
 */
export function foliageMaterial(amp: number, h0: number, h1: number, doubleSide = false): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: doubleSide ? THREE.DoubleSide : THREE.FrontSide });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = WIND.uWindTime;
    shader.uniforms.uWindStr = WIND.uWindStr;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWindTime;\nuniform float uWindStr;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          float ph = 0.0;
          #ifdef USE_INSTANCING
            ph = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.23;
          #endif
          float k = smoothstep(${h0.toFixed(2)}, ${h1.toFixed(2)}, transformed.y) * ${amp.toFixed(3)} * uWindStr;
          transformed.x += (sin(uWindTime * 1.3 + ph + transformed.y * 0.35) + sin(uWindTime * 2.9 + ph * 1.7 + transformed.z * 1.1) * 0.35) * k;
          transformed.z += (cos(uWindTime * 1.05 + ph * 1.3 + transformed.y * 0.3) + sin(uWindTime * 3.3 + ph + transformed.x * 1.3) * 0.35) * k * 0.8;
        }`);
  };
  m.customProgramCacheKey = () => `foliage-${amp}-${h0}-${h1}`;
  return m;
}
export const FOLIAGE_TREE = foliageMaterial(0.16, 1.2, 6.5);
export const FOLIAGE_TREE_DS = foliageMaterial(0.16, 1.2, 6.5, true);
export const FOLIAGE_PALM = foliageMaterial(0.28, 1.0, 7.5, true);
export const FOLIAGE_LOW = foliageMaterial(0.07, 0.05, 1.1, true);

export function mesh(geo: THREE.BufferGeometry, mat: THREE.Material = LOWPOLY, shadow = true) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = shadow;
  m.receiveShadow = true;
  return m;
}

// ---------- building blocks ----------
// The segment arguments are the low-detail counts; high detail scales them up.

/** Box with bevelled edges at high detail. */
const box = (w: number, h: number, d: number) => {
  const m = Math.min(w, h, d);
  if (!HI || m < 0.05) return new THREE.BoxGeometry(w, h, d);
  return new RoundedBoxGeometry(w, h, d, 2, Math.min(0.06, m * 0.22));
};
const radial = (s: number) => (HI ? (s <= 4 ? 10 : s <= 8 ? 18 : s <= 11 ? 28 : 44) : s);
const cyl = (rt: number, rb: number, h: number, s = 6, hs = 1) => new THREE.CylinderGeometry(rt, rb, h, radial(s), hs);
const cone = (r: number, h: number, s = 6) => new THREE.ConeGeometry(r, h, radial(s), HI ? 3 : 1);
const ico = (r: number, d = 0) => new THREE.IcosahedronGeometry(r, HI ? (r < 0.1 ? 1 : r < 0.45 ? 2 : r < 2 ? 3 : 4) : d);
/** Irregular stone. */
const dode = (r: number, seed = 1) => lump(new THREE.IcosahedronGeometry(r, HI ? (r < 0.25 ? 1 : r < 1.2 ? 2 : 4) : 0), seed, HI ? 0.16 : 0.1, 1.7 / r);
/** Ellipsoid: the basis for animal bodies and other soft shapes. */
const ell = (rx: number, ry: number, rz: number) => {
  const m = Math.max(rx, ry, rz);
  const g = new THREE.IcosahedronGeometry(1, HI ? (m < 0.06 ? 1 : m < 0.3 ? 2 : 3) : 0);
  g.scale(rx, ry, rz);
  return g;
};
/** Limb with rounded ends, along the y axis. */
const capsule = (r: number, len: number) => (HI ? new THREE.CapsuleGeometry(r, len, 4, 10) : new THREE.CylinderGeometry(r, r, len + r * 2, 4));
/** Shape of revolution around the y axis from a radius profile r(t), t = 0..1 along the length. */
const lathe = (len: number, profile: (t: number) => number, steps = 14) => {
  const n = HI ? steps : 4;
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= n; i++) { const t = i / n; pts.push(new THREE.Vector2(Math.max(0.0001, profile(t)), (t - 0.5) * len)); }
  return new THREE.LatheGeometry(pts, HI ? 20 : 6);
};

/**
 * A leaf: a strip that starts at the origin, heads along +z and arcs from the
 * angle `rise` down by `droop` (radians). `fold` drops the edges for a V
 * section; `serrate` notches the outline like palm or fern leaflets.
 */
function leaf(len: number, width: number, segs: number, rise: number, droop: number, fold = 0.4, serrate = 0): THREE.BufferGeometry {
  const n = HI ? segs : Math.max(2, Math.round(segs / 4));
  const v: number[] = [];
  const ring: [number, number, number][] = [];
  let y = 0, z = 0;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    if (i > 0) { const a = rise - droop * (t - 0.5 / n); y += (len / n) * Math.sin(a); z += (len / n) * Math.cos(a); }
    let w = width * Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.06)), 0.7);
    if (serrate && HI && i % 2) w *= 1 - serrate;
    if (i === n) w = 0.004;
    ring.push([w, y, z]);
  }
  const tri = (a: number[], b: number[], c: number[]) => v.push(...a, ...b, ...c);
  for (let i = 0; i < n; i++) {
    const [w0, y0, z0] = ring[i], [w1, y1, z1] = ring[i + 1];
    const l0 = [-w0, y0 - w0 * fold, z0], c0 = [0, y0, z0], r0 = [w0, y0 - w0 * fold, z0];
    const l1 = [-w1, y1 - w1 * fold, z1], c1 = [0, y1, z1], r1 = [w1, y1 - w1 * fold, z1];
    tri(l0, l1, c0); tri(c0, l1, c1); tri(c0, c1, r0); tri(r0, c1, r1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  return g;
}

/** Tree trunk standing on the origin: flared roots, bark ridges and a gentle lean. Returns the geometry and where its top ended up. */
function trunk(h: number, rBase: number, rTop: number, seed: number, bend: number): { geo: THREE.BufferGeometry; top: [number, number, number] } {
  const g = new THREE.CylinderGeometry(rTop, rBase, h, HI ? 14 : 6, HI ? 8 : 2);
  g.translate(0, h / 2, 0);
  const off = (t: number): [number, number] => [Math.sin(t * 2.2 + seed) * bend * t, Math.cos(t * 1.7 + seed * 2) * bend * t];
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), z = p.getZ(i);
    const y = p.getY(i), t = Math.min(1, Math.max(0, y / h));
    const rad = Math.hypot(x, z);
    if (rad > 1e-4) {
      const ang = Math.atan2(z, x);
      const k = (1 + 0.9 * Math.exp(-t * 9) * (0.6 + 0.4 * Math.sin(ang * 5 + seed))) * (1 + (HI ? 0.05 : 0) * Math.sin(ang * 9 + y * 3 + seed));
      x *= k; z *= k;
    }
    const [ox, oz] = off(t);
    p.setXYZ(i, x + ox, y, z + oz);
  }
  const [tx, tz] = off(1);
  return { geo: g, top: [tx, h, tz] };
}

// ---------- nature ----------

export function palmTree(seed: number): THREE.BufferGeometry {
  const r = mulberry32(seed);
  const b = new ModelBuilder();
  const H = 8.2 + r() * 1.8;
  const lean = 0.9 + r() * 1.3;
  const dir = r() * Math.PI * 2;
  const dx = Math.cos(dir), dz = Math.sin(dir);
  const g = new THREE.CylinderGeometry(0.13, 0.22, H, HI ? 12 : 5, HI ? 20 : 4);
  g.translate(0, H / 2, 0);
  const p = g.attributes.position as THREE.BufferAttribute;
  const curve = (t: number) => lean * Math.pow(t, 1.8);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), t = Math.min(1, Math.max(0, y / H));
    // ringed bark and a swollen base
    const k = (1 + 0.55 * Math.exp(-t * 14)) * (1 + (HI ? 0.07 : 0) * Math.sin(y * 7.5));
    p.setXYZ(i, p.getX(i) * k + dx * curve(t), y, p.getZ(i) * k + dz * curve(t));
  }
  b.add(g, 0x8a6a45).mottle(0.12, 2.4, seed).tint(0x6a4e32, H * 0.25, 0, 0.6);
  const x = dx * lean, y = H, z = dz * lean;
  b.add(ell(0.26, 0.3, 0.26), 0x6f5a36, [x, y - 0.1, z]);
  const fronds = 11;
  for (let i = 0; i < fronds; i++) {
    const a = (i / fronds) * Math.PI * 2 + r() * 0.5;
    const upper = i % 2 === 0;
    const len = 3.3 + r() * 0.9;
    b.add(leaf(len, 0.5, 14, upper ? 0.75 : 0.3, upper ? 1.75 : 1.5, 0.45, 0.3), i % 3 ? 0x3f8a3a : 0x4f9e42, [x, y, z], [0, a, 0])
      .tint(0x86b84e, y + 0.4, y - 1.6, 0.45);
  }
  for (let i = 0; i < 3; i++) {
    const a = r() * Math.PI * 2;
    b.add(ell(0.17, 0.2, 0.17), 0x5e4222, [x + Math.cos(a) * 0.24, y - 0.42, z + Math.sin(a) * 0.24]);
  }
  return b.build();
}

export function broadTree(seed: number, large = false): THREE.BufferGeometry {
  const r = mulberry32(seed);
  const b = new ModelBuilder();
  const s = large ? 1.8 : 1;
  const h = (3.2 + r() * 1.5) * s;
  b.crease = SOFT;
  const tk = trunk(h + 0.8 * s, 0.33 * s, 0.17 * s, seed, 0.3 * s);
  b.add(tk.geo, 0x6a4a30).mottle(0.14, 3.5 / s, seed);
  const [tx, , tz] = tk.top;
  // limbs reaching into the crown
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + r() * 1.2;
    const len = (1.5 + r() * 0.6) * s;
    const tilt = 0.75 + r() * 0.3;
    const hy = h * (0.62 + i * 0.09);
    const base = hy / (h + 0.8 * s);
    b.add(cyl(0.05 * s, 0.11 * s, len, 5), 0x64452c,
      [tx * base + Math.sin(a) * Math.sin(tilt) * len * 0.5, hy + Math.cos(tilt) * len * 0.5, tz * base + Math.cos(a) * Math.sin(tilt) * len * 0.5],
      [tilt * Math.cos(a), 0, -tilt * Math.sin(a)]);
  }
  const greens = [0x4f9a3e, 0x5fae48, 0x437f36, 0x72bd52];
  const blobs = large ? 8 : 6;
  for (let i = 0; i < blobs; i++) {
    const a = (i / blobs) * Math.PI * 2 + r() * 0.8;
    const d = (0.75 + r() * 0.85) * s;
    const rad = (1.15 + r() * 0.7) * s;
    const g = lump(ico(rad, 0), seed * 7 + i, 0.17, 2.1 / rad, 0.2);
    b.add(g, greens[Math.floor(r() * greens.length)], [tx + Math.cos(a) * d, h + (r() * 1.5 - 0.3) * s, tz + Math.sin(a) * d], [0, r() * 6, 0], [1, 0.82, 1])
      .mottle(0.12, 1.6 / s, seed + i);
  }
  b.add(lump(ico(1.55 * s, 0), seed * 3, 0.17, 1.5 / s, 0.2), greens[1], [tx, h + 1.35 * s, tz], undefined, [1, 0.85, 1]).mottle(0.12, 1.6 / s, seed);
  return b.build(h - 1.2 * s, h + 2.6 * s, 0.7, 1.16);
}

export function stump(): THREE.BufferGeometry {
  const tk = trunk(0.5, 0.36, 0.3, 3, 0);
  return new ModelBuilder().add(tk.geo, 0x7a5a3a).add(cyl(0.3, 0.3, 0.02, 6), 0xc9a978, [0, 0.5, 0]).add(cyl(0.16, 0.16, 0.022, 6), 0xb89868, [0.02, 0.501, 0.01]).build();
}

export function rock(seed: number, size = 1, color = 0x8a8680): THREE.BufferGeometry {
  const r = mulberry32(seed);
  const detail = HI ? (size < 0.4 ? 2 : size < 1 ? 3 : 4) : 1;
  const g = lump(new THREE.IcosahedronGeometry(size, detail), seed * 3.1, 0.2, 1.5 / size);
  g.scale(0.85 + r() * 0.35, 0.58 + r() * 0.28, 0.85 + r() * 0.35);
  const rb = new ModelBuilder();
  rb.crease = SOFT;
  return rb.add(g, color, [0, size * 0.25, 0]).mottle(0.14, 3 / size, seed)
    .tint(0x76805a, size * 0.3, size * 0.85, size > 0.5 ? 0.35 : 0)
    .build(-size * 0.2, size * 0.8, 0.68, 1.1);
}

export function bush(seed: number, berries?: number): THREE.BufferGeometry {
  const r = mulberry32(seed);
  const b = new ModelBuilder();
  b.crease = SOFT;
  for (let i = 0; i < 5; i++) {
    const rad = 0.42 + r() * 0.24;
    b.add(lump(ico(rad, 0), seed + i * 5, 0.16, 2.4 / rad, 0.2), i % 2 ? 0x5aa046 : 0x4a8c3a, [(r() - 0.5) * 0.95, 0.38 + r() * 0.3, (r() - 0.5) * 0.95], [0, r() * 6, 0], [1, 0.85, 1])
      .mottle(0.14, 4, seed + i);
  }
  if (berries !== undefined) {
    for (let i = 0; i < 12; i++) {
      const a = r() * Math.PI * 2;
      b.add(ico(0.065, 0), berries, [Math.cos(a) * (0.55 + r() * 0.2), 0.35 + r() * 0.55, Math.sin(a) * (0.55 + r() * 0.2)]);
    }
  }
  return b.build(0, 1.1, 0.72, 1.12);
}

export function grassTuft(seed: number): THREE.BufferGeometry {
  const r = mulberry32(seed);
  const b = new ModelBuilder();
  for (let i = 0; i < 11; i++) {
    const a = r() * Math.PI * 2;
    const d = r() * 0.22;
    b.add(leaf(0.75 + r() * 0.6, 0.035 + r() * 0.02, 5, 1.35 - r() * 0.25, 0.5 + r() * 0.9, 0.25), i % 2 ? 0x9ab64e : 0x7ea43e, [Math.cos(a) * d, 0, Math.sin(a) * d], [0, a + (r() - 0.5), 0]);
  }
  return b.build(0, 1.0, 0.6, 1.15);
}

/** Small decorative flower clump. */
export function flowerClump(seed: number, petal: number): THREE.BufferGeometry {
  const r = mulberry32(seed);
  const b = new ModelBuilder();
  for (let i = 0; i < 5; i++) {
    const a = r() * Math.PI * 2, d = 0.1 + r() * 0.35, h = 0.25 + r() * 0.25;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    b.add(new THREE.CylinderGeometry(0.01, 0.014, h, HI ? 5 : 3, 1, true), 0x5f9a3c, [x, h / 2, z]);
    const tilt: [number, number, number] = [-Math.PI / 2 + (r() - 0.5) * 0.7, 0, (r() - 0.5) * 0.7];
    const pr = 0.055 + r() * 0.03;
    // five petals around a yellow centre
    for (let k = 0; k < (HI ? 5 : 0); k++) {
      const pa = (k / 5) * Math.PI * 2;
      b.add(new THREE.CircleGeometry(pr * 0.62, 6), petal, [x + Math.cos(pa) * pr * 0.6, h + 0.01, z + Math.sin(pa) * pr * 0.6], tilt);
    }
    if (!HI) b.add(new THREE.CircleGeometry(pr, 5), petal, [x, h + 0.01, z], tilt);
    b.add(new THREE.SphereGeometry(pr * 0.38, HI ? 6 : 4, HI ? 4 : 2), 0xf7d046, [x, h + 0.02, z]);
    b.add(leaf(0.16, 0.03, 3, 0.9, 0.8, 0.2), 0x5f9a3c, [x, h * 0.25, z], [0, r() * 6, 0]);
  }
  return b.build();
}

/** A few pebbles for the beach and rocky ground. */
export function pebbles(seed: number): THREE.BufferGeometry {
  const r = mulberry32(seed);
  const b = new ModelBuilder();
  const cols = [0x9a958b, 0x7f7a72, 0xb5afa3, 0x6e6a64];
  for (let i = 0; i < 5; i++) {
    const s = 0.06 + r() * 0.12;
    b.add(lump(new THREE.IcosahedronGeometry(s, HI ? 1 : 0), i * 3 + seed, 0.14, 2 / s), cols[Math.floor(r() * 4)], [(r() - 0.5) * 0.9, s * 0.35, (r() - 0.5) * 0.9], [r() * 3, r() * 3, r() * 3], [1.2, 0.6, 1]);
  }
  return b.build();
}

/** Low fern for the forest floor. */
export function fern(seed: number): THREE.BufferGeometry {
  const r = mulberry32(seed);
  const b = new ModelBuilder();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + r() * 0.4;
    b.add(leaf(0.6 + r() * 0.35, 0.13, 8, 0.95 - r() * 0.3, 1.5, 0.3, 0.35), i % 2 ? 0x3f8a3a : 0x4f9e44, [0, 0.02, 0], [0, a, 0]);
  }
  return b.build(0, 0.5, 0.65, 1.12);
}

export function bambooCluster(seed: number): THREE.BufferGeometry {
  const r = mulberry32(seed);
  const b = new ModelBuilder();
  for (let i = 0; i < 7; i++) {
    const h = 4 + r() * 3;
    const x = (r() - 0.5) * 1.4, z = (r() - 0.5) * 1.4;
    const col = i % 2 ? 0x9fb94a : 0x86a83c;
    const stalk = new THREE.CylinderGeometry(0.055, 0.085, h, HI ? 10 : 5, HI ? Math.round(h / 0.55) * 2 : 1);
    if (HI) {
      // raised node every half metre or so
      const p = stalk.attributes.position as THREE.BufferAttribute;
      for (let k = 0; k < p.count; k++) {
        const ring = Math.abs(((p.getY(k) + h / 2) / 0.55) % 1 - 0.5) > 0.42 ? 1.22 : 1;
        p.setXYZ(k, p.getX(k) * ring, p.getY(k), p.getZ(k) * ring);
      }
    }
    b.add(stalk, col, [x, h / 2, z], [(r() - 0.5) * 0.12, 0, (r() - 0.5) * 0.12]).mottle(0.1, 2.5, i);
    for (let k = 0; k < 6; k++) {
      b.add(leaf(0.7 + r() * 0.4, 0.06, 5, 0.5 - r() * 0.5, 1.2, 0.2), 0x5e8f35, [x, h * (0.72 + r() * 0.28), z], [0, r() * 6.28, 0]);
    }
  }
  return b.build();
}

export function aloePlant(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2 * 1.9;
    const inner = i > 6;
    b.add(leaf(inner ? 0.42 : 0.62, 0.075, 7, inner ? 1.25 : 0.75, inner ? 0.3 : 0.75, 0.55), i % 2 ? 0x6fa27a : 0x5f9670, [0, 0.02, 0], [0, a, 0]).tint(0xa8c49a, 0.2, 0.6, 0.4);
  }
  return b.build(0, 0.5, 0.75, 1.08);
}

export function stickPickup(): THREE.BufferGeometry {
  return new ModelBuilder()
    .add(cyl(0.03, 0.045, 1.0, 5, HI ? 4 : 1), 0x7a5634, [0, 0.05, 0], [0, 0, Math.PI / 2]).mottle(0.18, 9, 2)
    .add(cyl(0.016, 0.028, 0.3, 4), 0x6f4e30, [0.15, 0.08, 0.08], [0.6, 0, Math.PI / 2])
    .add(cyl(0.012, 0.022, 0.22, 4), 0x6f4e30, [-0.2, 0.07, -0.07], [-0.7, 0, Math.PI / 2])
    .build();
}

export function stonePickup(): THREE.BufferGeometry {
  return rock(7, 0.18, 0x9a958c);
}

export function coconutGround(): THREE.BufferGeometry {
  return new ModelBuilder().add(ell(0.15, 0.17, 0.15), 0x6b4a25, [0, 0.14, 0]).mottle(0.2, 14, 1).build();
}

// ---------- wreck and debris ----------

export function crate(): THREE.BufferGeometry {
  return new ModelBuilder()
    .add(box(0.9, 0.7, 0.7), 0xa77d4a, [0, 0.35, 0])
    .add(box(0.95, 0.08, 0.75), 0x7a5634, [0, 0.62, 0])
    .add(box(0.95, 0.08, 0.75), 0x7a5634, [0, 0.08, 0])
    .build();
}

export function suitcase(color = 0x2d5d8a): THREE.BufferGeometry {
  return new ModelBuilder().add(box(0.75, 0.25, 0.5), color, [0, 0.13, 0]).add(box(0.25, 0.05, 0.05), 0x222222, [0, 0.27, 0]).build();
}

export function metalDebris(seed: number): THREE.BufferGeometry {
  const r = mulberry32(seed);
  const b = new ModelBuilder();
  for (let i = 0; i < 3; i++) {
    b.add(box(1.2 + r(), 0.08, 0.7 + r() * 0.6), i === 0 ? 0xc8ccd0 : 0xa9adb2, [(r() - 0.5), 0.15 + i * 0.12, (r() - 0.5)], [(r() - 0.5) * 0.8, r() * 3, (r() - 0.5) * 0.8]);
  }
  b.add(box(0.15, 0.5, 0.15), 0x5a5e63, [0.3, 0.25, 0.1], [0.4, 0, 0.3]);
  return b.build();
}

/** Broken plane fuselage, open at the front so the player can walk in. Origin at the floor. */
export function fuselage(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  const len = 12;
  const hull = new THREE.CylinderGeometry(1.8, 1.8, len, HI ? 40 : 10, 1, true, Math.PI * 0.08, Math.PI * 1.84);
  b.add(hull, 0xe6e8ea, [0, 1.6, 0], [Math.PI / 2, 0, Math.PI / 2]);
  b.add(box(len, 0.1, 2.8), 0x55585c, [0, 0.1, 0]);
  // blue cheat line
  b.add(box(len, 0.25, 0.05), 0x2a5fa0, [0, 1.75, 1.8]);
  // window row and inner ribs
  for (let i = 0; i < 9; i++) {
    for (const side of [-1, 1]) b.add(box(0.42, 0.5, 0.06), 0x1c2733, [-4.8 + i * 1.2, 2.45, side * 1.6], [side * -0.42, 0, 0]);
    if (HI && i % 2 === 0) b.add(new THREE.TorusGeometry(1.74, 0.05, 6, 40, Math.PI * 1.8), 0xb8bcc0, [-5 + i * 1.2, 1.6, 0], [0, Math.PI / 2, 0]);
  }
  // seats
  for (let i = 0; i < 4; i++) {
    for (const side of [-0.85, 0.85]) {
      b.add(box(0.6, 0.5, 0.55), 0x34507a, [-4 + i * 1.6, 0.4, side]);
      b.add(box(0.12, 0.8, 0.55), 0x34507a, [-4.3 + i * 1.6, 0.85, side]);
    }
  }
  // rear bulkhead
  b.add(new THREE.CircleGeometry(1.8, HI ? 40 : 10), 0xcfd2d6, [-len / 2, 1.6, 0], [0, Math.PI / 2, 0]);
  // torn front edge
  for (let i = 0; i < 6; i++) b.add(box(0.1, 0.6, 0.4), 0xb0b4b8, [len / 2, 0.6 + i * 0.45, (i % 2 ? 1 : -1) * 1.5], [0, 0, (i - 3) * 0.3]);
  return b.build();
}

export function cockpit(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  b.add(lathe(3.4, (t) => 1.7 * Math.pow(1 - t * t, 0.6), 16), 0xe6e8ea, [0, 1.6, 0], [0, 0, -Math.PI / 2]);
  b.add(ell(0.5, 0.45, 0.5), 0x3a3f46, [1.5, 1.6, 0]); // radome
  b.add(box(1.0, 0.5, 1.4), 0x2a2f36, [-0.4, 2.0, 0], [0, 0, 0.5]);
  return b.build();
}

export function wing(): THREE.BufferGeometry {
  return new ModelBuilder()
    .add(box(9, 0.25, 2.4), 0xdfe2e5, [0, 0.15, 0], [0, 0, 0.05])
    .add(cyl(0.55, 0.55, 2.2, 8), 0x8d9196, [2.5, -0.1, 0.4], [0, 0, Math.PI / 2])
    .add(box(0.3, 0.05, 2.6), 0xc44b3c, [-4.4, 0.3, 0])
    .build();
}

export function tailSection(): THREE.BufferGeometry {
  return new ModelBuilder()
    .add(cyl(0.5, 1.6, 5, 10), 0xe6e8ea, [0, 1.3, 0], [0, 0, Math.PI / 2 + 0.15])
    .add(box(2.2, 2.6, 0.15), 0xe6e8ea, [-2, 3.0, 0], [0, 0, -0.35])
    .add(box(1.2, 0.8, 0.17), 0x2a5fa0, [-2.2, 3.6, 0], [0, 0, -0.35])
    .add(box(2.4, 0.12, 3.2), 0xdfe2e5, [-2, 1.4, 0])
    .build();
}

// ---------- structures ----------

export function campfire(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    b.add(dode(0.18), 0x7d7a74, [Math.cos(a) * 0.6, 0.1, Math.sin(a) * 0.6]);
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    b.add(cyl(0.05, 0.06, 0.9, 5), 0x5a3d25, [Math.cos(a) * 0.2, 0.25, Math.sin(a) * 0.2], [Math.sin(a) * 0.9, 0, -Math.cos(a) * 0.9]);
  }
  return b.build();
}

export function flame(): THREE.BufferGeometry {
  return new ModelBuilder()
    .add(cone(0.35, 0.9, 5), 0xff7a1a, [0, 0.5, 0])
    .add(cone(0.2, 0.7, 5), 0xffd04a, [0.05, 0.45, 0.03])
    .build();
}

export function leanTo(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  b.add(cyl(0.08, 0.08, 3.2, 5), 0x6a4a30, [0, 1.6, -1.1], [0, 0, Math.PI / 2]);
  for (const x of [-1.4, 1.4]) {
    b.add(cyl(0.07, 0.07, 1.8, 5), 0x6a4a30, [x, 0.85, -1.1]);
  }
  for (let i = 0; i < 6; i++) {
    b.add(box(0.55, 0.05, 2.3), i % 2 ? 0x5f9a3e : 0x4e8a35, [-1.35 + i * 0.54, 0.85, -0.25], [-0.75, 0, 0]);
  }
  b.add(box(1.6, 0.08, 1.1), 0x6f9a48, [0, 0.04, -0.3]);
  return b.build();
}

export function shelter(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  const w = 3.6, d = 3.2, h = 1.6;
  // log walls (back and sides), door at front (+z)
  for (let i = 0; i < 5; i++) {
    const y = 0.17 + i * 0.32;
    b.add(cyl(0.16, 0.16, w, 6), i % 2 ? 0x7a5634 : 0x6a4a30, [0, y, -d / 2], [0, 0, Math.PI / 2]);
    b.add(cyl(0.16, 0.16, d, 6), i % 2 ? 0x6a4a30 : 0x7a5634, [-w / 2, y, 0], [Math.PI / 2, 0, 0]);
    b.add(cyl(0.16, 0.16, d, 6), i % 2 ? 0x6a4a30 : 0x7a5634, [w / 2, y, 0], [Math.PI / 2, 0, 0]);
    b.add(cyl(0.16, 0.16, 1.0, 6), 0x6a4a30, [-w / 2 + 0.5, y, d / 2], [0, 0, Math.PI / 2]);
    b.add(cyl(0.16, 0.16, 1.0, 6), 0x6a4a30, [w / 2 - 0.5, y, d / 2], [0, 0, Math.PI / 2]);
  }
  // thatched roof
  b.add(box(w + 0.8, 0.12, d * 0.68), 0xb59a5a, [0, h + 0.55, -d * 0.27], [0.55, 0, 0]);
  b.add(box(w + 0.8, 0.12, d * 0.68), 0xa68a4c, [0, h + 0.55, d * 0.27], [-0.55, 0, 0]);
  b.add(box(1.6, 0.1, 2.0), 0x6f9a48, [-0.6, 0.06, -0.4]);
  return b.build();
}

export function workbench(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  b.add(box(2.0, 0.12, 0.9), 0x9a7448, [0, 0.9, 0]);
  for (const [x, z] of [[-0.85, -0.35], [0.85, -0.35], [-0.85, 0.35], [0.85, 0.35]]) b.add(cyl(0.07, 0.08, 0.9, 5), 0x6a4a30, [x, 0.45, z]);
  b.add(dode(0.2), 0x7d7a74, [0.6, 1.05, 0.1]);
  b.add(box(0.5, 0.05, 0.3), 0xb0b4b8, [-0.4, 0.98, 0]);
  return b.build();
}

export function rainCollector(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  for (const [x, z] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) b.add(cyl(0.04, 0.05, 1.2, 4), 0x6a4a30, [x, 0.6, z]);
  b.add(cone(0.8, 0.5, 4), 0xd8d0c0, [0, 1.15, 0], [Math.PI, Math.PI / 4, 0]);
  b.add(cyl(0.35, 0.3, 0.4, 8), 0x8a6a45, [0, 0.2, 0]);
  return b.build();
}

export function storageBox(): THREE.BufferGeometry {
  return new ModelBuilder()
    .add(box(1.2, 0.7, 0.8), 0x8a6238, [0, 0.35, 0])
    .add(box(1.25, 0.1, 0.85), 0x6a4a30, [0, 0.72, 0])
    .add(box(0.15, 0.15, 0.05), 0xb0b4b8, [0, 0.55, 0.42])
    .build();
}

export function signalFire(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    b.add(cyl(0.12, 0.14, 2.6, 5), i % 2 ? 0x6a4a30 : 0x7a5634, [Math.cos(a) * 0.55, 1.1, Math.sin(a) * 0.55], [Math.sin(a) * 0.4, 0, -Math.cos(a) * 0.4]);
  }
  b.add(cone(0.9, 1.2, 6), 0x5f9a3e, [0, 0.6, 0]);
  return b.build();
}

// ---------- raft ----------

export function raftStage(stage: number): THREE.BufferGeometry {
  const b = new ModelBuilder();
  // slipway rails
  if (stage >= 1) {
    for (const x of [-1.2, 1.2]) b.add(cyl(0.15, 0.15, 7, 6), 0x6a4a30, [x, 0.12, 0], [Math.PI / 2, 0, 0]);
    for (const z of [-2.5, 0, 2.5]) b.add(box(3.2, 0.12, 0.3), 0x7d7a74, [0, 0.05, z]);
  }
  if (stage >= 2) {
    for (let i = 0; i < 8; i++) b.add(cyl(0.22, 0.22, 5, 7), i % 2 ? 0x7a5634 : 0x8a6238, [-1.6 + i * 0.46, 0.5, 0], [Math.PI / 2, 0, 0]);
    for (const z of [-1.8, 0, 1.8]) b.add(box(3.8, 0.08, 0.12), 0xc2a46a, [0, 0.74, z]);
  }
  if (stage >= 3) {
    for (let i = 0; i < 9; i++) b.add(box(3.7, 0.08, 0.5), i % 2 ? 0xc08a52 : 0xb07a45, [0, 0.82, -2.1 + i * 0.52]);
    b.add(box(0.9, 0.5, 0.6), 0x8a6238, [1.2, 1.1, 2.0]);
  }
  if (stage >= 4) {
    b.add(cyl(0.1, 0.12, 5.4, 6), 0x8a6238, [0, 3.5, 1.3]);
    b.add(cyl(0.06, 0.06, 2.6, 5), 0x7a5634, [0, 5.7, 1.35], [0, 0, Math.PI / 2]);
  }
  return b.build();
}

export function sailMesh(): THREE.BufferGeometry {
  const n = HI ? 16 : 3;
  const g = new THREE.PlaneGeometry(2.5, 3.2, n, n);
  // belly the cloth out as if it holds wind
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setZ(i, Math.cos((p.getX(i) / 2.5) * Math.PI) * Math.cos((p.getY(i) / 3.2) * Math.PI) * 0.32);
  return new ModelBuilder().add(g, 0xece2c8, [0, 4.05, 1.38]).build();
}

// ---------- island 2 ----------

export function radioTower(height = 25): THREE.BufferGeometry {
  const b = new ModelBuilder();
  const segs = 8;
  const segH = height / segs;
  for (let i = 0; i < segs; i++) {
    const w0 = 2.4 - (i / segs) * 1.8;
    const w1 = 2.4 - ((i + 1) / segs) * 1.8;
    const y = i * segH;
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      b.add(cyl(0.06, 0.06, segH + 0.05, 4), 0xb5452f, [(sx * (w0 + w1)) / 4, y + segH / 2, (sz * (w0 + w1)) / 4], [sz * (w0 - w1) / (2 * segH), 0, -sx * (w0 - w1) / (2 * segH)]);
    }
    b.add(box(w1 * 1.0, 0.06, 0.06), i % 2 ? 0xe8e8e8 : 0xb5452f, [0, y + segH, (w1 / 2)]);
    b.add(box(w1 * 1.0, 0.06, 0.06), i % 2 ? 0xe8e8e8 : 0xb5452f, [0, y + segH, -(w1 / 2)]);
    b.add(box(0.06, 0.06, w1), i % 2 ? 0xe8e8e8 : 0xb5452f, [w1 / 2, y + segH, 0]);
    b.add(box(0.06, 0.06, w1), i % 2 ? 0xe8e8e8 : 0xb5452f, [-w1 / 2, y + segH, 0]);
  }
  // ladder on the +z face
  for (let i = 0; i < height * 3; i++) b.add(box(0.5, 0.04, 0.04), 0x777777, [0, i / 3 + 0.3, 1.25 - (i / (height * 3)) * 0.9 + 0.05]);
  // rest ledges
  for (const y of [8, 16]) b.add(box(1.8, 0.08, 1.8), 0x777777, [0, y, 0]);
  b.add(box(1.0, 0.08, 1.0), 0x777777, [0, height, 0]);
  b.add(cyl(0.05, 0.05, 4, 4), 0xd0d0d0, [0, height + 2, 0]);
  b.add(box(1.2, 0.4, 0.1), 0xd0d0d0, [0, height + 1, 0.2]);
  return b.build();
}

export function towerLamp(): THREE.BufferGeometry {
  return new ModelBuilder().add(ico(0.25, 1), 0xff3322).build();
}

/** Small concrete hut with a doorway on +z. */
export function concreteHut(w = 5, d = 4, color = 0xb9b4a8, roof = 0x6f6a60): THREE.BufferGeometry {
  const b = new ModelBuilder();
  const h = 2.8, t = 0.25;
  b.add(box(w, h, t), color, [0, h / 2, -d / 2]);
  b.add(box(t, h, d), color, [-w / 2, h / 2, 0]);
  b.add(box(t, h, d), color, [w / 2, h / 2, 0]);
  const side = (w - 1.4) / 2;
  b.add(box(side, h, t), color, [-(w / 2) + side / 2, h / 2, d / 2]);
  b.add(box(side, h, t), color, [(w / 2) - side / 2, h / 2, d / 2]);
  b.add(box(1.4, 0.6, t), color, [0, h - 0.3, d / 2]);
  b.add(box(w + 0.4, 0.2, d + 0.4), roof, [0, h + 0.1, 0]);
  b.add(box(w - 0.2, 0.05, d - 0.2), 0x8a857a, [0, 0.03, 0]);
  return b.build();
}

export function radioDesk(): THREE.BufferGeometry {
  return new ModelBuilder()
    .add(box(1.6, 0.08, 0.7), 0x6a5a48, [0, 0.85, 0])
    .add(box(0.08, 0.85, 0.7), 0x6a5a48, [-0.75, 0.42, 0])
    .add(box(0.08, 0.85, 0.7), 0x6a5a48, [0.75, 0.42, 0])
    .add(box(0.9, 0.45, 0.45), 0x3a4a3a, [0, 1.12, -0.05])
    .add(box(0.6, 0.15, 0.02), 0x1a1a1a, [0, 1.2, 0.18])
    .add(cyl(0.06, 0.06, 0.05, 8), 0xcccccc, [0.3, 1.0, 0.2], [Math.PI / 2, 0, 0])
    .build();
}

export function generator(): THREE.BufferGeometry {
  return new ModelBuilder()
    .add(box(1.6, 1.0, 0.9), 0x3c6e3c, [0, 0.6, 0])
    .add(box(1.7, 0.1, 1.0), 0x2a2a2a, [0, 0.05, 0])
    .add(cyl(0.25, 0.25, 0.9, 8), 0x555555, [-0.4, 1.2, 0], [Math.PI / 2, 0, 0])
    .add(cyl(0.05, 0.05, 0.8, 5), 0x333333, [0.6, 1.5, 0])
    .build();
}

export function jerrycan(): THREE.BufferGeometry {
  return new ModelBuilder().add(box(0.35, 0.45, 0.18), 0xb3261e, [0, 0.23, 0]).add(box(0.12, 0.06, 0.06), 0x222222, [0.1, 0.5, 0]).build();
}

export function fuseBox(): THREE.BufferGeometry {
  return new ModelBuilder().add(box(0.5, 0.6, 0.2), 0x5a6068, [0, 0, 0]).add(box(0.08, 0.08, 0.05), 0xd8b840, [0.15, 0, 0.12]).build();
}

export function skeleton(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  b.add(ico(0.15, 1), 0xe8e2d0, [0, 0.15, -0.8]);
  for (let i = 0; i < 5; i++) b.add(box(0.35, 0.03, 0.03), 0xe8e2d0, [0, 0.1, -0.5 + i * 0.08]);
  b.add(box(0.04, 0.04, 0.8), 0xe8e2d0, [0.12, 0.05, 0.2]);
  b.add(box(0.04, 0.04, 0.8), 0xe8e2d0, [-0.12, 0.05, 0.25], [0, 0.2, 0]);
  b.add(box(0.5, 0.05, 0.6), 0x5a5a3a, [0, 0.03, -0.3]);
  return b.build();
}

export function keyMesh(): THREE.BufferGeometry {
  return new ModelBuilder().add(new THREE.TorusGeometry(0.05, 0.015, 4, 8), 0xc8a040, [0, 0.05, 0], [Math.PI / 2, 0, 0]).add(box(0.15, 0.02, 0.02), 0xc8a040, [0.12, 0.05, 0]).build();
}

export function helipad(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  b.add(cyl(7, 7, 0.3, 16), 0x9a968c, [0, 0.15, 0]);
  b.add(box(0.6, 0.05, 4), 0xf2f2f2, [-1.2, 0.32, 0]);
  b.add(box(0.6, 0.05, 4), 0xf2f2f2, [1.2, 0.32, 0]);
  b.add(box(2.4, 0.05, 0.6), 0xf2f2f2, [0, 0.32, 0]);
  return b.build();
}

export function dock(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  for (let i = 0; i < 10; i++) b.add(box(2.4, 0.1, 0.45), i % 2 ? 0x8a6a45 : 0x7a5c3a, [0, 0, -i * 0.5]);
  for (const z of [0, -2.4, -4.6]) for (const x of [-1.1, 1.1]) b.add(cyl(0.1, 0.1, 3, 5), 0x5a4030, [x, -1.3, z]);
  return b.build();
}

export function woodenShed(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  const w = 3.4, d = 3, h = 2.4, t = 0.15;
  b.add(box(w, h, t), 0x7a5c3a, [0, h / 2, -d / 2]);
  b.add(box(t, h, d), 0x6a4a30, [-w / 2, h / 2, 0]);
  b.add(box(t, h, d), 0x6a4a30, [w / 2, h / 2, 0]);
  b.add(box(1.0, h, t), 0x7a5c3a, [-w / 2 + 0.5, h / 2, d / 2]);
  b.add(box(1.0, h, t), 0x7a5c3a, [w / 2 - 0.5, h / 2, d / 2]);
  b.add(box(w + 0.4, 0.12, d + 0.6), 0x5e6a70, [0, h + 0.2, 0], [0.12, 0, 0]);
  return b.build();
}

export function fence(len: number): THREE.BufferGeometry {
  const b = new ModelBuilder();
  const posts = Math.max(2, Math.round(len / 2.5));
  for (let i = 0; i <= posts; i++) b.add(cyl(0.05, 0.05, 1.6, 4), 0x7a6a5a, [-len / 2 + (i / posts) * len, 0.8, 0]);
  for (const y of [0.5, 1.0, 1.5]) b.add(box(len, 0.03, 0.03), 0x8a7a6a, [0, y, 0]);
  return b.build();
}

export function caveRocks(): THREE.BufferGeometry {
  // A horseshoe of boulders with a roof: dark inside, open on +z.
  const b = new ModelBuilder();
  const r = mulberry32(99);
  for (let i = 0; i < 11; i++) {
    const a = Math.PI * 0.1 + (i / 10) * Math.PI * 1.8 + Math.PI / 2;
    const rad = 3.6;
    b.add(dode(1.6 + r() * 0.6), 0x6e6a64, [Math.cos(a) * rad, 1.2, -Math.sin(a) * rad - 0.0]);
  }
  b.add(dode(4.2), 0x66625c, [0, 4.4, -0.5], undefined, [1.25, 0.45, 1.25]);
  return b.build();
}

export function fishingCamp(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  for (const [x, z] of [[-1.5, -1], [1.5, -1], [-1.5, 1], [1.5, 1]]) b.add(cyl(0.07, 0.08, 2.2, 5), 0x6a5a48, [x, 1.1, z]);
  b.add(box(3.6, 0.06, 2.6), 0x6b7a5a, [0, 2.25, 0], [0.12, 0, 0]);
  b.add(box(1.2, 0.5, 0.7), 0x6a5a48, [0.8, 0.25, 0.3]);
  b.add(box(2.6, 0.04, 0.04), 0x8a8a8a, [0, 1.2, -1.0]);
  return b.build();
}

// ---------- creatures ----------

/** Flat swept fin: `len` along z, `height` up, leaning back by `sweep`. */
function fin(len: number, height: number, sweep: number, thick = 0.05): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(0.5, 1, HI ? 12 : 4, HI ? 4 : 1);
  g.translate(0, 0.5, 0);
  g.scale(thick, height, len);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) - p.getY(i) * sweep);
  return g;
}

export function boar(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  const hide = 0x4a3528, dark = 0x33241a;
  b.add(ell(0.38, 0.36, 0.7), hide, [0, 0.66, -0.05]).mottle(0.16, 6, 1);
  b.add(ell(0.34, 0.33, 0.4), 0x44301f, [0, 0.74, 0.32]).mottle(0.16, 6, 2); // shoulders
  b.add(ell(0.3, 0.3, 0.36), hide, [0, 0.62, -0.5]); // haunches
  b.add(ell(0.23, 0.24, 0.3), 0x3e2c20, [0, 0.68, 0.82]); // head
  b.add(cyl(0.085, 0.13, 0.3, 6), 0x5a4032, [0, 0.6, 1.1], [Math.PI / 2, 0, 0]); // snout
  b.add(cyl(0.088, 0.088, 0.02, 6), 0x8a6658, [0, 0.6, 1.255], [Math.PI / 2, 0, 0]);
  // bristly ridge along the spine
  for (let i = 0; i < 7; i++) b.add(cone(0.06, 0.2, 4), dark, [0, 1.02 - Math.abs(i - 2.5) * 0.025, 0.55 - i * 0.17], [-0.5, 0, 0], [0.5, 1, 1]);
  for (const s of [-1, 1]) {
    b.add(cone(0.028, 0.2, 4), 0xeee8d8, [s * 0.12, 0.6, 1.14], [-0.5, 0, -s * 0.5]); // tusk
    b.add(cone(0.07, 0.16, 4), 0x3a2a1e, [s * 0.16, 0.9, 0.72], [-0.3, 0, -s * 0.5], [1, 1, 0.5]); // ear
    b.add(ell(0.022, 0.022, 0.022), 0x0c0a08, [s * 0.15, 0.74, 0.98]); // eye
    for (const z of [0.38, -0.5]) {
      b.add(capsule(0.075, 0.26), 0x3a2a1e, [s * 0.2, 0.3, z]);
      b.add(cyl(0.06, 0.07, 0.1, 5), 0x1e1612, [s * 0.2, 0.05, z]); // hoof
    }
  }
  b.add(capsule(0.02, 0.2), dark, [0, 0.72, -0.86], [0.9, 0, 0]); // tail
  return b.build(0.1, 1.0, 0.8, 1.08);
}

export function dog(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  const coat = 0x6b5a45, dark = 0x4a3e30;
  b.add(ell(0.19, 0.2, 0.42), coat, [0, 0.62, -0.1]).mottle(0.18, 7, 4);
  b.add(ell(0.2, 0.23, 0.26), 0x655440, [0, 0.64, 0.24]); // chest
  b.add(capsule(0.1, 0.2), 0x5c4c3a, [0, 0.8, 0.46], [0.9, 0, 0]); // neck
  b.add(ell(0.14, 0.14, 0.18), 0x5c4c3a, [0, 0.9, 0.62]); // head
  b.add(ell(0.07, 0.065, 0.15), dark, [0, 0.85, 0.82]); // muzzle
  b.add(ell(0.03, 0.025, 0.03), 0x15110e, [0, 0.86, 0.96]); // nose
  for (const s of [-1, 1]) {
    b.add(cone(0.055, 0.15, 4), dark, [s * 0.09, 1.05, 0.56], [-0.2, 0, -s * 0.25], [1, 1, 0.5]); // ear
    b.add(ell(0.02, 0.02, 0.02), 0xd8c070, [s * 0.075, 0.93, 0.76]); // eye
    for (const z of [0.3, -0.38]) {
      b.add(capsule(0.055, 0.2), coat, [s * 0.12, 0.42, z], [z > 0 ? 0.15 : -0.25, 0, 0]); // upper leg
      b.add(capsule(0.045, 0.2), dark, [s * 0.12, 0.18, z + (z > 0 ? 0.03 : -0.05)]);
      b.add(ell(0.05, 0.035, 0.07), 0x3a3028, [s * 0.12, 0.035, z + 0.03]); // paw
    }
  }
  b.add(capsule(0.035, 0.4), coat, [0, 0.72, -0.68], [-0.9, 0, 0]); // tail
  return b.build(0.1, 1.0, 0.8, 1.08);
}

export function crab(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  b.add(ell(0.24, 0.09, 0.19), 0xd2502e, [0, 0.13, 0]).mottle(0.2, 14, 3).tint(0xf0c8a0, 0.1, 0.04, 0.8);
  for (const s of [-1, 1]) {
    b.add(capsule(0.03, 0.13), 0xc04828, [s * 0.24, 0.12, 0.14], [0, 0, s * 1.1]); // claw arm
    b.add(ell(0.075, 0.05, 0.1), 0xe0603a, [s * 0.3, 0.13, 0.26]);
    b.add(ell(0.03, 0.02, 0.07), 0xf0d0b0, [s * 0.27, 0.13, 0.36]);
    b.add(cyl(0.01, 0.01, 0.07, 3), 0xb84426, [s * 0.08, 0.22, 0.15]); // eye stalk
    b.add(ell(0.02, 0.02, 0.02), 0x15110e, [s * 0.08, 0.26, 0.15]);
    for (let i = 0; i < 3; i++) {
      const z = -0.1 + i * 0.1;
      b.add(capsule(0.016, 0.13), 0xb84426, [s * 0.28, 0.13, z], [0, 0, s * 1.15]);
      b.add(capsule(0.012, 0.13), 0xa03a20, [s * 0.38, 0.07, z], [0, 0, -s * 0.5]);
    }
  }
  return b.build();
}

export function shark(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  // spindle body, nose towards +z
  const body = lathe(3.6, (t) => 0.5 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.62)), 0.8) * (1 - t * 0.25) + 0.03 * (1 - t), 18);
  b.add(body, 0x5a6a78, [0, 0, -0.1], [Math.PI / 2, 0, 0], [0.82, 1, 1]).tint(0xd8dee2, -0.05, -0.4, 0.9);
  b.add(fin(0.9, 0.75, 0.75, 0.07), 0x4a5a68, [0, 0.36, 0.05]); // dorsal
  b.add(fin(0.35, 0.25, 0.6, 0.04), 0x4a5a68, [0, 0.2, -1.2]);
  b.add(fin(0.5, 0.95, 0.85, 0.06), 0x4a5a68, [0, 0, -1.75]); // tail, upper lobe
  b.add(fin(0.4, 0.6, 0.8, 0.06), 0x4a5a68, [0, 0, -1.75], [0, 0, Math.PI]);
  for (const s of [-1, 1]) {
    b.add(fin(0.55, 0.85, 0.7, 0.05), 0x4a5a68, [s * 0.3, -0.12, 0.45], [0, 0, -s * 1.9]); // pectoral
    b.add(ell(0.03, 0.03, 0.03), 0x0a0a0a, [s * 0.27, 0.08, 1.3]);
  }
  return b.build();
}

export function fishMesh(): THREE.BufferGeometry {
  return new ModelBuilder()
    .add(lathe(0.42, (t) => 0.085 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.7)), 0.8) + 0.008, 10), 0x9ab0c0, [0, 0, 0], [Math.PI / 2, 0, 0], [0.55, 1, 1]).tint(0xe0e8ee, 0, -0.08, 0.8)
    .add(fin(0.12, 0.11, 0.6, 0.012), 0x8aa0b0, [0, 0, -0.2])
    .add(fin(0.12, 0.11, 0.6, 0.012), 0x8aa0b0, [0, 0, -0.2], [0, 0, Math.PI])
    .add(fin(0.1, 0.06, 0.5, 0.01), 0x8aa0b0, [0, 0.06, 0])
    .build();
}

export function helicopter(): THREE.BufferGeometry {
  const b = new ModelBuilder();
  const red = 0xd8312a, white = 0xf2f2f2, dark = 0x2c2f33;
  b.add(ell(1.15, 1.05, 2.6), red, [0, 1.85, 0.2]); // cabin
  b.add(ell(1.19, 0.26, 2.3), white, [0, 1.5, -0.25]); // stripe
  b.add(ell(0.98, 0.74, 1.2), 0x3f6e92, [0, 2.12, 1.72]).tint(0x9fc8e0, 2.2, 2.85, 0.8); // canopy glass
  b.add(ell(0.72, 0.45, 1.5), 0xb82822, [0, 2.9, -0.3]); // engine cowling
  b.add(cyl(0.22, 0.22, 0.5, 8), dark, [0, 2.95, -1.7], [Math.PI / 2, 0, 0]); // exhaust
  b.add(cyl(0.16, 0.45, 6.4, 10, HI ? 6 : 1), red, [0, 2.3, -5.1], [Math.PI / 2, 0, 0]); // tail boom
  b.add(box(0.14, 1.9, 0.9), white, [0, 3.05, -8.0], [0.35, 0, 0]); // fin
  b.add(box(1.9, 0.08, 0.5), red, [0, 2.4, -7.3]); // stabiliser
  b.add(cyl(0.1, 0.1, 0.25, 6), dark, [0.12, 3.0, -8.0], [0, 0, Math.PI / 2]); // tail rotor hub
  b.add(cyl(0.1, 0.13, 0.75, 6), dark, [0, 3.3, 0]); // rotor mast
  b.add(cyl(0.3, 0.3, 0.1, 8), dark, [0, 3.55, 0]);
  for (const s of [-1, 1]) {
    b.add(ell(0.07, 0.42, 0.62), 0x24364a, [s * 1.09, 2.1, 0.15]); // side window
    b.add(capsule(0.065, 4.2), dark, [s * 1.0, 0.2, 0.2], [Math.PI / 2, 0, 0]); // skid
    b.add(capsule(0.065, 0.3), dark, [s * 1.0, 0.33, 2.38], [1.0, 0, 0]);
    for (const z of [1.2, -0.8]) b.add(cyl(0.045, 0.045, 0.95, 5), dark, [s * 0.86, 0.62, z], [0, 0, s * 0.33]);
    b.add(ell(0.06, 0.06, 0.06), s < 0 ? 0xff3322 : 0x33ff66, [s * 1.12, 1.62, 0.9]); // navigation light
  }
  return b.build();
}

export function rotor(len = 11): THREE.BufferGeometry {
  const b = new ModelBuilder();
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    b.add(box(len / 2, 0.05, Math.max(0.12, len * 0.03)), 0x2a2a2a, [Math.cos(a) * len / 4, 0, -Math.sin(a) * len / 4], [0, a, 0.03]);
  }
  b.add(cyl(len * 0.026, len * 0.026, 0.12, 8), 0x3a3a3a, [0, 0, 0]);
  return b.build();
}

export function ropeLadder(len = 8): THREE.BufferGeometry {
  const b = new ModelBuilder();
  b.add(cyl(0.02, 0.02, len, 3), 0xc2a46a, [-0.25, -len / 2, 0]);
  b.add(cyl(0.02, 0.02, len, 3), 0xc2a46a, [0.25, -len / 2, 0]);
  for (let i = 0; i < len * 2; i++) b.add(box(0.5, 0.03, 0.03), 0xc2a46a, [0, -i * 0.5 - 0.2, 0]);
  return b.build();
}

// ---------- held items (view models) ----------

export function heldModel(id: string): THREE.BufferGeometry | null {
  const b = new ModelBuilder();
  const handle = (len = 0.55, col = 0x7a5634) => b.add(cyl(0.025, 0.03, len, 5), col, [0, len / 2 - 0.1, 0]);
  switch (id) {
    case 'stone_axe': handle(); b.add(dode(0.1, 4), 0x8a8680, [0, 0.4, 0.07], undefined, [0.38, 0.85, 1.25]).mottle(0.15, 30, 1); b.add(new THREE.TorusGeometry(0.034, 0.012, 6, 14), 0xc2a46a, [0, 0.4, 0], [Math.PI / 2, 0, 0]).add(new THREE.TorusGeometry(0.034, 0.012, 6, 14), 0xb39458, [0, 0.37, 0], [Math.PI / 2, 0, 0.3]); break;
    case 'metal_axe': handle(); b.add(box(0.04, 0.18, 0.24), 0xc8ccd0, [0, 0.4, 0.1]); break;
    case 'stone_pickaxe': handle(); b.add(dode(0.1, 6), 0x8a8680, [0, 0.42, 0], undefined, [0.4, 0.42, 2.3]).mottle(0.15, 30, 2); b.add(new THREE.TorusGeometry(0.034, 0.012, 6, 14), 0xc2a46a, [0, 0.42, 0], [Math.PI / 2, 0, 0]); break;
    case 'knife': b.add(box(0.03, 0.12, 0.05), 0xb03a2e, [0, 0, 0]).add(box(0.01, 0.16, 0.04), 0xd8dce0, [0, 0.13, 0]); break;
    case 'machete': b.add(box(0.03, 0.14, 0.05), 0x3a2a1e, [0, 0, 0]).add(box(0.01, 0.5, 0.07), 0xd8dce0, [0, 0.32, 0.01]); break;
    case 'spear': b.add(cyl(0.02, 0.025, 1.6, 5), 0x8a6238, [0, 0.4, 0]).add(cone(0.035, 0.18, 4), 0x6a4a30, [0, 1.28, 0]); break;
    case 'metal_spear': b.add(cyl(0.02, 0.025, 1.6, 5), 0x8a6238, [0, 0.4, 0]).add(cone(0.04, 0.24, 4), 0xc8ccd0, [0, 1.3, 0]); break;
    case 'torch': handle(0.5); b.add(dode(0.055, 3), 0x3a2a20, [0, 0.4, 0], undefined, [1, 1.5, 1]); b.add(new THREE.TorusGeometry(0.036, 0.01, 6, 14), 0xc2a46a, [0, 0.33, 0], [Math.PI / 2, 0, 0]); break;
    case 'flare_gun': b.add(box(0.06, 0.18, 0.06), 0xe0702a, [0, 0, 0]).add(box(0.07, 0.07, 0.3), 0xe0702a, [0, 0.1, 0.12]); break;
    case 'lighter': b.add(box(0.05, 0.09, 0.025), 0x2a6ac0, [0, 0, 0]); break;
    case 'bow_drill': b.add(cyl(0.015, 0.015, 0.5, 4), 0x7a5634, [0, 0.1, 0], [0, 0, 0.6]); break;
    case 'paddle': handle(1.0); b.add(box(0.03, 0.4, 0.18), 0xb07a45, [0, 0.9, 0]); break;
    default: return null;
  }
  return b.build();
}
