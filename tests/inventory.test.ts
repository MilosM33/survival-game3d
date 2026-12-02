import { describe, expect, it } from 'vitest';
import { Inventory } from '../src/game/inventory';

describe('Inventory', () => {
  it('stacks resources up to the stack limit', () => {
    const inv = new Inventory(3);
    expect(inv.add('stick', 25)).toBe(0);
    expect(inv.slots[0]).toMatchObject({ id: 'stick', n: 20 });
    expect(inv.slots[1]).toMatchObject({ id: 'stick', n: 5 });
    expect(inv.count('stick')).toBe(25);
  });

  it('logs stack to 5 only', () => {
    const inv = new Inventory(2);
    expect(inv.add('log', 12)).toBe(2);
    expect(inv.count('log')).toBe(10);
  });

  it('tools never stack and carry durability', () => {
    const inv = new Inventory(4);
    inv.add('stone_axe', 2);
    expect(inv.slots[0]).toMatchObject({ id: 'stone_axe', n: 1, d: 60 });
    expect(inv.slots[1]).toMatchObject({ id: 'stone_axe', n: 1, d: 60 });
  });

  it('consumes recipe ingredients only when all are present', () => {
    const inv = new Inventory(5);
    inv.add('stick', 2);
    inv.add('stone', 1);
    expect(inv.consume({ stick: 2, stone: 1, rope: 1 })).toBe(false);
    expect(inv.count('stick')).toBe(2);
    inv.add('rope', 1);
    expect(inv.consume({ stick: 2, stone: 1, rope: 1 })).toBe(true);
    expect(inv.freeSlots()).toBe(5);
  });

  it('reports space correctly', () => {
    const inv = new Inventory(1);
    inv.add('stone', 18);
    expect(inv.spaceFor('stone', 5)).toBe(2);
    expect(inv.spaceFor('stick', 1)).toBe(0);
  });

  it('round-trips through JSON', () => {
    const inv = new Inventory(3);
    inv.add('knife');
    inv.add('fiber', 7);
    const copy = new Inventory(3);
    copy.load(JSON.parse(JSON.stringify(inv.toJSON())));
    expect(copy.count('fiber')).toBe(7);
    expect(copy.slots[0]?.d).toBe(120);
  });
});
