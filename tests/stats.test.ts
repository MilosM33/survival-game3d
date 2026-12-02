import { describe, expect, it } from 'vitest';
import { Stats, StatContext } from '../src/game/stats';

const day: StatContext = { sprinting: false, swimming: false, coldFactor: 0, nearFire: false, inShelter: false, raining: false, blanket: false, difficulty: 1 };

describe('Stats', () => {
  it('drains thirst at 4 per in-game hour and hunger at 2.5', () => {
    const s = new Stats();
    s.tick(1, day);
    expect(s.thirst).toBeCloseTo(66);
    expect(s.hunger).toBeCloseTo(77.5);
  });

  it('loses health when dehydrated', () => {
    const s = new Stats();
    s.thirst = 0;
    s.tick(1, day);
    expect(s.health).toBeCloseTo(74);
    expect(s.lastHarm).toBe('dehydration');
  });

  it('gets cold at night unless near a fire', () => {
    const cold = new Stats();
    cold.tick(2, { ...day, coldFactor: 1 });
    expect(cold.warmth).toBeCloseTo(84);
    const warm = new Stats();
    warm.warmth = 50;
    warm.tick(2, { ...day, coldFactor: 1, nearFire: true });
    expect(warm.warmth).toBeGreaterThan(50);
  });

  it('applies food and sickness', () => {
    const s = new Stats();
    const sick = s.eat({ hunger: 10, thirst: 0, health: -10, sickness: 1 }, () => 0);
    expect(sick).toBe(true);
    expect(s.sick).toBe(2);
    expect(s.health).toBe(70);
  });

  it('regenerates health when well fed', () => {
    const s = new Stats();
    s.hunger = 90; s.thirst = 90; s.health = 50;
    s.tick(5, day);
    expect(s.health).toBeGreaterThan(55);
  });
});
