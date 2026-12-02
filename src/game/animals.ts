import * as THREE from 'three';
import * as M from '../world/models';
import type { Entity } from '../world/entities';
import type { Game } from './game';
import { ISLANDS } from '../world/terrain';
import { audio } from '../audio/audio';

type AnimalType = 'crab' | 'boar' | 'dog';

interface Spec { hp: number; speed: number; run: number; dmg: number; drops: [string, number][]; label: string }
const SPECS: Record<AnimalType, Spec> = {
  crab: { hp: 15, speed: 0.6, run: 2.2, dmg: 0, drops: [['raw_crab', 1]], label: 'Crab' },
  boar: { hp: 60, speed: 1.2, run: 5.4, dmg: 15, drops: [['raw_meat', 3], ['hide', 2]], label: 'Wild boar' },
  dog: { hp: 45, speed: 2.0, run: 5.8, dmg: 12, drops: [['raw_meat', 1], ['hide', 1]], label: 'Feral dog' },
};

const geos: Partial<Record<AnimalType, THREE.BufferGeometry>> = {};
function geo(t: AnimalType) {
  return (geos[t] ??= t === 'crab' ? M.crab() : t === 'boar' ? M.boar() : M.dog());
}

export class Animals {
  list: Entity[] = [];
  private n = 0;
  scaredUntil = 0; // real seconds clock
  private pack = { spawnedNight: -1 };
  private tmp = new THREE.Vector3();

  constructor(private game: Game) {}

  spawnInitial() {
    const w = this.game.world;
    for (const isl of [1, 2] as const) {
      for (let i = 0; i < (isl === 1 ? 14 : 10); i++) {
        const p = this.randomPoint(isl, (h) => h > 0.4 && h < 1.8);
        if (p) this.spawn('crab', p);
      }
      for (let i = 0; i < (isl === 1 ? 7 : 5); i++) {
        const p = this.randomPoint(isl, (h) => h > 5 && h < 40);
        if (p) this.spawn('boar', p);
      }
    }
    void w;
  }

  randomPoint(isl: 1 | 2, test: (h: number) => boolean): THREE.Vector3 | null {
    const I = ISLANDS[isl - 1];
    const t = this.game.world.terrain;
    for (let k = 0; k < 200; k++) {
      const x = I.cx + (Math.random() * 2 - 1) * I.rx;
      const z = I.cz + (Math.random() * 2 - 1) * I.rz;
      const h = t.height(x, z);
      if (test(h) && !t.isInPond(x, z)) return new THREE.Vector3(x, h, z);
    }
    return null;
  }

  spawn(type: AnimalType, p: THREE.Vector3): Entity {
    const s = SPECS[type];
    const obj = M.mesh(geo(type));
    obj.position.copy(p);
    this.game.world.group.add(obj);
    const e = this.game.world.addEntity({
      id: `a_${type}_${this.n++}`, kind: 'animal', type, label: s.label, pos: p.clone(), rot: Math.random() * 6.28,
      radius: type === 'crab' ? 0 : 0.5, reach: type === 'crab' ? 0.4 : 0.7, object: obj, focusY: type === 'crab' ? 0.15 : 0.6,
      hp: s.hp, maxHp: s.hp,
      data: { state: 'wander', timer: 0, home: p.clone(), cooldown: 0, aggro: false, bites: 0, retreat: 0 },
    });
    this.list.push(e);
    return e;
  }

  despawn(e: Entity) {
    this.list = this.list.filter((a) => a !== e);
    this.game.world.removeEntity(e);
  }

  /** Player hit an animal. Returns true if it died. */
  hit(e: Entity, dmg: number): boolean {
    e.hp = (e.hp ?? 0) - dmg;
    e.data.aggro = true;
    e.data.hurtFlash = 0.15;
    if (e.type === 'boar') audio.play('grunt');
    if (e.type === 'dog') { audio.play('bark'); e.data.retreat = 2.5; }
    if (e.type === 'crab') e.data.state = 'flee';
    if (e.hp! <= 0) {
      const g = this.game;
      for (const [item, n] of SPECS[e.type as AnimalType].drops) g.give(item, n);
      g.flags.kills = (Number(g.flags.kills) || 0) + 1;
      this.despawn(e);
      // respawn later somewhere on the same island
      if (e.type !== 'dog') g.later(e.type === 'crab' ? 24 : 48, () => {
        const isl = g.world.terrain.islandAt(e.data.home.x, e.data.home.z) || 1;
        const p = this.randomPoint(isl as 1 | 2, e.type === 'crab' ? (h) => h > 0.4 && h < 1.8 : (h) => h > 5 && h < 40);
        if (p) this.spawn(e.type as AnimalType, p);
      });
      return true;
    }
    return false;
  }

  scare(seconds: number) {
    this.scaredUntil = this.game.clock + seconds;
    for (const a of this.list) if (a.type !== 'crab') { a.data.state = 'flee'; a.data.timer = seconds; }
  }

  hostileNear(p: THREE.Vector3, r: number) {
    return this.list.some((a) => (a.type === 'dog' || (a.type === 'boar' && a.data.aggro)) && a.pos.distanceTo(p) < r);
  }

  update(dt: number) {
    const g = this.game;
    const player = g.player.pos;
    const hour = g.hour;
    const night = hour >= 21 || hour < 5;
    const island = g.world.terrain.islandAt(player.x, player.z);

    // night predator pack
    const nightId = Math.floor((g.time - 5) / 24);
    const dogs = this.list.filter((a) => a.type === 'dog').length;
    const canSpawn = night && island !== 0 && g.player.mode !== 'raft';
    let spawnPack = false;
    if (canSpawn && (hour >= 21.5 || hour < 3) && this.pack.spawnedNight !== nightId) {
      this.pack.spawnedNight = nightId;
      spawnPack = true;
    } else if (canSpawn && g.flags.called && island === 2 && dogs === 0 && hour >= 1 && hour < 4 && g.flags.secondWave !== nightId) {
      g.flags.secondWave = nightId;
      spawnPack = true;
    }
    if (spawnPack) {
      const count = island === 2 && g.flags.called ? 3 : nightId <= 0 ? 2 : 2 + (Math.random() < 0.5 ? 1 : 0);
      const timid = nightId <= 0;
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const d = 55 + Math.random() * 20;
        const x = player.x + Math.cos(a) * d, z = player.z + Math.sin(a) * d;
        const h = g.world.terrain.height(x, z);
        if (h < 0.5) continue;
        const dog = this.spawn('dog', new THREE.Vector3(x, h, z));
        dog.data.state = 'hunt';
        dog.data.timid = timid;
      }
      audio.play('howl');
    }

    for (const a of [...this.list]) {
      const d = a.pos.distanceTo(player);
      if (a.type === 'dog' && !night) { this.despawn(a); continue; }
      if (d > 140) continue;
      this.think(a, dt, d, night);
      const obj = a.object!;
      obj.position.copy(a.pos);
      obj.rotation.y = a.rot;
      if (a.data.hurtFlash > 0) { a.data.hurtFlash -= dt; obj.position.y += 0.1; }
      g.world.hash.move(a);
    }
  }

  private think(a: Entity, dt: number, dist: number, night: boolean) {
    const g = this.game;
    const s = SPECS[a.type as AnimalType];
    const P = g.player.pos;
    const D = a.data;
    D.cooldown = Math.max(0, D.cooldown - dt);
    D.timer -= dt;
    let speed = 0;
    let dirX = Math.sin(a.rot), dirZ = Math.cos(a.rot);

    const fireSafe = (q: THREE.Vector3) => g.structures.fireNear(q, 7) || (g.heldTorchLit() && q.distanceTo(P) < 6);
    const scared = g.clock < this.scaredUntil;

    if (a.type === 'crab') {
      if (dist < 3.5) D.state = 'flee';
      if (D.state === 'flee') {
        dirX = a.pos.x - P.x; dirZ = a.pos.z - P.z;
        speed = s.run;
        if (dist > 8) D.state = 'wander';
      } else {
        if (D.timer <= 0) { D.timer = 2 + Math.random() * 4; a.rot += (Math.random() - 0.5) * 3; D.walk = Math.random() < 0.6; }
        speed = D.walk ? s.speed : 0;
      }
    } else if (a.type === 'boar') {
      if (night && !D.aggro) speed = 0; // sleeping
      else if (D.aggro && dist < 25 && !scared) {
        if (D.retreat > 0) { D.retreat -= dt; dirX = a.pos.x - P.x; dirZ = a.pos.z - P.z; speed = s.speed * 2; }
        else {
          dirX = P.x - a.pos.x; dirZ = P.z - a.pos.z; speed = s.run;
          if (dist < 1.4 && D.cooldown <= 0) {
            g.hurt(s.dmg, 'a wild boar');
            D.cooldown = 2.2; D.retreat = 1.6;
            audio.play('grunt');
          }
        }
      } else if (scared) {
        dirX = a.pos.x - P.x; dirZ = a.pos.z - P.z; speed = s.run;
      } else {
        if (dist < 5 && Math.random() < dt * 0.25) D.aggro = true; // gets annoyed if you crowd it
        if (D.timer <= 0) { D.timer = 3 + Math.random() * 6; a.rot += (Math.random() - 0.5) * 2.5; D.walk = Math.random() < 0.5; }
        speed = D.walk ? s.speed : 0;
        if (a.pos.distanceTo(D.home) > 30) { dirX = D.home.x - a.pos.x; dirZ = D.home.z - a.pos.z; speed = s.speed; }
        if (dist > 25) D.aggro = false;
      }
    } else if (a.type === 'dog') {
      if (scared || D.state === 'flee') {
        dirX = a.pos.x - P.x; dirZ = a.pos.z - P.z; speed = s.run;
        if (!scared && D.timer <= 0) D.state = 'hunt';
      } else if (D.retreat > 0) {
        D.retreat -= dt;
        dirX = a.pos.x - P.x; dirZ = a.pos.z - P.z; speed = s.run * 0.8;
      } else {
        const keepOff = D.timid ? 10 : fireSafe(P) ? 7.5 : 0;
        if (Math.random() < dt * 0.05) audio.play(dist < 20 ? 'bark' : 'howl');
        if (keepOff > 0 && dist < keepOff + 4) {
          // circle the light, growling
          const ang = Math.atan2(a.pos.z - P.z, a.pos.x - P.x) + dt * 0.5;
          const tx = P.x + Math.cos(ang) * (keepOff + 1.5), tz = P.z + Math.sin(ang) * (keepOff + 1.5);
          dirX = tx - a.pos.x; dirZ = tz - a.pos.z; speed = s.speed * 1.4;
          if (D.timid) { D.timidTime = (D.timidTime ?? 0) + dt; if (D.timidTime > 25) { D.state = 'flee'; D.timer = 30; } }
        } else {
          dirX = P.x - a.pos.x; dirZ = P.z - a.pos.z; speed = dist > 12 ? s.run * 0.75 : s.run;
          if (dist < 1.5 && D.cooldown <= 0 && g.player.mode !== 'raft') {
            g.hurt(s.dmg, 'feral dogs');
            D.cooldown = 1.8; D.bites++;
            audio.play('bark');
            if (D.bites % 2 === 0) D.retreat = 8;
          }
        }
      }
    }

    const len = Math.hypot(dirX, dirZ);
    if (len > 1e-4 && speed > 0) {
      dirX /= len; dirZ /= len;
      const targetRot = Math.atan2(dirX, dirZ);
      let dr = targetRot - a.rot;
      while (dr > Math.PI) dr -= Math.PI * 2;
      while (dr < -Math.PI) dr += Math.PI * 2;
      a.rot += dr * Math.min(1, dt * 6);
      const nx = a.pos.x + Math.sin(a.rot) * speed * dt;
      const nz = a.pos.z + Math.cos(a.rot) * speed * dt;
      const h = g.world.terrain.height(nx, nz);
      const minH = a.type === 'crab' ? 0.1 : 0.4;
      if (h > minH && !g.world.terrain.isInPond(nx, nz)) {
        a.pos.set(nx, h, nz);
      } else {
        a.rot += Math.PI * 0.6;
        D.timer = 0;
      }
      this.tmp.set(a.pos.x, 0, a.pos.z);
      // keep out of the player
      const px = a.pos.x - P.x, pz = a.pos.z - P.z;
      const pd = Math.hypot(px, pz);
      if (a.type !== 'crab' && pd < 0.9 && pd > 0.01) { a.pos.x = P.x + (px / pd) * 0.9; a.pos.z = P.z + (pz / pd) * 0.9; }
    }
  }
}
