import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/noise';
import type { Ocean } from './water';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../core/noise';
import { WIND } from './models';

const CLOUD_R = 2100;
const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _ground = new THREE.Color(0x8a9a5a);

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
  uniform float uTime;
  varying vec3 vDir;
  float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 45.164))) * 43758.5453); }
  void main() {
    vec3 d = normalize(vDir);
    float h = clamp(d.y, 0.0, 1.0);
    // three-stop gradient: hazy horizon band, mid sky, deep zenith
    vec3 mid = mix(uHorizon, uTop, 0.62);
    vec3 col = mix(uHorizon, mid, smoothstep(0.0, 0.22, h));
    col = mix(col, uTop * 0.82, smoothstep(0.18, 0.95, h));
    if (d.y < 0.0) col = mix(uHorizon, uHorizon * 0.6, clamp(-d.y * 4.0, 0.0, 1.0));
    vec3 sd = normalize(uSunDir);
    float s = max(dot(d, sd), 0.0);
    // warm scattering around the sun, strongest near the horizon
    float low = 1.0 - clamp(sd.y * 2.2, 0.0, 1.0);
    col += uSunCol * pow(s, 6.0) * (0.12 + 0.3 * low) * (1.0 - h * 0.6);
    col += uSunCol * (smoothstep(0.99955, 0.9997, s) * 9.0 + pow(s, 220.0) * 0.9);
    float m = max(dot(d, normalize(uMoonDir)), 0.0);
    col += vec3(0.85, 0.9, 1.0) * (smoothstep(0.9996, 0.9998, m) * 2.2 + pow(m, 300.0) * 0.25) * uNight;
    if (uNight > 0.01 && d.y > 0.0) {
      vec3 cell = floor(d * 240.0);
      float rnd = hash(cell);
      float st = step(0.9962, rnd);
      float tw = 0.65 + 0.35 * sin(uTime * (1.5 + rnd * 40.0) + rnd * 100.0);
      vec3 tint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.92, 0.8), fract(rnd * 77.0));
      col += tint * st * tw * 1.6 * uNight * smoothstep(0.0, 0.3, d.y);
    }
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

interface Palette { top: THREE.Color; horizon: THREE.Color; sun: THREE.Color; sunI: number; amb: THREE.Color; ambI: number }
const C = (h: number) => new THREE.Color(h);
const KEYS: [number, Palette][] = [
  [0, { top: C(0x030712), horizon: C(0x0b1630), sun: C(0x7a8fc0), sunI: 0.22, amb: C(0x2a3a60), ambI: 0.32 }],
  [5, { top: C(0x0a1430), horizon: C(0x283a66), sun: C(0x7a8fc0), sunI: 0.22, amb: C(0x2a3a60), ambI: 0.34 }],
  [6.2, { top: C(0x3d6aa8), horizon: C(0xf5a06a), sun: C(0xffb37a), sunI: 0.9, amb: C(0x9a8fa8), ambI: 0.66 }],
  [8, { top: C(0x2f7fd2), horizon: C(0xa6d3f2), sun: C(0xfff1d6), sunI: 1.6, amb: C(0xbcd4e6), ambI: 0.75 }],
  [17.5, { top: C(0x2f7fd2), horizon: C(0xa6d3f2), sun: C(0xfff1d6), sunI: 1.6, amb: C(0xbcd4e6), ambI: 0.75 }],
  [19.6, { top: C(0x35508f), horizon: C(0xf07a4a), sun: C(0xff8a50), sunI: 0.9, amb: C(0x9a809a), ambI: 0.66 }],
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
    uTime: { value: 0 },
  };
  clouds: THREE.InstancedMesh;
  private cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, fog: false });
  private cloudPos: { x: number; y: number; z: number; s: number; r: number; sy: number }[] = [];
  private clock = 0;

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

    // Clouds: one lumpy geometry, instanced and drifting with the wind.
    const rnd = mulberry32(77);
    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 7; i++) {
      const g = new THREE.IcosahedronGeometry(0.55 + rnd() * 0.5, 3);
      const cp = g.attributes.position;
      for (let k = 0; k < cp.count; k++) {
        const x = cp.getX(k), y = cp.getY(k), z = cp.getZ(k);
        // billowy lumps; position-based so the sphere stays closed
        const f = 1 + 0.16 * (Math.sin(x * 5.1 + i) + Math.sin(y * 6.3 + i * 2.0) + Math.sin(z * 5.7 - i)) / 3 + 0.07 * Math.sin((x + y + z) * 11.0 + i);
        cp.setXYZ(k, x * f, y * f, z * f);
      }
      g.scale(1.25, 0.75 + rnd() * 0.3, 1);
      g.translate((i - 3) * 0.55 + (rnd() - 0.5) * 0.3, (rnd() - 0.3) * 0.25, (rnd() - 0.5) * 0.9);
      parts.push(g);
    }
    const cg = toCreasedNormals(mergeGeometries(parts, false)!, 1.2);
    const N = 40;
    this.clouds = new THREE.InstancedMesh(cg, this.cloudMat, N);
    this.clouds.frustumCulled = false;
    this.clouds.renderOrder = -0.5;
    for (let i = 0; i < N; i++) {
      this.cloudPos.push({ x: (rnd() * 2 - 1) * CLOUD_R, z: (rnd() * 2 - 1) * CLOUD_R, y: 260 + rnd() * 200, s: 40 + rnd() * 60, r: rnd() * 6.28, sy: 1.0 + rnd() * 0.6 });
    }
    scene.add(this.clouds);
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
    const sunI = p.sunI * (1 - overcast * 0.7);
    this.sun.intensity = sunI * 2.1;
    this.hemi.color.copy(p.amb);
    this.hemi.groundColor.copy(p.amb).multiplyScalar(0.62).lerp(_ground, 0.25 * (1 - this.night));
    const ambI = p.ambI * (1 - overcast * 0.35) * 1.4;
    this.hemi.intensity = ambI * lerp(2.3, 1.5, this.night);
    this.fog.color.copy(hor);
    this.fog.density = 0.00075 + overcast * 0.004 + this.night * 0.0013;

    // clouds drift east and wrap around the camera
    const dt = Math.min(0.1, Math.max(0, performance.now() / 1000 - this.clock));
    this.clock = performance.now() / 1000;
    this.uniforms.uTime.value = this.clock;
    WIND.uWindTime.value += dt * (1 + weather.storm * 1.5);
    WIND.uWindStr.value = 1 + weather.storm * 2.2 + weather.rain * 0.5;
    const speed = 2.5 + weather.storm * 14;
    const wrap = (v: number, c: number) => c + ((((v - c + CLOUD_R) % (2 * CLOUD_R)) + 2 * CLOUD_R) % (2 * CLOUD_R)) - CLOUD_R;
    const grow = 1 + overcast * 0.9;
    for (let i = 0; i < this.cloudPos.length; i++) {
      const c = this.cloudPos[i];
      c.x = wrap(c.x + speed * dt, center.x);
      c.z = wrap(c.z, center.z);
      // shrink towards the wrap edge so clouds never pop in or out
      const edge = Math.max(Math.abs(c.x - center.x), Math.abs(c.z - center.z)) / CLOUD_R;
      const k = c.s * grow * (1 - smoothstep(0.82, 1, edge));
      _q.setFromAxisAngle(_up, c.r);
      _m4.compose(new THREE.Vector3(c.x, c.y - overcast * 60, c.z), _q, new THREE.Vector3(k, k * 0.55 * c.sy, k));
      this.clouds.setMatrixAt(i, _m4);
    }
    this.clouds.instanceMatrix.needsUpdate = true;
    this.cloudMat.color.setRGB(1, 1, 1).lerp(grey, overcast * 0.85).lerp(hor, 0.18);
    // a little self-light so the undersides are not black at dusk and at night
    this.cloudMat.emissive.copy(hor).multiplyScalar(0.55 * (1 - this.night) + 0.12);

    const u = ocean.uniforms;
    u.uSunDir.value.copy(lightDir);
    u.uSunColor.value.copy(p.sun).multiplyScalar(sunI * 0.7);
    u.uAmbient.value.copy(p.amb).multiplyScalar(ambI * 0.6);
    u.uSkyTop.value.copy(top);
    u.uSkyHorizon.value.copy(hor);
    u.uFogColor.value.copy(hor);
    u.uFogDensity.value = this.fog.density;
    u.uStorm.value = weather.storm;
  }
}
