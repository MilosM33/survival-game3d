import * as THREE from 'three';
import { ISLANDS, POND, Terrain } from './terrain';

// Named places in the world. Positions come from the terrain itself so the
// story locations always sit on a beach, a hilltop or a flat clearing.

export interface Layout {
  crashShore: THREE.Vector3;
  crashOut: THREE.Vector3; // unit vector pointing out to sea
  wake: THREE.Vector3;
  fuselage: THREE.Vector3;
  fuselageRot: number;
  wing: THREE.Vector3;
  cockpit: THREE.Vector3;
  pond: THREE.Vector3;
  lookout: THREE.Vector3;
  raftSite: THREE.Vector3;
  raftRot: number;
  fishingCamp: THREE.Vector3;
  fishingCampRot: number;
  tail: THREE.Vector3;
  landing: THREE.Vector3;
  landingRot: number;
  dock: THREE.Vector3;
  dockRot: number;
  dockShed: THREE.Vector3;
  outpost: THREE.Vector3;
  outpostRot: number;
  cave: THREE.Vector3;
  caveRot: number;
  peak: THREE.Vector3;
  tower: THREE.Vector3;
  radioHut: THREE.Vector3;
  radioHutRot: number;
  generator: THREE.Vector3;
  helipad: THREE.Vector3;
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function inland(t: Terrain, p: THREE.Vector3, islandId: 1 | 2, dist: number) {
  const isl = ISLANDS[islandId - 1];
  const d = v(isl.cx - p.x, 0, isl.cz - p.z).normalize();
  const q = p.clone().addScaledVector(d, dist);
  q.y = t.height(q.x, q.z);
  return q;
}

/** Rotation (around y) that makes local +z face from `a` toward `b`. */
export function facing(a: THREE.Vector3, b: THREE.Vector3) {
  return Math.atan2(b.x - a.x, b.z - a.z);
}

export function computeLayout(t: Terrain): Layout {
  // ---------- Island 1 ----------
  const crashShore = t.shorePoint(1, Math.PI / 2 + 0.12, 0.4);
  const crashOut = v(crashShore.x - ISLANDS[0].cx, 0, crashShore.z - ISLANDS[0].cz).normalize();
  const along = v(-crashOut.z, 0, crashOut.x);
  const wake = inland(t, crashShore, 1, 7);
  const fuselage = crashShore.clone().addScaledVector(crashOut, 3).addScaledVector(along, 10);
  const fuselageRot = Math.atan2(along.x, along.z) + Math.PI / 2 + 0.25;
  const wing = inland(t, crashShore.clone().addScaledVector(along, -14), 1, 6);
  const cockpit = crashShore.clone().addScaledVector(along, 24).addScaledVector(crashOut, 1);

  const pond = v(POND.x, t.pondLevel, POND.z);
  const lookout = v(-50, 0, -140);
  // find the actual summit near the lookout bump
  let best = -1e9;
  for (let dx = -30; dx <= 30; dx += 3) for (let dz = -30; dz <= 30; dz += 3) {
    const h = t.height(-50 + dx, -140 + dz);
    if (h > best) { best = h; lookout.set(-50 + dx, h, -140 + dz); }
  }

  const toIsl2 = Math.atan2(ISLANDS[1].cz - ISLANDS[0].cz, ISLANDS[1].cx - ISLANDS[0].cx);
  const raftSite = t.shorePoint(1, toIsl2 + 0.55, 0.3);
  const raftOut = v(raftSite.x, 0, raftSite.z).normalize();
  const raftRot = Math.atan2(raftOut.x, raftOut.z);

  const fishingCamp = inland(t, t.shorePoint(1, Math.PI + 0.25, 0.6), 1, 10);
  const fishingCampRot = facing(fishingCamp, v(ISLANDS[0].cx, 0, ISLANDS[0].cz)) + Math.PI;
  const tailShore = t.shorePoint(1, 0.15, 0.4);
  const tail = tailShore.clone().addScaledVector(v(tailShore.x, 0, tailShore.z).normalize(), 9);

  // ---------- Island 2 ----------
  const toIsl1 = Math.atan2(ISLANDS[0].cz - ISLANDS[1].cz, ISLANDS[0].cx - ISLANDS[1].cx);
  const landing = t.shorePoint(2, toIsl1, -0.6);
  const landingOut = v(landing.x - ISLANDS[1].cx, 0, landing.z - ISLANDS[1].cz).normalize();
  const landingRot = Math.atan2(landingOut.x, landingOut.z);
  const dockShore = t.shorePoint(2, toIsl1 + 0.12, 0.2);
  const dockOut = v(dockShore.x - ISLANDS[1].cx, 0, dockShore.z - ISLANDS[1].cz).normalize();
  const dock = dockShore.clone();
  const dockRot = Math.atan2(dockOut.x, dockOut.z) + Math.PI;
  const dockShed = inland(t, dockShore, 2, 14);

  const peak = v(250, 0, -1190);
  best = -1e9;
  for (let dx = -40; dx <= 40; dx += 4) for (let dz = -40; dz <= 40; dz += 4) {
    const h = t.rawHeight(250 + dx, -1190 + dz);
    if (h > best) { best = h; peak.set(250 + dx, h, -1190 + dz); }
  }
  const outpost = landing.clone().lerp(peak, 0.45);
  outpost.y = t.rawHeight(outpost.x, outpost.z);
  const outpostRot = facing(outpost, landing);
  const caveShore = t.shorePoint(2, 0.35, 0.5);
  const cave = v(ISLANDS[1].cx, 0, ISLANDS[1].cz).lerp(caveShore, 0.62);
  cave.y = t.rawHeight(cave.x, cave.z);
  const caveRot = facing(cave, v(ISLANDS[1].cx, 0, ISLANDS[1].cz)) + Math.PI;

  const tower = peak.clone().add(v(6, 0, -4));
  const radioHut = peak.clone().add(v(-3, 0, 4));
  const radioHutRot = facing(radioHut, landing);
  const generator = peak.clone().add(v(-9, 0, 0));
  const helipad = peak.clone().add(v(4, 0, 16));

  return {
    crashShore, crashOut, wake, fuselage, fuselageRot, wing, cockpit, pond, lookout,
    raftSite, raftRot, fishingCamp, fishingCampRot, tail,
    landing, landingRot, dock, dockRot, dockShed, outpost, outpostRot, cave, caveRot,
    peak, tower, radioHut, radioHutRot, generator, helipad,
  };
}

/** Clearings flattened into the terrain before the meshes are built. */
export function applyFlats(t: Terrain, L: Layout) {
  t.addFlat({ x: L.outpost.x, z: L.outpost.z, r: 16 });
  t.addFlat({ x: L.peak.x + 2, z: L.peak.z + 6, r: 30, offset: -1 });
  t.addFlat({ x: L.cave.x, z: L.cave.z, r: 11 });
  t.addFlat({ x: L.dockShed.x, z: L.dockShed.z, r: 7 });
  t.addFlat({ x: L.fishingCamp.x, z: L.fishingCamp.z, r: 7 });
  t.addFlat({ x: L.lookout.x, z: L.lookout.z, r: 8 });
  // refresh y after flattening
  for (const k of Object.keys(L) as (keyof Layout)[]) {
    const p = L[k];
    if (p instanceof THREE.Vector3 && k !== 'crashOut' && k !== 'pond' && k !== 'fuselage' && k !== 'tail' && k !== 'landing' && k !== 'cockpit') {
      p.y = t.height(p.x, p.z);
    }
  }
  for (const p of [L.fuselage, L.tail, L.cockpit]) p.y = Math.max(t.height(p.x, p.z), -1.2);
}
