import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/noise';
import type { Ocean } from './water';

const skyVert = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww;
  }
`;
const skyFrag = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  uniform vec3 uSunDir;
  uniform vec3 uSunCol;
  uniform vec3 uMoonDir;
  uniform float uNight;
  varying vec3 vDir;
  float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 45.164))) * 43758.5453); }
  void main() {
    vec3 d = normalize(vDir);
    float h = clamp(d.y, -0.2, 1.0);
    vec3 col = mix(uHorizon, uTop, pow(max(h, 0.0), 0.6));
    if (d.y < 0.0) col = mix(uHorizon, uHorizon * 0.6, clamp(-d.y * 4.0, 0.0, 1.0));
    float s = max(dot(d, normalize(uSunDir)), 0.0);
    col += uSunCol * (pow(s, 900.0) * 6.0 + pow(s, 12.0) * 0.25);
    float m = max(dot(d, normalize(uMoonDir)), 0.0);
    col += vec3(0.85, 0.9, 1.0) * pow(m, 6000.0) * 1.6 * uNight;
    if (uNight > 0.01 && d.y > 0.0) {
      vec3 cell = floor(d * 220.0);
      float st = step(0.9965, hash(cell));
      col += vec3(st) * uNight * smoothstep(0.0, 0.3, d.y);
    }
    gl_FragColor = vec4(col, 1.0);
  }
`;

interface Palette { top: THREE.Color; horizon: THREE.Color; sun: THREE.Color; sunI: number; amb: THREE.Color; ambI: number }
const C = (h: number) => new THREE.Color(h);
const KEYS: [number, Palette][] = [
  [0, { top: C(0x030712), horizon: C(0x0b1630), sun: C(0x7a8fc0), sunI: 0.22, amb: C(0x2a3a60), ambI: 0.32 }],
  [5, { top: C(0x0a1430), horizon: C(0x283a66), sun: C(0x7a8fc0), sunI: 0.22, amb: C(0x2a3a60), ambI: 0.34 }],
  [6.2, { top: C(0x3d6aa8), horizon: C(0xf5a06a), sun: C(0xffb37a), sunI: 0.9, amb: C(0x8a7f9a), ambI: 0.5 }],
  [8, { top: C(0x3f8fd8), horizon: C(0xbfe0f5), sun: C(0xfff1d6), sunI: 1.6, amb: C(0xbcd4e6), ambI: 0.75 }],
  [17.5, { top: C(0x3f8fd8), horizon: C(0xbfe0f5), sun: C(0xfff1d6), sunI: 1.6, amb: C(0xbcd4e6), ambI: 0.75 }],
  [19.6, { top: C(0x35508f), horizon: C(0xf07a4a), sun: C(0xff8a50), sunI: 0.9, amb: C(0x8a6f8a), ambI: 0.5 }],
  [21, { top: C(0x0a1430), horizon: C(0x22305a), sun: C(0x7a8fc0), sunI: 0.22, amb: C(0x2a3a60), ambI: 0.33 }],
  [24, { top: C(0x030712), horizon: C(0x0b1630), sun: C(0x7a8fc0), sunI: 0.22, amb: C(0x2a3a60), ambI: 0.32 }],
];

function samplePalette(hour: number, out: Palette) {
  let i = 0;
  while (i < KEYS.length - 2 && hour >= KEYS[i + 1][0]) i++;
  const [h0, a] = KEYS[i];
  const [h1, b] = KEYS[i + 1];
  const t = clamp((hour - h0) / (h1 - h0), 0, 1);
  out.top.copy(a.top).lerp(b.top, t);
  out.horizon.copy(a.horizon).lerp(b.horizon, t);
  out.sun.copy(a.sun).lerp(b.sun, t);
  out.amb.copy(a.amb).lerp(b.amb, t);
  out.sunI = lerp(a.sunI, b.sunI, t);
  out.ambI = lerp(a.ambI, b.ambI, t);
}

export class SkySystem {
  dome: THREE.Mesh;
  sun = new THREE.DirectionalLight(0xffffff, 1.5);
  hemi = new THREE.HemisphereLight(0xbcd4e6, 0x4a5a3a, 0.7);
  fog: THREE.FogExp2;
  /** 0 = full day, 1 = full night */
  night = 0;
  sunDir = new THREE.Vector3();
  private pal: Palette = { top: new THREE.Color(), horizon: new THREE.Color(), sun: new THREE.Color(), sunI: 1, amb: new THREE.Color(), ambI: 1 };
  private uniforms = {
    uTop: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uSunDir: { value: new THREE.Vector3() },
    uSunCol: { value: new THREE.Color() },
    uMoonDir: { value: new THREE.Vector3() },
    uNight: { value: 0 },
  };

  constructor(scene: THREE.Scene) {
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(3000, 32, 16),
      new THREE.ShaderMaterial({ vertexShader: skyVert, fragmentShader: skyFrag, uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false }),
    );
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1;
    scene.add(this.dome);
    this.fog = new THREE.FogExp2(0xbfe0f5, 0.0016);
    scene.fog = this.fog;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera as THREE.OrthographicCamera;
    sc.left = -60; sc.right = 60; sc.top = 60; sc.bottom = -60; sc.near = 1; sc.far = 400;
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.4;
    scene.add(this.sun, this.sun.target, this.hemi);
  }

  update(hour: number, center: THREE.Vector3, ocean: Ocean, weather: { rain: number; storm: number }) {
    samplePalette(hour, this.pal);
    const p = this.pal;
    // Sun travels east to west between 06:00 and 20:00.
    const dayT = (hour - 6) / 14;
    const ang = dayT * Math.PI;
    this.sunDir.set(Math.cos(ang), Math.sin(ang), -0.35).normalize();
    const moonAng = ((hour + 24 - 20) % 24) / 10 * Math.PI;
    const moonDir = new THREE.Vector3(Math.cos(moonAng), Math.sin(moonAng), 0.3).normalize();
    const isDay = this.sunDir.y > -0.05;
    this.night = 1 - smoothstep(-0.12, 0.18, this.sunDir.y);

    const overcast = Math.max(weather.rain * 0.6, weather.storm * 0.85);
    const grey = new THREE.Color(0x6d7680).multiplyScalar(1 - this.night * 0.8);
    const top = p.top.clone().lerp(grey, overcast);
    const hor = p.horizon.clone().lerp(grey, overcast);
    this.uniforms.uTop.value.copy(top);
    this.uniforms.uHorizon.value.copy(hor);
    this.uniforms.uSunDir.value.copy(this.sunDir);
    this.uniforms.uSunCol.value.copy(p.sun).multiplyScalar(isDay ? 1 - overcast : 0);
    this.uniforms.uMoonDir.value.copy(moonDir);
    this.uniforms.uNight.value = this.night * (1 - overcast);
    this.dome.position.copy(center);

    const lightDir = isDay ? this.sunDir : moonDir;
    this.sun.position.copy(center).addScaledVector(lightDir, 200);
    this.sun.target.position.copy(center);
    this.sun.color.copy(p.sun);
    this.sun.intensity = p.sunI * (1 - overcast * 0.7);
    this.hemi.color.copy(p.amb);
    this.hemi.groundColor.copy(p.amb).multiplyScalar(0.45);
    this.hemi.intensity = p.ambI * (1 - overcast * 0.35) * 1.4;
    this.fog.color.copy(hor);
    this.fog.density = 0.0016 + overcast * 0.004 + this.night * 0.0025;

    const u = ocean.uniforms;
    u.uSunDir.value.copy(lightDir);
    u.uSunColor.value.copy(p.sun).multiplyScalar(this.sun.intensity * 0.7);
    u.uAmbient.value.copy(p.amb).multiplyScalar(this.hemi.intensity * 0.6);
    u.uFogColor.value.copy(hor);
    u.uFogDensity.value = this.fog.density;
    u.uStorm.value = weather.storm;
  }
}
