import * as THREE from 'three';

// Gerstner-free, cheap sum-of-sines waves. The same function runs on the CPU
// (raft bobbing, swimming) and in the vertex shader so they always agree.
export function waveHeight(x: number, z: number, t: number, storm = 0): number {
  const a = 0.22 + storm * 0.6;
  return (
    Math.sin(x * 0.05 + t * 0.9) * a +
    Math.sin(z * 0.07 + t * 1.2 + x * 0.02) * a * 0.8 +
    Math.sin((x + z) * 0.11 + t * 1.7) * a * 0.35
  );
}

const WAVE_GLSL = /* glsl */ `
  float waveH(vec2 p, float t) {
    float a = 0.22 + uStorm * 0.6;
    return sin(p.x * 0.05 + t * 0.9) * a
      + sin(p.y * 0.07 + t * 1.2 + p.x * 0.02) * a * 0.8
      + sin((p.x + p.y) * 0.11 + t * 1.7) * a * 0.35;
  }
  // Small ripples, visual only (kept out of the CPU function so the raft does not jitter).
  float rippleH(vec2 p, float t) {
    float a = 0.045 + uStorm * 0.08;
    return (sin(p.x * 0.63 + t * 2.1 + p.y * 0.21) + sin(p.y * 0.71 - t * 1.7 + p.x * 0.33) + sin((p.x - p.y) * 0.47 + t * 2.6)) * a;
  }
`;

const vert = /* glsl */ `
  uniform float uTime;
  uniform float uStorm;
  uniform float uRipple;
  varying vec3 vWorld;
  varying float vFogDepth;
  ${WAVE_GLSL}
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    wp.y += waveH(wp.xz, uTime) + rippleH(wp.xz, uTime) * uRipple;
    vWorld = wp.xyz;
    vec4 mv = viewMatrix * wp;
    vFogDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

const frag = /* glsl */ `
  uniform vec3 uDeep;
  uniform vec3 uShallow;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uAmbient;
  uniform vec3 uSkyTop;
  uniform vec3 uSkyHorizon;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uTime;
  uniform float uStorm;
  uniform sampler2D uHeightMap;
  uniform vec4 uMapRect;
  uniform vec3 uCenter;
  uniform float uInner; // 1 = fine inner disc, 0 = coarse outer sheet
  uniform float uRipple;
  varying vec3 vWorld;
  varying float vFogDepth;
  const float SPLIT = 230.0;
  ${WAVE_GLSL}
  float surf(vec2 p) {
    // geometry waves plus finer ripples that only exist in the shading
    float d = waveH(p, uTime) + rippleH(p, uTime) * uRipple;
    float a = (0.012 + uStorm * 0.02) * uRipple;
    d += (sin(p.x * 2.3 + uTime * 2.4 + p.y * 0.9) + sin(p.y * 2.9 - uTime * 2.0 + p.x * 1.3) + sin((p.x + p.y) * 4.1 + uTime * 3.1) * 0.6) * a;
    return d;
  }
  void main() {
    float r = distance(vWorld.xz, uCenter.xz);
    if (uInner > 0.5 ? r > SPLIT : r <= SPLIT) discard;

    // smooth normal straight from the wave function
    float e = 0.12;
    vec3 n = normalize(vec3(surf(vWorld.xz - vec2(e, 0.0)) - surf(vWorld.xz + vec2(e, 0.0)), 2.0 * e, surf(vWorld.xz - vec2(0.0, e)) - surf(vWorld.xz + vec2(0.0, e))));
    vec3 sunDir = normalize(uSunDir);
    vec3 viewDir = normalize(cameraPosition - vWorld);

    // water depth from the baked terrain height map
    vec2 uv = (vWorld.xz - uMapRect.xy) * uMapRect.zw;
    float ground = texture2D(uHeightMap, uv).r;
    float depth = max(vWorld.y - ground, 0.0);
    float shallow = exp(-depth * 0.32);

    vec3 base = mix(uDeep, uShallow, shallow);
    float diff = max(dot(n, sunDir), 0.0);
    vec3 col = base * (uAmbient * 1.15 + uSunColor * (0.35 + diff * 0.65));

    // sky reflection, stronger at grazing angles
    float fres = 0.03 + 0.97 * pow(1.0 - max(dot(viewDir, n), 0.0), 4.0);
    vec3 refl = reflect(-viewDir, n);
    vec3 sky = mix(uSkyHorizon, uSkyTop, pow(clamp(refl.y, 0.0, 1.0), 0.55));
    col = mix(col, sky, fres * 0.7);

    // sun glitter
    vec3 h = normalize(sunDir + viewDir);
    float spec = pow(max(dot(n, h), 0.0), 140.0) * 2.4 + pow(max(dot(n, h), 0.0), 24.0) * 0.12;
    col += uSunColor * spec;

    // shore foam: a solid lip at the waterline plus bands rolling in
    float wob = sin(vWorld.x * 0.35 + uTime * 0.7) * 0.5 + sin(vWorld.z * 0.41 - uTime * 0.5) * 0.5;
    float lip = 1.0 - smoothstep(0.12, 0.3 + wob * 0.08, depth);
    float band = fract(depth * 0.55 + uTime * 0.22 + wob * 0.12);
    float rolling = step(0.86, band) * (1.0 - smoothstep(0.6, 2.6, depth)) * step(0.2, depth);
    float crest = smoothstep(0.55, 0.95, vWorld.y / (0.5 + uStorm * 1.4)) * uStorm * 0.7;
    float foam = clamp(max(lip, rolling * 0.75) + crest, 0.0, 1.0);
    vec3 foamCol = vec3(0.96, 0.98, 1.0) * (uAmbient + uSunColor * 0.75);
    col = mix(col, foamCol, foam);

    float alpha = mix(0.55, 0.95, smoothstep(0.0, 4.5, depth));
    alpha = max(alpha, fres);
    alpha = mix(alpha, 0.95, foam);

    float fogF = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
    col = mix(col, uFogColor, clamp(fogF, 0.0, 1.0));
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// World rectangle covered by the baked height map (both islands plus margin).
const MAP = { x0: -520, z0: -1640, w: 1340, d: 2040, nx: 536, nz: 816 };

export class Ocean {
  mesh = new THREE.Group();
  uniforms = {
    uTime: { value: 0 },
    uStorm: { value: 0 },
    uDeep: { value: new THREE.Color(0x0b4a78) },
    uShallow: { value: new THREE.Color(0x3fd0c4) },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color(1, 1, 1) },
    uAmbient: { value: new THREE.Color(0.4, 0.4, 0.45) },
    uSkyTop: { value: new THREE.Color(0.25, 0.5, 0.85) },
    uSkyHorizon: { value: new THREE.Color(0.7, 0.8, 0.9) },
    uFogColor: { value: new THREE.Color(0.7, 0.8, 0.9) },
    uFogDensity: { value: 0.0015 },
    uHeightMap: { value: null as THREE.Texture | null },
    uMapRect: { value: new THREE.Vector4(MAP.x0, MAP.z0, 1 / MAP.w, 1 / MAP.d) },
    uCenter: { value: new THREE.Vector3() },
  };

  constructor() {
    const make = (geo: THREE.BufferGeometry, inner: boolean) => {
      const mat = new THREE.ShaderMaterial({
        vertexShader: vert,
        fragmentShader: frag,
        uniforms: { ...this.uniforms, uInner: { value: inner ? 1 : 0 }, uRipple: { value: inner ? 1 : 0 } },
        transparent: true,
        depthWrite: false,
      });
      const m = new THREE.Mesh(geo, mat);
      m.renderOrder = 1;
      m.frustumCulled = false;
      return m;
    };
    // A fine disc around the camera for fine wave detail, and a coarse sheet to the horizon.
    const inner = make(new THREE.PlaneGeometry(480, 480, 320, 320).rotateX(-Math.PI / 2), true);
    const outer = make(new THREE.PlaneGeometry(7000, 7000, 350, 350).rotateX(-Math.PI / 2), false);
    this.mesh.add(inner, outer);
    this.mesh.name = 'ocean';
    // placeholder until the terrain is baked: deep water everywhere
    this.uniforms.uHeightMap.value = new THREE.DataTexture(new Float32Array([-30]), 1, 1, THREE.RedFormat, THREE.FloatType);
    this.uniforms.uHeightMap.value.needsUpdate = true;
  }

  /** Bakes terrain heights into a texture so the shader knows the water depth (shore foam, shallows). */
  bakeDepth(height: (x: number, z: number) => number) {
    const { x0, z0, w, d, nx, nz } = MAP;
    const data = new Uint16Array(nx * nz);
    for (let j = 0; j < nz; j++) {
      const z = z0 + ((j + 0.5) / nz) * d;
      for (let i = 0; i < nx; i++) {
        const x = x0 + ((i + 0.5) / nx) * w;
        data[j * nx + i] = THREE.DataUtils.toHalfFloat(Math.max(-30, Math.min(30, height(x, z))));
      }
    }
    const tex = new THREE.DataTexture(data, nx, nz, THREE.RedFormat, THREE.HalfFloatType);
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    this.uniforms.uHeightMap.value?.dispose();
    this.uniforms.uHeightMap.value = tex;
    for (const m of this.mesh.children) ((m as THREE.Mesh).material as THREE.ShaderMaterial).uniforms.uHeightMap.value = tex;
  }

  update(t: number, camPos: THREE.Vector3) {
    this.uniforms.uTime.value = t;
    const [inner, outer] = this.mesh.children;
    inner.position.set(Math.round(camPos.x / 1.5) * 1.5, 0, Math.round(camPos.z / 1.5) * 1.5);
    outer.position.set(Math.round(camPos.x / 20) * 20, 0, Math.round(camPos.z / 20) * 20);
    this.uniforms.uCenter.value.copy(inner.position);
  }
}

export function makePond(x: number, z: number, r: number, level: number): THREE.Mesh {
  const geo = new THREE.CircleGeometry(r * 1.25, 64).rotateX(-Math.PI / 2);
  const mat = new THREE.MeshLambertMaterial({ color: 0x3fb8c0, transparent: true, opacity: 0.78 });
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, level, z);
  m.name = 'pond';
  return m;
}
