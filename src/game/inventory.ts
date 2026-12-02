import { item } from './items';

export interface Stack {
  id: string;
  n: number;
  /** durability for tools, charges for containers */
  d?: number;
}

export class Inventory {
  slots: (Stack | null)[];

  constructor(size: number) {
    this.slots = new Array(size).fill(null);
  }

  resize(size: number) {
    while (this.slots.length < size) this.slots.push(null);
  }

  count(id: string): number {
    let c = 0;
    for (const s of this.slots) if (s && s.id === id) c += s.n;
    return c;
  }

  has(needs: Record<string, number>): boolean {
    return Object.entries(needs).every(([id, n]) => this.count(id) >= n);
  }

  /** How many of `n` would fit. */
  spaceFor(id: string, n = 1): number {
    const def = item(id);
    let space = 0;
    for (const s of this.slots) {
      if (!s) space += def.stack;
      else if (s.id === id && def.stack > 1) space += def.stack - s.n;
      if (space >= n) return n;
    }
    return Math.min(space, n);
  }

  /** Adds items, returns how many could NOT be added. */
  add(id: string, n = 1, d?: number): number {
    const def = item(id);
    let left = n;
    const initial = d ?? def.tool?.durability ?? def.charges;
    if (def.stack > 1 && initial === undefined) {
      for (const s of this.slots) {
        if (left <= 0) break;
        if (s && s.id === id && s.n < def.stack) {
          const take = Math.min(def.stack - s.n, left);
          s.n += take;
          left -= take;
        }
      }
    }
    for (let i = 0; i < this.slots.length && left > 0; i++) {
      if (!this.slots[i]) {
        // durable items stack only when they carry no per-item state
        const stackable = def.stack > 1 && initial === undefined;
        const take = stackable ? Math.min(def.stack, left) : 1;
        this.slots[i] = { id, n: take, d: initial };
        left -= take;
      }
    }
    return left;
  }

  /** Removes up to n, prefers the most used / smallest stacks first. Returns removed count. */
  remove(id: string, n = 1): number {
    let left = n;
    const idx = this.slots
      .map((s, i) => [s, i] as const)
      .filter(([s]) => s && s.id === id)
      .sort((a, b) => (a[0]!.d ?? 0) - (b[0]!.d ?? 0) || a[0]!.n - b[0]!.n);
    for (const [s, i] of idx) {
      if (left <= 0) break;
      const take = Math.min(s!.n, left);
      s!.n -= take;
      left -= take;
      if (s!.n <= 0) this.slots[i] = null;
    }
    return n - left;
  }

  consume(needs: Record<string, number>): boolean {
    if (!this.has(needs)) return false;
    for (const [id, n] of Object.entries(needs)) this.remove(id, n);
    return true;
  }

  firstIndex(id: string): number {
    return this.slots.findIndex((s) => s?.id === id);
  }

  swap(a: number, b: number) {
    const t = this.slots[a];
    this.slots[a] = this.slots[b];
    this.slots[b] = t;
  }

  freeSlots(): number {
    return this.slots.filter((s) => !s).length;
  }

  toJSON() {
    return this.slots.map((s) => (s ? { ...s } : null));
  }

  load(data: (Stack | null)[]) {
    this.slots = data.map((s) => (s ? { ...s } : null));
  }
}
