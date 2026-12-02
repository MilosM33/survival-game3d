import * as THREE from 'three';
import * as M from '../world/models';
import type { Game } from './game';
import { audio } from '../audio/audio';

export interface TowerSave { fuel: number; fuse: boolean; running: boolean; antenna: boolean; boxOpen: boolean }

type HeliState = 'none' | 'approach' | 'circling' | 'landing' | 'landed' | 'leaving' | 'departing';

export class Tower {
  fuel = 0;
  fuse = false;
  running = false;
  antenna = false;
  boxOpen = false;
  freq = 118.0;
  heli = new THREE.Group();
  private rotor: THREE.Mesh;
  private tailRotor: THREE.Mesh;
  heliState: HeliState = 'none';
  private heliT = 0;
  private heliAngle = 0;
  signalled = false;

  constructor(private game: Game) {
    this.heli.add(M.mesh(M.helicopter()));
    this.rotor = M.mesh(M.rotor(), M.LOWPOLY, false);
    this.rotor.position.y = 3.6;
    this.heli.add(this.rotor);
    this.tailRotor = M.mesh(M.rotor(2), M.LOWPOLY, false);
    this.tailRotor.position.set(0.2, 3.0, -8.0);
    this.tailRotor.rotation.z = Math.PI / 2;
    this.heli.add(this.tailRotor);
    this.heli.visible = false;
    game.world.group.add(this.heli);
  }

  get powered() {
    return this.running && this.fuel > 0;
  }

  // ---------------- interactions ----------------

  generatorPrompt(): string {
    if (this.running) return 'Generator running';
    if (this.fuel < 2) return this.game.inv.count('jerrycan') ? `<b>E</b> Pour diesel (${this.fuel}/2)` : `Generator: needs diesel (${this.fuel}/2)`;
    if (!this.fuse) return this.game.inv.count('fuse') ? '<b>E</b> Insert fuse' : 'Generator: fuse missing';
    return '<b>E</b> Start generator';
  }

  useGenerator() {
    const g = this.game;
    if (this.running) return;
    if (this.fuel < 2) {
      if (g.inv.remove('jerrycan', 1)) { this.fuel++; audio.play('drink'); g.feed(`Diesel ${this.fuel}/2`); }
      else { g.toast('The tank is dry. There should be diesel somewhere on the island.'); audio.play('deny'); }
      return;
    }
    if (!this.fuse) {
      if (g.inv.remove('fuse', 1)) { this.fuse = true; audio.play('clang'); g.feed('Fuse installed'); }
      else { g.toast('The fuse slot is empty.'); audio.play('deny'); }
      return;
    }
    this.running = true;
    audio.play('gen_start');
    g.toast('The generator coughs and roars to life. Lights flicker on.');
    g.save();
  }

  fuseBoxPrompt() {
    if (this.boxOpen) return 'Fuse box (empty)';
    return this.game.inv.count('cave_key') ? '<b>E</b> Unlock fuse box' : 'Fuse box: locked';
  }

  useFuseBox() {
    const g = this.game;
    if (this.boxOpen) return;
    if (!g.inv.count('cave_key')) { g.toast('Locked. The research log mentioned who had the key.'); audio.play('deny'); return; }
    this.boxOpen = true;
    g.give('fuse', 1);
    audio.play('clang');
  }

  antennaPrompt() {
    if (this.antenna) return 'Antenna cable spliced';
    return '<b>E</b> Splice the antenna cable (2 rope, 2 scrap)';
  }

  useAntenna() {
    const g = this.game;
    if (this.antenna) return;
    if (!g.inv.consume({ rope: 2, scrap: 2 })) { g.toast('You need 2 rope and 2 metal scrap to splice the cable.'); audio.play('deny'); return; }
    this.antenna = true;
    audio.play('build');
    g.toast('Antenna cable spliced.');
    g.save();
  }

  // ---------------- radio ----------------

  radioStatus(): string {
    const lines = [
      `Power: ${this.powered ? 'ON' : 'OFF (start the generator)'}`,
      `Antenna: ${this.antenna ? 'OK' : 'no signal (cable damaged at the top of the mast)'}`,
    ];
    if (this.game.flags.called) lines.push('Rescue is on its way. Mark the helipad with a signal fire before dawn.');
    return lines.join('\n');
  }

  async transmit(log: (s: string) => void): Promise<void> {
    const g = this.game;
    if (!this.powered) { log('The set is dead. No power.'); audio.play('deny'); return; }
    audio.loop('static', 0.08);
    if (!this.antenna) { log('*hiss* Only static. The antenna must be broken.'); setTimeout(() => audio.loop('static', 0), 1500); return; }
    const f = Math.round(this.freq * 10) / 10;
    if (g.flags.called) { log('Coast Guard: "We have your position. Helicopter launches at first light. Hang in there."'); setTimeout(() => audio.loop('static', 0), 1500); return; }
    if (Math.abs(f - 121.5) > 0.05) {
      log(`You: "Mayday, mayday, mayday..." on ${f.toFixed(1)} MHz\n*static* No answer.`);
      g.flags.wrongFreq = (Number(g.flags.wrongFreq) || 0) + 1;
      if (Number(g.flags.wrongFreq) >= 3 && !g.inv.count('freq_note')) log('(The operator log said emergency calls go on the frequency printed on every pilot\'s card.)');
      setTimeout(() => audio.loop('static', 0), 1500);
      return;
    }
    const script: [string, string, number][] = [
      ['You', 'Mayday, mayday, mayday. Plane crash survivor on the island with the radio tower. Does anyone copy?', 3500],
      ['Coast Guard', '*crackle* ...station calling on guard, this is Coast Guard Sector. We copy. Say again your condition?', 4000],
      ['You', 'One survivor. Our charter went down near the small island a few days ago. I sailed a raft over to the tower.', 4000],
      ['Coast Guard', 'Understood. Hold on. We have a helicopter at the mainland base. It will launch at first light and be overhead at 06:00.', 4500],
      ['Coast Guard', 'Mark the helipad by the tower with a large fire so the crew can see you. If you have a flare, fire it when you hear the rotor.', 4500],
      ['You', 'Copy. Signal fire on the helipad, 06:00. Thank you.', 3000],
    ];
    g.busy = true;
    for (const [who, text, ms] of script) {
      log(`${who}: "${text}"`);
      g.subtitle(`<b>${who}:</b> ${text}`, ms);
      audio.play('radio_beep');
      await new Promise((r) => setTimeout(r, ms));
    }
    audio.loop('static', 0);
    g.busy = false;
    g.flags.called = true;
    const day = Math.floor(g.time / 24);
    g.flags.heliAt = g.time < day * 24 + 5.5 ? day * 24 + 6 : (day + 1) * 24 + 6;
    g.save();
  }

  // ---------------- helicopter ----------------

  private padPos() {
    return this.game.world.layout.helipad;
  }

  signalFireLit(): boolean {
    const pad = this.padPos();
    return this.game.structures.list.some((s) => s.type === 'signal_fire' && this.game.structures.isFire(s) && s.pos.distanceTo(pad) < 28);
  }

  /** Flare fired: counts as a signal when the helicopter is around. */
  flare() {
    if (this.heliState === 'approach' || this.heliState === 'circling') {
      this.signalled = true;
      this.game.toast('The helicopter banks toward your flare!');
    }
  }

  update(dt: number) {
    const g = this.game;
    audio.loop('generator', this.powered && g.player.pos.distanceTo(g.world.layout.generator) < 60 ? 0.05 * Math.max(0, 1 - g.player.pos.distanceTo(g.world.layout.generator) / 60) : 0);
    // the tower beacon blinks once the generator is running (and faintly before, as a story hint)
    const lamp = g.world.towerLamp;
    const blink = Math.sin(g.clock * 3) > 0.6;
    lamp.visible = this.powered ? blink : blink && g.sky.night > 0.5;

    const heliAt = Number(g.flags.heliAt ?? 0);
    const pad = this.padPos();
    const S = this.heliState;
    if (S === 'none' && g.flags.called && g.time >= heliAt - 0.8 && g.time < heliAt + 4) {
      this.heliState = 'approach';
      this.heliT = 0;
      this.signalled = false;
      this.heli.visible = true;
      this.heli.position.set(pad.x - 1400, pad.y + 80, pad.z - 900);
      g.toast('You hear a distant thump... a helicopter!');
    }
    if (this.heliState === 'none') { audio.loop('rotor', 0); return; }

    this.rotor.rotation.y += dt * 30;
    this.tailRotor.rotation.x += dt * 40;
    const dist = this.heli.position.distanceTo(g.player.pos);
    audio.loop('rotor', Math.min(0.6, 60 / Math.max(dist, 30)));
    const hoverY = pad.y + 40;
    const toPad = new THREE.Vector3(pad.x - this.heli.position.x, 0, pad.z - this.heli.position.z);

    switch (this.heliState) {
      case 'approach': {
        const d = toPad.length();
        toPad.normalize();
        this.heli.position.addScaledVector(toPad, Math.min(d, 38 * dt));
        this.heli.position.y += (hoverY - this.heli.position.y) * Math.min(1, dt * 0.5);
        this.heli.rotation.y = Math.atan2(toPad.x, toPad.z);
        if (d < 40) { this.heliState = 'circling'; this.heliT = 0; this.heliAngle = Math.atan2(this.heli.position.z - pad.z, this.heli.position.x - pad.x); }
        break;
      }
      case 'circling': {
        this.heliT += dt;
        this.heliAngle += dt * 0.35;
        const x = pad.x + Math.cos(this.heliAngle) * 35, z = pad.z + Math.sin(this.heliAngle) * 35;
        this.heli.position.set(x, hoverY + Math.sin(g.clock) * 1.5, z);
        this.heli.rotation.y = Math.atan2(-Math.sin(this.heliAngle), Math.cos(this.heliAngle)) + Math.PI;
        if (this.signalFireLit() || this.signalled) {
          this.heliState = 'landing';
          this.heliT = 0;
          g.subtitle('<b>Pilot:</b> We see your fire! Setting down on the pad.', 4000);
        } else if (this.heliT > 180) {
          this.heliState = 'leaving';
          g.flags.heliAt = heliAt + 24;
          g.subtitle('<b>Pilot:</b> No landing zone marked. Returning to base, we will try again tomorrow at first light.', 6000);
        } else if (this.heliT > 5 && !g.flags.heliHint) {
          g.flags.heliHint = true;
          g.subtitle('<b>Pilot:</b> We are over the island. Show us where to land!', 4000);
        }
        break;
      }
      case 'landing': {
        this.heliT += dt;
        const target = new THREE.Vector3(pad.x, pad.y + 0.2, pad.z);
        this.heli.position.lerp(target, Math.min(1, dt * 0.35));
        this.heli.rotation.y += (0 - this.heli.rotation.y) * Math.min(1, dt);
        if (this.heli.position.distanceTo(target) < 0.6) {
          this.heliState = 'landed';
          g.flags.heliLanded = true;
          g.subtitle('<b>Crew:</b> Come on, get in! We have you!', 5000);
        }
        break;
      }
      case 'landed': {
        // board by walking to the door
        const door = this.heli.position.clone().add(new THREE.Vector3(1.6, 0, 0.5));
        if (g.player.pos.distanceTo(door) < 3.2 && g.player.mode === 'walk') {
          this.heliState = 'departing';
          this.heliT = 0;
          g.beginEnding();
        }
        break;
      }
      case 'departing': {
        this.heliT += dt;
        if (this.heliT > 2) {
          this.heli.position.y += dt * Math.min(8, (this.heliT - 2) * 3);
          this.heli.position.x += dt * Math.max(0, this.heliT - 5) * 4;
          this.heli.rotation.z = Math.min(0.15, (this.heliT - 5) * 0.03);
        }
        break;
      }
      case 'leaving': {
        this.heli.position.x -= dt * 38;
        this.heli.position.y += dt * 4;
        if (this.heli.position.distanceTo(pad) > 1500) { this.heliState = 'none'; this.heli.visible = false; }
        break;
      }
    }
  }

  toJSON(): TowerSave {
    return { fuel: this.fuel, fuse: this.fuse, running: this.running, antenna: this.antenna, boxOpen: this.boxOpen };
  }

  load(s: TowerSave) {
    Object.assign(this, s);
  }
}
