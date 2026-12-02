import * as THREE from 'three';
import { ModelBuilder, LOWPOLY, mesh } from '../world/models';
import { audio } from '../audio/audio';
import type { Input } from '../core/input';

/** Playable crash intro: a short scripted flight that ends in the sea. */
export class Intro {
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  private cabin = new THREE.Group();
  private world = new THREE.Group();
  private ocean: THREE.Mesh;
  private fire: THREE.Group;
  private redLight: THREE.PointLight;
  private cabinLight: THREE.PointLight;
  t = 0;
  done = false;
  braced = 0;
  private yaw = 0;
  private pitch = 0;
  private skipHold = 0;
  private cues = new Set<string>();
  private ui = {
    root: document.getElementById('intro-ui')!,
    caption: document.getElementById('intro-caption')!,
    prompt: document.getElementById('intro-prompt')!,
  };

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(70, aspect, 0.05, 4000);
    this.scene.background = new THREE.Color(0xf2b27a);
    this.scene.fog = new THREE.Fog(0xf2b27a, 200, 2500);
    this.scene.add(new THREE.HemisphereLight(0xffe0c0, 0x445566, 1.2));
    const sun = new THREE.DirectionalLight(0xffc890, 1.8);
    sun.position.set(-50, 30, 100);
    this.scene.add(sun);

    // cabin: box walls with window gaps
    const b = new ModelBuilder();
    const len = 10, w = 2.4, h = 2.1;
    b.add(new THREE.BoxGeometry(w, 0.1, len), 0x4a4e55, [0, 0, 0]);
    b.add(new THREE.BoxGeometry(w, 0.1, len), 0xd8d4cc, [0, h, 0]);
    for (const side of [-1, 1]) {
      b.add(new THREE.BoxGeometry(0.1, 0.9, len), 0xe0dcd4, [side * w / 2, 0.45, 0]);
      b.add(new THREE.BoxGeometry(0.1, 0.6, len), 0xe0dcd4, [side * w / 2, h - 0.3, 0]);
      for (let i = 0; i < 9; i++) b.add(new THREE.BoxGeometry(0.1, 0.6, 0.65), 0xe0dcd4, [side * w / 2, 1.2, -len / 2 + 0.35 + i * 1.18]);
    }
    b.add(new THREE.BoxGeometry(w, h, 0.1), 0xc8c4bc, [0, h / 2, -len / 2]);
    b.add(new THREE.BoxGeometry(w, h, 0.1), 0xc8c4bc, [0, h / 2, len / 2]);
    b.add(new THREE.BoxGeometry(0.8, 1.9, 0.12), 0x6a6e75, [0, 0.95, -len / 2 + 0.08]);
    for (let r = 0; r < 6; r++) for (const s of [-0.7, 0.7]) {
      const z = -3.5 + r * 1.3;
      b.add(new THREE.BoxGeometry(0.6, 0.45, 0.55), 0x34507a, [s, 0.35, z]);
      b.add(new THREE.BoxGeometry(0.6, 0.8, 0.12), 0x34507a, [s, 0.85, z + 0.28]);
    }
    b.add(new THREE.BoxGeometry(0.45, 0.35, 0.3), 0x3a5a2a, [0.7, 0.75, 0.4]); // backpack on the next seat
    this.cabin.add(mesh(b.build(), LOWPOLY, false));
    // passengers (simple)
    const p = new ModelBuilder();
    for (const [x, z, c] of [[0.7, -2.2, 0x8a5a3a], [-0.7, -3.5, 0x5a7a9a], [0.7, -0.9, 0x9a8a4a]] as const) {
      p.add(new THREE.BoxGeometry(0.4, 0.55, 0.3), c, [x, 0.85, z]);
      p.add(new THREE.IcosahedronGeometry(0.15, 0), 0xd8b090, [x, 1.3, z]);
    }
    this.cabin.add(mesh(p.build(), LOWPOLY, false));

    // wing and engine outside the left window
    const wing = new ModelBuilder()
      .add(new THREE.BoxGeometry(8, 0.2, 2.2), 0xdfe2e5, [-5.2, 0.5, 0.5])
      .add(new THREE.CylinderGeometry(0.5, 0.5, 2.2, 8), 0x8d9196, [-3.5, 0.3, 0.3], [Math.PI / 2, 0, 0])
      .build();
    this.cabin.add(mesh(wing, LOWPOLY, false));
    this.fire = new THREE.Group();
    const fm = new THREE.MeshBasicMaterial({ color: 0xff6a1a });
    const sm = new THREE.MeshLambertMaterial({ color: 0x333333, transparent: true, opacity: 0.6 });
    for (let i = 0; i < 14; i++) {
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(0.25 + Math.random() * 0.3, 0), i < 7 ? fm : sm);
      m.userData.phase = Math.random();
      m.userData.smoke = i >= 7;
      this.fire.add(m);
    }
    this.fire.position.set(-3.5, 0.4, 1.4);
    this.fire.visible = false;
    this.cabin.add(this.fire);

    this.cabinLight = new THREE.PointLight(0xfff0dd, 6, 12);
    this.cabinLight.position.set(0, 1.9, 0);
    this.cabin.add(this.cabinLight);
    this.redLight = new THREE.PointLight(0xff2010, 0, 12);
    this.redLight.position.set(0, 1.9, -2);
    this.cabin.add(this.redLight);
    this.cabin.add(this.camera);
    this.camera.position.set(-0.7, 1.2, 0.42);
    this.scene.add(this.cabin);

    // outside world: ocean far below and a few clouds
    this.ocean = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000, 40, 40).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x2a7a9a, flatShading: true }));
    const pos = this.ocean.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) pos.setY(i, Math.random() * 4);
    this.ocean.geometry.computeVertexNormals();
    this.ocean.position.y = -900;
    this.world.add(this.ocean);
    const cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
    for (let i = 0; i < 40; i++) {
      const c = new THREE.Mesh(new THREE.IcosahedronGeometry(20 + Math.random() * 40, 0), cloudMat);
      c.position.set((Math.random() - 0.5) * 2000, -200 - Math.random() * 400, (Math.random() - 0.5) * 3000);
      c.scale.y = 0.4;
      c.userData.cloud = true;
      this.world.add(c);
    }
    const isl = new THREE.Mesh(new THREE.ConeGeometry(120, 40, 7), new THREE.MeshLambertMaterial({ color: 0x4f8a3a, flatShading: true }));
    isl.position.set(-500, -890, -1500);
    this.world.add(isl);
    this.scene.add(this.world);
  }

  start() {
    this.t = 0;
    this.done = false;
    this.braced = 0;
    this.ui.root.classList.remove('hidden');
    audio.loop('engine', 0.12);
    audio.loop('wind', 0.05);
  }

  private cue(id: string, at: number, fn: () => void) {
    if (this.t >= at && !this.cues.has(id)) { this.cues.add(id); fn(); }
  }

  private caption(text: string) {
    this.ui.caption.innerHTML = text;
  }

  update(dt: number, input: Input, fade: (v: number) => void): boolean {
    this.t += dt;
    const t = this.t;
    // look around from the seat
    this.yaw = THREE.MathUtils.clamp(this.yaw - input.mouseDX * 0.002, -1.9, 1.9);
    this.pitch = THREE.MathUtils.clamp(this.pitch - input.mouseDY * 0.002, -0.9, 0.8);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');

    // skip
    if (input.down('Escape')) this.skipHold += dt; else this.skipHold = 0;
    if (this.skipHold > 0.8) { this.finish(); return true; }

    this.cue('c0', 0.2, () => { fade(0); this.caption('Charter flight N-4417 · somewhere over the Pacific<br><small>Move the mouse to look around</small>'); });
    this.cue('c1', 5, () => this.caption('<b>Pilot:</b> Folks, about forty minutes to go. Bit of weather ahead, keep those belts on.'));
    this.cue('c2', 11, () => { this.caption(''); audio.play('impact'); this.fire.visible = true; audio.play('alarm'); });
    this.cue('c3', 12, () => this.caption('<b>Pilot:</b> We\'ve lost the left engine! Mayday, mayday...'));
    this.cue('c4', 15, () => { this.caption('<b>Pilot:</b> Brace! Brace! Brace!'); audio.play('alarm'); });
    this.cue('c5', 16, () => { this.ui.prompt.textContent = 'Hold SPACE to brace'; });
    this.cue('c6', 24, () => { this.ui.prompt.textContent = ''; audio.play('impact'); audio.loop('engine', 0); audio.loop('wind', 0); fade(1); this.caption(''); });
    this.cue('c7', 27, () => this.finish());

    if (t > 16 && t < 24 && input.down('Space')) this.braced += dt;

    // flight motion
    const dive = THREE.MathUtils.smoothstep(t, 11, 24);
    const shake = t > 11 ? 0.02 + dive * 0.06 : 0.003;
    this.cabin.rotation.set(-dive * 0.35 + (Math.random() - 0.5) * shake, 0, Math.sin(t * 0.8) * 0.03 + dive * 0.25 + (Math.random() - 0.5) * shake);
    this.cabin.position.set((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake, 0);
    this.ocean.position.y = -900 + dive * dive * 890;
    for (const c of this.world.children) {
      if (c.userData.cloud) {
        c.position.z += dt * 120;
        c.position.y += dt * dive * 60;
        if (c.position.z > 1500) c.position.z -= 3000;
      }
    }
    // fire flicker
    if (this.fire.visible) {
      this.fire.children.forEach((m, i) => {
        const ph = (m.userData.phase + t * (m.userData.smoke ? 0.5 : 1.8)) % 1;
        m.position.set(-ph * (m.userData.smoke ? 4 : 1.2) * 0.4, Math.sin(i) * 0.2 + ph * 0.6, ph * (m.userData.smoke ? 6 : 1.5));
        m.scale.setScalar(m.userData.smoke ? 0.5 + ph * 2 : 1 - ph * 0.8);
      });
    }
    // lights
    if (t > 11) {
      this.cabinLight.intensity = Math.random() < 0.15 ? 0 : 3;
      this.redLight.intensity = (Math.sin(t * 8) * 0.5 + 0.5) * 6;
    }
    this.scene.background = new THREE.Color(0xf2b27a).lerp(new THREE.Color(0x6a5a5a), dive);
    (this.scene.fog as THREE.Fog).color.copy(this.scene.background as THREE.Color);
    return this.done;
  }

  finish() {
    if (this.done) return;
    this.done = true;
    this.ui.root.classList.add('hidden');
    this.caption('');
    this.ui.prompt.textContent = '';
    audio.loop('engine', 0);
    audio.loop('wind', 0);
  }
}
