import * as THREE from 'three';
import * as M from '../world/models';
import { RAFT_STAGES } from './items';
import { ISLANDS } from '../world/terrain';
import { waveHeight } from '../world/water';
import type { Game } from './game';
import type { Entity } from '../world/entities';
import { audio } from '../audio/audio';
import { clamp } from '../core/noise';

export interface RaftSave { stage: number; at: 'site' | 'moored'; x: number; z: number; rot: number; hp: number }

const MAX_HP = 200;

export class Raft {
  stage = 0;
  at: 'site' | 'moored' | 'sea' = 'site';
  pos = new THREE.Vector3();
  rot = 0;
  hp = MAX_HP;
  sailUp = false;
  speed = 0;
  group = new THREE.Group();
  private body: THREE.Mesh | null = null;
  private sail: THREE.Mesh;
  entity: Entity;
  private shark: THREE.Mesh;
  private sharkState = { active: false, angle: 0, timer: 70, fleeUntil: 0, ramming: false, ramT: 0 };
  private squallDone = false;
  sailed = 0;

  constructor(private game: Game) {
    const L = game.world.layout;
    this.pos.copy(L.raftSite);
    this.rot = L.raftRot;
    this.sail = M.mesh(M.sailMesh(), M.LOWPOLY_DS);
    this.group.add(this.sail);
    game.world.group.add(this.group);
    this.entity = game.world.addEntity({ id: 'raft', kind: 'special', type: 'raft', label: 'Raft', pos: this.pos.clone(), rot: 0, radius: 0, reach: 2.2, focusY: 0.8, object: this.group, data: {} });
    this.shark = M.mesh(M.shark(), M.LOWPOLY, false);
    this.shark.visible = false;
    game.world.group.add(this.shark);
    this.rebuild();
  }

  rebuild() {
    if (this.body) this.group.remove(this.body);
    this.body = null;
    if (this.stage > 0) {
      this.body = M.mesh(M.raftStage(this.stage));
      this.group.add(this.body);
    }
    this.sail.visible = this.stage >= 4;
    this.syncTransform(0);
  }

  get launchable() {
    return this.stage >= RAFT_STAGES.length;
  }

  buildStage(): boolean {
    const g = this.game;
    if (this.stage >= RAFT_STAGES.length) return false;
    const st = RAFT_STAGES[this.stage];
    if (!g.inv.consume(st.needs)) return false;
    this.stage++;
    audio.play('build');
    g.toast(`${st.name} built (${this.stage}/${RAFT_STAGES.length})`);
    this.rebuild();
    g.save();
    return true;
  }

  board() {
    const g = this.game;
    if (!this.launchable) return;
    if (!g.inv.count('paddle')) { g.toast('You need a paddle to steer the raft.'); audio.play('deny'); return; }
    this.at = 'sea';
    g.player.mode = 'raft';
    g.closeAllPanels();
    g.flags.launched = true;
    g.toast('Cast off! W/S paddle, A/D steer, Space raises the sail.');
    audio.play('splash');
  }

  disembark(force = false) {
    const g = this.game;
    const t = g.world.terrain;
    const f = new THREE.Vector3(Math.sin(this.rot), 0, Math.cos(this.rot));
    // find land in front or behind
    let target: THREE.Vector3 | null = null;
    for (const dir of [1, -1]) for (let d = 2; d < 8; d += 1) {
      const p = this.pos.clone().addScaledVector(f, d * dir);
      if (t.height(p.x, p.z) > -0.8) { target = p; break; }
    }
    if (!target && !force) { g.toast('Too far from shore to step off.'); audio.play('deny'); return false; }
    if (!target) target = this.pos.clone().add(new THREE.Vector3(1.5, 0, 0));
    this.at = 'moored';
    this.sailUp = false;
    g.weather.stormTarget = 0;
    this.speed = 0;
    g.player.teleport(target, g.player.yaw);
    g.save();
    return true;
  }

  private distanceToShores() {
    const L = this.game.world.layout;
    return { home: this.pos.distanceTo(L.raftSite), away: this.pos.distanceTo(L.landing) };
  }

  windDir() {
    const h = this.game.hour;
    const toIsl2 = new THREE.Vector3(ISLANDS[1].cx - ISLANDS[0].cx, 0, ISLANDS[1].cz - ISLANDS[0].cz).normalize();
    const favourable = h >= 8 && h < 16;
    return { dir: favourable ? toIsl2 : toIsl2.clone().negate(), strength: favourable ? 3.6 : 2.4, favourable };
  }

  update(dt: number) {
    const g = this.game;
    if (this.at !== 'sea') {
      this.syncTransform(g.clock);
      this.shark.visible = false;
      return;
    }
    const input = g.input;
    const enabled = !g.uiOpen();
    let paddle = 0;
    if (enabled) {
      if (input.down('KeyW') && g.stats.stamina > 1) paddle = 1;
      if (input.down('KeyS') && g.stats.stamina > 1) paddle = -0.6;
      if (input.down('KeyA')) this.rot += 0.55 * dt;
      if (input.down('KeyD')) this.rot -= 0.55 * dt;
      if (input.hit('Space') && this.stage >= 4) { this.sailUp = !this.sailUp; audio.play('ui'); }
      if (input.hit('KeyR')) this.repair();
      if (input.hit('KeyE')) { if (this.disembark()) return; }
    }
    if (paddle !== 0) g.stats.tickStamina(dt, 'swim', false);
    else g.stats.tickStamina(dt, 'idle', false);

    const f = new THREE.Vector3(Math.sin(this.rot), 0, Math.cos(this.rot));
    const w = this.windDir();
    const sailPush = this.sailUp ? f.dot(w.dir) * w.strength : 0;
    const target = paddle * 1.6 + sailPush;
    this.speed += (target - this.speed) * Math.min(1, dt * 0.6);
    const move = f.clone().multiplyScalar(this.speed).addScaledVector(w.dir, 0.25 + g.weather.storm * 0.6);
    const next = this.pos.clone().addScaledVector(move, dt);
    const ground = g.world.terrain.height(next.x, next.z);
    if (ground > -0.7) {
      // grounded on a beach
      this.speed = 0;
      if (!g.flags.groundedHint) { g.flags.groundedHint = true; g.toast('The raft runs aground. Press E to step ashore.'); }
    } else {
      this.sailed += next.distanceTo(this.pos);
      this.pos.copy(next);
    }

    // squall at mid crossing
    const d = this.distanceToShores();
    const total = d.home + d.away;
    const progress = d.home / total;
    if (!this.squallDone && progress > 0.4) { g.weather.stormTarget = 1; this.squallDone = true; g.flags.squallAt = g.clock; g.toast('A squall is rolling in! Keep paddling.'); }
    if (g.weather.stormTarget > 0 && (progress > 0.68 || g.clock - Number(g.flags.squallAt ?? 0) > 70)) g.weather.stormTarget = 0;
    if (g.weather.storm > 0.4) this.damage(dt * 1.3 * g.weather.storm, false);

    this.updateShark(dt, d.home > 140 && d.away > 140);
    this.syncTransform(g.clock);

    // keep the player standing on the deck
    const deck = this.pos.clone().add(new THREE.Vector3(0, this.group.position.y - this.pos.y + 0.85, 0));
    g.player.pos.copy(deck).addScaledVector(f, -1.7);
    g.player.look(input);
    g.player.applyCamera(dt);
  }

  repair() {
    const g = this.game;
    if (this.hp >= MAX_HP) return;
    if (g.inv.remove('log', 1)) { this.hp = Math.min(MAX_HP, this.hp + 40); audio.play('build'); g.feed('Raft repaired +40'); }
    else if (g.inv.remove('plank', 1)) { this.hp = Math.min(MAX_HP, this.hp + 25); audio.play('build'); g.feed('Raft repaired +25'); }
    else { g.toast('You need a log or a plank to repair the raft.'); audio.play('deny'); }
  }

  damage(n: number, shake = true) {
    const g = this.game;
    this.hp -= n;
    if (shake) { g.player.shake = 0.5; audio.play('crack'); }
    if (this.hp <= 0) {
      this.hp = MAX_HP;
      this.stage = 1;
      this.at = 'site';
      this.pos.copy(g.world.layout.raftSite);
      this.rot = g.world.layout.raftRot;
      this.sailUp = false;
      this.speed = 0;
      g.weather.stormTarget = 0;
      this.squallDone = false;
      g.player.mode = 'walk';
      g.player.pos.y -= 1;
      this.rebuild();
      g.toast('The raft broke apart! Swim for shore. The slipway at Raft Beach is still there.');
      audio.play('splash');
    }
  }

  private updateShark(dt: number, inOpenWater: boolean) {
    const g = this.game;
    const S = this.sharkState;
    if (!inOpenWater) { if (S.active) { S.active = false; this.shark.visible = false; } return; }
    if (!S.active) { S.active = true; S.angle = Math.random() * 6.28; S.timer = 25; g.toast('A fin breaks the surface...'); audio.play('shark'); }
    const fleeing = g.clock < S.fleeUntil;
    S.timer -= dt;
    let r = fleeing ? 40 : 9;
    if (S.ramming) {
      S.ramT += dt;
      r = Math.max(1.5, 9 - S.ramT * 7);
      if (S.ramT > 1.1) {
        S.ramming = false; S.timer = 60 + Math.random() * 30;
        this.damage(20);
        g.toast('The shark rams the raft!');
      }
    } else if (!fleeing && S.timer <= 0) { S.ramming = true; S.ramT = 0; audio.play('shark'); }
    S.angle += dt * (S.ramming ? 0.2 : 0.45);
    const x = this.pos.x + Math.cos(S.angle) * r, z = this.pos.z + Math.sin(S.angle) * r;
    this.shark.visible = true;
    this.shark.position.set(x, -0.45 + waveHeight(x, z, g.clock, g.weather.storm) * 0.6, z);
    this.shark.rotation.y = Math.atan2(-Math.sin(S.angle), Math.cos(S.angle)) + (S.ramming ? Math.PI / 2 : 0);
  }

  /** Player attacks with a held weapon while on the raft. */
  tryHitShark(reach: number): boolean {
    const S = this.sharkState;
    if (!this.shark.visible) return false;
    if (this.shark.position.distanceTo(this.pos) > reach + 4) return false;
    S.fleeUntil = this.game.clock + 60;
    S.ramming = false;
    S.timer = 70;
    this.game.toast('You jab the shark. It turns away... for now.');
    audio.play('hit');
    return true;
  }

  private syncTransform(t: number) {
    const st = this.game.weather?.storm ?? 0;
    const wy = this.at === 'site' ? 0 : waveHeight(this.pos.x, this.pos.z, t, st);
    const baseY = this.at === 'site' ? this.pos.y : Math.max(wy - 0.55, this.game.world.terrain.height(this.pos.x, this.pos.z) - 0.3);
    this.group.position.set(this.pos.x, baseY, this.pos.z);
    if (this.at !== 'site') {
      const dx = waveHeight(this.pos.x + 1.5, this.pos.z, t, st) - waveHeight(this.pos.x - 1.5, this.pos.z, t, st);
      const dz = waveHeight(this.pos.x, this.pos.z + 2, t, st) - waveHeight(this.pos.x, this.pos.z - 2, t, st);
      this.group.rotation.set(clamp(dz * 0.25, -0.2, 0.2), this.rot, clamp(-dx * 0.3, -0.2, 0.2), 'YXZ');
    } else this.group.rotation.set(0, this.rot, 0);
    const sailScale = this.sailUp ? 1 : 0.25;
    this.sail.scale.set(1, sailScale, 1);
    this.sail.position.y = this.sailUp ? 0 : 4.4;
    this.entity.pos.copy(this.pos);
    this.game.world.hash.move(this.entity);
  }

  hudInfo() {
    const d = this.distanceToShores();
    const w = this.windDir();
    return { hp: this.hp / MAX_HP, wind: w, dist: Math.round(Math.min(d.away, 9999)), sail: this.sailUp };
  }

  toJSON(): RaftSave {
    return { stage: this.stage, at: this.at === 'sea' ? 'moored' : this.at, x: this.pos.x, z: this.pos.z, rot: this.rot, hp: this.hp };
  }

  load(s: RaftSave) {
    this.stage = s.stage;
    this.at = s.at;
    this.pos.set(s.x, this.game.world.layout.raftSite.y, s.z);
    this.rot = s.rot;
    this.hp = s.hp;
    this.rebuild();
  }
}
