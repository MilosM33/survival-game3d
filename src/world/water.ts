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

const vert = /* glsl */ `
  uniform float uTime;
  uniform float uStorm;
  varying vec3 vWorld;
  varying float vFogDepth;
  float waveH(vec2 p, float t) {
    float a = 0.22 + uStorm * 0.6;
    return sin(p.x * 0.05 + t * 0.9) * a
      + sin(p.y * 0.07 + t * 1.2 + p.x * 0.02) * a * 0.8
      + sin((p.x + p.y) * 0.11 + t * 1.7) * a * 0.35;
  }
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    wp.y += waveH(wp.xz, uTime);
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
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uOpacity;
  varying vec3 vWorld;
  varying float vFogDepth;
  void main() {
    vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
    if (n.y < 0.0) n = -n;
    float diff = max(dot(n, normalize(uSunDir)), 0.0);
    vec3 viewDir = normalize(cameraPosition - vWorld);
    float fres = pow(1.0 - max(dot(viewDir, n), 0.0), 3.0);
    vec3 base = mix(uShallow, uDeep, clamp(fres * 1.4, 0.0, 1.0));
    vec3 h = normalize(normalize(uSunDir) + viewDir);
    float spec = pow(max(dot(n, h), 0.0), 60.0) * 0.6;
    vec3 col = base * (uAmbient + uSunColor * diff * 0.8) + uSunColor * spec;
    float fogF = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
    col = mix(col, uFogColor, clamp(fogF, 0.0, 1.0));
    gl_FragColor = vec4(col, uOpacity);
  }
`;

export class Ocean {
  mesh: THREE.Mesh;
  uniforms = {
    uTime: { value: 0 },
    uStorm: { value: 0 },
    uDeep: { value: new THREE.Color(0x0d4f6e) },
    uShallow: { value: new THREE.Color(0x2fa3a8) },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color(1, 1, 1) },
    uAmbient: { value: new THREE.Color(0.4, 0.4, 0.45) },
    uFogColor: { value: new THREE.Color(0.7, 0.8, 0.9) },
    uFogDensity: { value: 0.0015 },
    uOpacity: { value: 0.86 },
  };

  constructor() {
    const geo = new THREE.PlaneGeometry(7000, 7000, 350, 350).rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.renderOrder = 1;
    this.mesh.frustumCulled = false;
    this.mesh.name = 'ocean';
  }

  update(t: number, camPos: THREE.Vector3) {
    this.uniforms.uTime.value = t;
    this.mesh.position.set(Math.round(camPos.x / 10) * 10, 0, Math.round(camPos.z / 10) * 10);
  }
}

export function makePond(x: number, z: number, r: number, level: number): THREE.Mesh {
  const geo = new THREE.CircleGeometry(r * 1.25, 18).rotateX(-Math.PI / 2);
  const mat = new THREE.MeshLambertMaterial({ color: 0x3a8fa0, transparent: true, opacity: 0.8, flatShading: true });
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, level, z);
  m.name = 'pond';
  return m;
}
