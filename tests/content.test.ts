import { describe, expect, it } from 'vitest';
import { ITEMS, RECIPES, STRUCTURES, RAFT_STAGES } from '../src/game/items';
import { Terrain } from '../src/world/terrain';
import { computeLayout, applyFlats } from '../src/world/layout';

describe('content tables', () => {
  it('every recipe, structure and raft stage refers to real items', () => {
    for (const r of RECIPES) {
      expect(ITEMS[r.out], r.id).toBeDefined();
      for (const id of [...Object.keys(r.needs), ...(r.requires ?? [])]) expect(ITEMS[id], `${r.id}:${id}`).toBeDefined();
    }
    for (const s of STRUCTURES) for (const id of Object.keys(s.needs)) expect(ITEMS[id], `${s.id}:${id}`).toBeDefined();
    for (const s of RAFT_STAGES) for (const id of Object.keys(s.needs)) expect(ITEMS[id], `${s.name}:${id}`).toBeDefined();
  });

  it('the raft totals match the mechanics spec (20 logs, 6 scrap of nails)', () => {
    const total: Record<string, number> = {};
    for (const s of RAFT_STAGES) for (const [k, v] of Object.entries(s.needs)) total[k] = (total[k] ?? 0) + v;
    expect(total.log + total.plank / 2).toBe(20);
    expect(total.nails / 4).toBe(6);
  });
});

describe('world layout', () => {
  const t = new Terrain();
  const L = computeLayout(t);
  applyFlats(t, L);

  it('puts the crash on a beach next to the sea', () => {
    expect(t.height(L.wake.x, L.wake.z)).toBeGreaterThan(0.3);
    expect(t.height(L.wake.x, L.wake.z)).toBeLessThan(4);
    expect(t.islandAt(L.wake.x, L.wake.z)).toBe(1);
  });

  it('keeps fresh water inland on island 1', () => {
    expect(t.pondLevel).toBeGreaterThan(3);
    expect(Math.hypot(L.pond.x - L.wake.x, L.pond.z - L.wake.z)).toBeGreaterThan(200);
  });

  it('places the tower on the highest point of island 2', () => {
    expect(t.islandAt(L.tower.x, L.tower.z)).toBe(2);
    expect(L.peak.y).toBeGreaterThan(40);
    expect(t.height(L.helipad.x, L.helipad.z)).toBeGreaterThan(L.peak.y - 4);
  });

  it('has open water between the raft beach and the landing', () => {
    const steps = 20;
    let sea = 0;
    for (let i = 1; i < steps; i++) {
      const x = L.raftSite.x + ((L.landing.x - L.raftSite.x) * i) / steps;
      const z = L.raftSite.z + ((L.landing.z - L.raftSite.z) * i) / steps;
      if (t.height(x, z) < -2) sea++;
    }
    expect(sea).toBeGreaterThan(steps * 0.7);
  });
});
