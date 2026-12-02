import * as THREE from 'three';
import { audio } from '../audio/audio';

export interface WeatherSave { rainStart: number; rainEnd: number; plannedDay: number; storm: number }

/** Random rain showers (about one day in five) plus a scripted squall during the crossing. */
export class Weather {
  rain = 0; // current visual intensity 0..1
  storm = 0; // squall intensity 0..1
  stormTarget = 0;
  rainStart = -1;
  rainEnd = -1;
  plannedDay = -1;
  private drops: THREE.LineSegments;
  private positions: Float32Array;
  private count = 1400;
  private flash = 0;
  private nextThunder = 0;
  light: THREE.AmbientLight;

  constructor(scene: THREE.Scene) {
    this.positions = new Float32Array(this.count * 6);
    for (let i = 0; i < this.count; i++) this.resetDrop(i, Math.random() * 30);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.drops = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xaac4d8, transparent: true, opacity: 0.5 }));
    this.drops.frustumCulled = false;
    this.drops.visible = false;
    scene.add(this.drops);
    this.light = new THREE.AmbientLight(0xdde8ff, 0);
    scene.add(this.light);
  }

  private resetDrop(i: number, y: number) {
    const x = (Math.random() - 0.5) * 50, z = (Math.random() - 0.5) * 50;
    const p = this.positions;
    p[i * 6] = x; p[i * 6 + 1] = y; p[i * 6 + 2] = z;
    p[i * 6 + 3] = x + 0.05; p[i * 6 + 4] = y - 0.7; p[i * 6 + 5] = z;
  }

  /** Called with the absolute game time in hours. */
  plan(time: number) {
    const day = Math.floor(time / 24);
    if (day === this.plannedDay) return;
    this.plannedDay = day;
    if (day >= 1 && Math.random() < 0.22) {
      const start = day * 24 + 8 + Math.random() * 12;
      this.rainStart = start;
      this.rainEnd = start + 1 + Math.random() * 2;
    }
  }

  get raining() {
    return Math.max(this.rain, this.storm);
  }

  update(dt: number, time: number, cam: THREE.Vector3) {
    this.plan(time);
    const target = time >= this.rainStart && time < this.rainEnd ? 1 : 0;
    this.rain += (target - this.rain) * Math.min(1, dt * 0.3);
    this.storm += (this.stormTarget - this.storm) * Math.min(1, dt * 0.4);
    const r = this.raining;
    this.drops.visible = r > 0.05;
    if (this.drops.visible) {
      this.drops.position.set(cam.x, cam.y - 10, cam.z);
      const p = this.positions;
      const fall = 22 * dt;
      const n = Math.floor(this.count * Math.min(1, r));
      for (let i = 0; i < this.count; i++) {
        if (i >= n) { p[i * 6 + 1] = -100; p[i * 6 + 4] = -100; continue; }
        p[i * 6 + 1] -= fall; p[i * 6 + 4] -= fall;
        p[i * 6] += this.storm * 6 * dt; p[i * 6 + 3] += this.storm * 6 * dt;
        if (p[i * 6 + 1] < 0) this.resetDrop(i, 24 + Math.random() * 6);
      }
      (this.drops.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
    audio.loop('rain', r * 0.35);
    // lightning during squalls
    if (this.storm > 0.5) {
      this.nextThunder -= dt;
      if (this.nextThunder <= 0) {
        this.nextThunder = 6 + Math.random() * 10;
        this.flash = 0.25;
        setTimeout(() => audio.play('thunder'), 600 + Math.random() * 1200);
      }
    }
    this.flash = Math.max(0, this.flash - dt);
    this.light.intensity = this.flash > 0 ? 3 * (this.flash / 0.25) : 0;
  }

  toJSON(): WeatherSave {
    return { rainStart: this.rainStart, rainEnd: this.rainEnd, plannedDay: this.plannedDay, storm: this.stormTarget };
  }

  load(s: WeatherSave) {
    this.rainStart = s.rainStart; this.rainEnd = s.rainEnd; this.plannedDay = s.plannedDay;
    this.stormTarget = 0; this.storm = 0;
  }
}
