import * as THREE from 'three';
import type { Input } from '../core/input';
import type { World } from '../world/world';
import type { Entity } from '../world/entities';
import { waveHeight } from '../world/water';
import { clamp } from '../core/noise';

export type MoveMode = 'walk' | 'swim' | 'climb' | 'raft' | 'locked';

const EYE = 1.65;
const RADIUS = 0.35;

export class PlayerController {
  pos = new THREE.Vector3(); // feet
  vel = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  mode: MoveMode = 'walk';
  onGround = true;
  sprinting = false;
  moving = false;
  sensitivity = 0.0022;
  bob = 0;
  /** distance walked, for the end stats */
  walked = 0;
  climbY = 0;
  climbBase = new THREE.Vector3();
  climbTop = 25;
  private near: Entity[] = [];
  private stepAcc = 0;
  onStep: (surface: 'sand' | 'grass' | 'water') => void = () => {};
  fallStartY = 0;
  onLand: (fall: number) => void = () => {};

  constructor(private camera: THREE.PerspectiveCamera, private world: World) {}

  get eye() {
    return new THREE.Vector3(this.pos.x, this.pos.y + (this.mode === 'swim' ? 0.35 : EYE), this.pos.z);
  }

  teleport(p: THREE.Vector3, yaw?: number) {
    this.pos.copy(p);
    this.pos.y = this.world.terrain.height(p.x, p.z);
    this.vel.set(0, 0, 0);
    if (yaw !== undefined) this.yaw = yaw;
    this.mode = 'walk';
  }

  forward(out = new THREE.Vector3()) {
    return out.set(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch));
  }

  look(input: Input) {
    this.yaw -= input.mouseDX * this.sensitivity;
    this.pitch -= input.mouseDY * this.sensitivity;
    this.pitch = clamp(this.pitch, -1.5, 1.5);
  }

  waterDepthAt(x: number, z: number) {
    const t = this.world.terrain;
    const ground = t.height(x, z);
    if (t.isInPond(x, z)) return t.pondLevel - ground;
    return 0 - ground;
  }

  surfaceLevelAt(x: number, z: number, time: number) {
    const t = this.world.terrain;
    if (t.isInPond(x, z)) return t.pondLevel;
    return waveHeight(x, z, time) * 0.6;
  }

  update(dt: number, input: Input, opts: { canSprint: boolean; speedMul: number; time: number; enabled: boolean }) {
    if (this.mode === 'locked' || this.mode === 'raft') {
      this.applyCamera(dt);
      return;
    }
    if (opts.enabled) this.look(input);

    if (this.mode === 'climb') {
      this.updateClimb(dt, input, opts.enabled);
      this.applyCamera(dt);
      return;
    }

    const t = this.world.terrain;
    let fx = 0, fz = 0;
    if (opts.enabled) {
      if (input.down('KeyW')) fz -= 1;
      if (input.down('KeyS')) fz += 1;
      if (input.down('KeyA')) fx -= 1;
      if (input.down('KeyD')) fx += 1;
    }
    const len = Math.hypot(fx, fz);
    this.moving = len > 0;
    if (len > 0) { fx /= len; fz /= len; }
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    const wx = fx * cos + fz * sin;
    const wz = -fx * sin + fz * cos;

    const depth = this.waterDepthAt(this.pos.x, this.pos.z);
    const swimming = depth > 1.35;
    this.mode = swimming ? 'swim' : 'walk';

    this.sprinting = opts.enabled && input.down('ShiftLeft') && opts.canSprint && this.moving && !swimming;
    let speed = swimming ? 2.4 : this.sprinting ? 6.4 : 3.8;
    if (!swimming && depth > 0.4) speed *= 0.6; // wading
    speed *= opts.speedMul;

    // slope slowdown when walking uphill on steep ground
    if (!swimming && this.moving) {
      const ahead = t.height(this.pos.x + wx * 0.8, this.pos.z + wz * 0.8);
      const rise = (ahead - t.height(this.pos.x, this.pos.z)) / 0.8;
      if (rise > 0.6) speed *= clamp(1.6 - rise, 0.25, 1);
    }

    const accel = this.onGround || swimming ? 12 : 2;
    this.vel.x += (wx * speed - this.vel.x) * Math.min(1, accel * dt);
    this.vel.z += (wz * speed - this.vel.z) * Math.min(1, accel * dt);

    const before = this.pos.clone();
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    this.collide();

    const ground = t.height(this.pos.x, this.pos.z);
    if (swimming) {
      const surf = this.surfaceLevelAt(this.pos.x, this.pos.z, opts.time) - 1.35;
      this.pos.y += (surf - this.pos.y) * Math.min(1, 6 * dt);
      this.vel.y = 0;
      this.onGround = false;
      this.fallStartY = this.pos.y;
    } else {
      if (opts.enabled && input.hit('Space') && this.onGround) {
        this.vel.y = 5.2;
        this.onGround = false;
      }
      this.vel.y -= 18 * dt;
      this.pos.y += this.vel.y * dt;
      if (this.pos.y <= ground) {
        if (!this.onGround) this.onLand(this.fallStartY - ground);
        this.pos.y = ground;
        this.vel.y = 0;
        this.onGround = true;
        this.fallStartY = ground;
      } else if (this.pos.y > ground + 0.3 && this.onGround) {
        // walking off a ledge: stick to slopes, fall from cliffs
        if (this.pos.y - ground < 0.9) this.pos.y = ground;
        else { this.onGround = false; this.fallStartY = this.pos.y; }
      }
      if (!this.onGround) this.fallStartY = Math.max(this.fallStartY, this.pos.y);
    }

    const moved = Math.hypot(this.pos.x - before.x, this.pos.z - before.z);
    this.walked += moved;
    if (this.moving && (this.onGround || swimming)) {
      this.stepAcc += moved;
      this.bob += moved * 2.2;
      const stride = swimming ? 2.2 : this.sprinting ? 2.0 : 1.6;
      if (this.stepAcc > stride) {
        this.stepAcc = 0;
        this.onStep(swimming || depth > 0.2 ? 'water' : ground < 2.2 ? 'sand' : 'grass');
      }
    }
    this.applyCamera(dt);
  }

  private collide() {
    const p = this.pos;
    this.world.hash.query(p.x, p.z, 4, this.near);
    for (const e of this.near) {
      if (e.removed || e.radius <= 0) continue;
      const dx = p.x - e.pos.x, dz = p.z - e.pos.z;
      const min = e.radius + RADIUS;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        p.x = e.pos.x + (dx / d) * min;
        p.z = e.pos.z + (dz / d) * min;
      }
    }
    this.world.colliders.resolveBoxes(p, RADIUS);
  }

  startClimb(base: THREE.Vector3, top: number) {
    this.mode = 'climb';
    this.climbBase.copy(base);
    this.climbTop = top;
    this.climbY = 0.2;
    this.vel.set(0, 0, 0);
  }

  climbing = false;
  private updateClimb(dt: number, input: Input, enabled: boolean) {
    let dir = 0;
    if (enabled && input.down('KeyW')) dir = 1;
    if (enabled && input.down('KeyS')) dir = -1;
    this.climbing = dir !== 0;
    this.climbY = clamp(this.climbY + dir * 1.6 * dt, 0, this.climbTop);
    const inset = (this.climbY / this.climbTop) * 0.9;
    this.pos.set(this.climbBase.x, this.climbBase.y + this.climbY, this.climbBase.z + 1.55 - inset);
    if (this.climbY <= 0 && dir < 0) this.stopClimb(false);
    if (enabled && input.hit('Space')) this.stopClimb(true);
  }

  stopClimb(fall: boolean) {
    this.mode = 'walk';
    this.fallStartY = this.pos.y;
    if (fall) { this.pos.z += 0.8; this.onGround = false; this.vel.set(0, 0, 0); }
    else this.pos.y = this.world.terrain.height(this.pos.x, this.pos.z);
  }

  shake = 0;
  applyCamera(dt: number) {
    const e = this.eye;
    const bobY = this.mode === 'walk' && this.moving && this.onGround ? Math.sin(this.bob) * 0.05 : 0;
    this.camera.position.set(e.x, e.y + bobY, e.z);
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt);
      const s = this.shake * 0.15;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
    }
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }
}
