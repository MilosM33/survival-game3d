import { clamp } from '../core/noise';

export interface StatContext {
  sprinting: boolean;
  swimming: boolean;
  /** 0 day, 1 night (warmth loss multiplier source) */
  coldFactor: number;
  nearFire: boolean;
  inShelter: boolean;
  raining: boolean;
  blanket: boolean;
  difficulty: number; // decay multiplier
}

export class Stats {
  health = 80;
  hunger = 80;
  thirst = 70;
  warmth = 100;
  stamina = 100;
  /** in-game hours of sickness left */
  sick = 0;
  /** in-game hours of being wet left */
  wet = 0;
  /** cause of the last health loss, for the death screen */
  lastHarm = '';

  /** Advance vitals by `h` in-game hours. */
  tick(h: number, c: StatContext) {
    const active = c.sprinting || c.swimming ? 1.5 : 1;
    const d = c.difficulty;
    this.thirst -= 4 * active * h * d * (this.sick > 0 ? 2 : 1);
    this.hunger -= 2.5 * active * h * d;

    // warmth
    let dw = 0;
    let loss = 4 * c.coldFactor * 2; // 0 by day, 4 at dusk, 8 at night
    if (c.raining && !c.inShelter) loss = Math.max(loss, 3) * 2;
    if (this.wet > 0) loss += 6;
    if (c.swimming) loss += 20;
    if (c.blanket) loss *= 0.5;
    dw -= loss * d;
    if (c.nearFire) dw += 25;
    if (c.inShelter) dw += 10;
    if (loss === 0 && !c.raining) dw += 6; // sun slowly warms you
    this.warmth += dw * h;

    if (this.sick > 0) this.sick = Math.max(0, this.sick - h);
    if (this.wet > 0 && !c.swimming) this.wet = Math.max(0, this.wet - h);
    if (c.swimming) this.wet = 1;

    // health
    let dh = 0;
    if (this.thirst <= 0) { dh -= 6; this.lastHarm = 'dehydration'; }
    if (this.hunger <= 0) { dh -= 3; this.lastHarm = 'starvation'; }
    if (this.warmth <= 0) { dh -= 4; this.lastHarm = 'cold'; }
    if (dh === 0 && this.hunger > 60 && this.thirst > 60 && this.sick <= 0) dh += 2;
    this.health += dh * h;
    this.clampAll();
  }

  /** Stamina runs in real seconds. */
  tickStamina(dt: number, mode: 'idle' | 'walk' | 'sprint' | 'swim' | 'climb', night: boolean) {
    const regenMul = (this.thirst < 25 ? 0.5 : 1) * (night ? 0.75 : 1);
    if (mode === 'sprint') this.stamina -= 12 * dt;
    else if (mode === 'swim') this.stamina -= 3 * dt;
    else if (mode === 'climb') this.stamina -= 4 * dt;
    else this.stamina += (mode === 'idle' ? 25 : 12) * regenMul * dt;
    this.stamina = clamp(this.stamina, 0, this.maxStamina());
  }

  maxStamina() {
    return this.hunger < 25 ? 70 : 100;
  }

  damage(n: number, cause: string) {
    this.health = clamp(this.health - n, 0, 100);
    this.lastHarm = cause;
  }

  eat(food: { hunger: number; thirst: number; health: number; sickness?: number }, rng = Math.random) {
    this.hunger += food.hunger;
    this.thirst += food.thirst;
    if (food.health < 0) this.damage(-food.health, 'food poisoning');
    else this.health += food.health;
    let gotSick = false;
    if (food.sickness && rng() < food.sickness) {
      this.sick = Math.max(this.sick, 2);
      gotSick = true;
    }
    this.clampAll();
    return gotSick;
  }

  speedMultiplier() {
    return this.warmth < 25 ? 0.85 : 1;
  }

  clampAll() {
    this.health = clamp(this.health, 0, 100);
    this.hunger = clamp(this.hunger, 0, 100);
    this.thirst = clamp(this.thirst, 0, 100);
    this.warmth = clamp(this.warmth, 0, 100);
    this.stamina = clamp(this.stamina, 0, this.maxStamina());
  }

  get dead() {
    return this.health <= 0;
  }

  toJSON() {
    const { health, hunger, thirst, warmth, stamina, sick, wet } = this;
    return { health, hunger, thirst, warmth, stamina, sick, wet };
  }

  load(d: Partial<Stats>) {
    Object.assign(this, d);
  }
}
