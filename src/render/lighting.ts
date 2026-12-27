import {
  Color, DataTexture, DirectionalLight, DoubleSide, FrontSide, Group, HemisphereLight, LinearFilter, LinearMipmapLinearFilter,
  MeshDepthMaterial, MeshLambertMaterial, NoColorSpace, PerspectiveCamera, PointLight, RepeatWrapping, RGBAFormat, SpotLight,
  UnsignedByteType, Vector3, type Material, type Texture,
} from 'three';
import type { Frame, Quality } from '../shared/contracts';
import { PHASE_AT, TICK_HZ } from '../shared/constants';
import { mulberry32 } from '../shared/rng';

/** Uniforms shared by reference between every material in the world. */
export interface Look {
  uField: { value: Texture | null };  // exposure, growth, crop, avenueDist/16
  uMap: { value: Texture | null };    // contact shade, trodden earth, window spill, campfire spill
  uPaper: { value: Texture };         // normal xy, fibre, blotch
  uSun: { value: Vector3 };           // x, z, intensity
  uTime: { value: number };
  uYears: { value: number };
  uWindow: { value: number };         // how strongly homes are lit
  uFire: { value: number };
  uReveal: { value: number };
  uDay: { value: number };
}

export interface Air { night: number; reveal: number; horizon: Color; sky: Color }

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth = (a: number, b: number, v: number) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------- paper

/** Tiling sheet of handmade paper: fibres, pulp blotches and shallow thumb dents. */
export function makePaper(seed: number): DataTexture {
  const S = 256, rnd = mulberry32(seed * 31 + 5), h = new Float32Array(S * S), fibre = new Float32Array(S * S), blot = new Float32Array(S * S);
  const lattice = (p: number) => { const g = new Float32Array(p * p); for (let i = 0; i < g.length; i++) g[i] = rnd(); return g; };
  const addNoise = (out: Float32Array, p: number, amp: number) => {
    const g = lattice(p);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = (x / S) * p, v = (y / S) * p, i = Math.floor(u), j = Math.floor(v);
      let a = u - i, b = v - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b);
      const i1 = (i + 1) % p, j1 = (j + 1) % p;
      const t = g[j * p + i] * (1 - a) + g[j * p + i1] * a, w = g[j1 * p + i] * (1 - a) + g[j1 * p + i1] * a;
      out[y * S + x] += (t * (1 - b) + w * b) * amp;
    }
  };
  addNoise(blot, 5, 0.5); addNoise(blot, 11, 0.28); addNoise(blot, 23, 0.14); addNoise(blot, 47, 0.08);
  addNoise(h, 13, 0.9); addNoise(h, 64, 0.35); addNoise(h, 128, 0.3);
  for (let k = 0; k < 1100; k++) {
    let x = rnd() * S, y = rnd() * S, a = rnd() * 6.283;
    const n = 8 + rnd() * 16, bend = (rnd() - 0.5) * 0.07, sign = rnd() < 0.6 ? 1 : -1;
    for (let i = 0; i < n; i++) {
      const q = ((Math.floor(y) + S) % S) * S + ((Math.floor(x) + S) % S), w = Math.sin((i / n) * Math.PI);
      fibre[q] = Math.max(-1, Math.min(1, fibre[q] + sign * w * 0.7)); h[q] += w * 0.13;
      x += Math.cos(a); y += Math.sin(a); a += bend;
    }
  }
  const d = new Uint8Array(S * S * 4), b8 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  let lo = 9, hi = -9; for (const v of blot) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, r = y * S + ((x + 1) % S), u = ((y + 1) % S) * S + x;
    d[i * 4] = b8(0.5 + (h[i] - h[r]) * 0.55); d[i * 4 + 1] = b8(0.5 + (h[i] - h[u]) * 0.55);
    d[i * 4 + 2] = b8(0.5 + fibre[i] * 0.38 + (h[i] - 0.8) * 0.12); d[i * 4 + 3] = b8((blot[i] - lo) / (hi - lo));
  }
  const t = new DataTexture(d, S, S, RGBAFormat, UnsignedByteType);
  t.wrapS = t.wrapT = RepeatWrapping; t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.colorSpace = NoColorSpace; t.needsUpdate = true;
  return t;
}

export function makeLook(seed: number): Look {
  return {
    uField: { value: null }, uMap: { value: null }, uPaper: { value: makePaper(seed) }, uSun: { value: new Vector3() },
    uTime: { value: 0 }, uYears: { value: 0 }, uWindow: { value: 1 }, uFire: { value: 1 }, uReveal: { value: 0 }, uDay: { value: 0 },
  };
}

export const COMMON = /* glsl */`
uniform sampler2D uField; uniform sampler2D uMap; uniform sampler2D uPaper;
uniform vec3 uSun; uniform float uTime; uniform float uYears; uniform float uWindow; uniform float uFire; uniform float uReveal; uniform float uDay;
vec2 islandUv(vec2 p){ return p / 128.0 + 0.5; }
float sunAt(vec2 p){ vec2 d = p - uSun.xy; return uSun.z * exp(-dot(d, d) / 98.0); }
float blotch(vec2 p, float size){ return texture2D(uPaper, p / size).a; }
mat2 turn(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); } // turn(rot)*v.xz, rot=0 faces +Z
float over(float t){ t = clamp(t, 0.0, 1.0); float k = t - 1.0; return 1.0 + 2.3 * k * k * k + 1.3 * k * k; } // 0 -> 1.08 -> 1
`;

export interface PaperOptions {
  key: string;
  /** Attribute and varying declarations. */
  vertexPars?: string;
  /** Edits `vec3 P` (position) and `vec3 N` (normal). */
  vertex?: string;
  fragmentPars?: string;
  /** Edits `vec3 col`; may add to `vec3 glow`. `vWp` is the world position. */
  color?: string;
  /** Runs in both colour and depth passes, for torn holes. */
  cut?: string;
  double?: boolean; vertexColors?: boolean; grain?: number;
  /** Grass and leaves: light both faces as if they were the ground they grow from. */
  soft?: boolean;
}

/** Matte card or clay: Lambert light, fibre bump, no shine at all. */
export function paperMaterial(look: Look, o: PaperOptions): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ vertexColors: !!o.vertexColors, side: o.double ? DoubleSide : FrontSide });
  m.customProgramCacheKey = () => 'paper-' + o.key;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, look);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${COMMON}\nvarying vec3 vWp;\n${o.vertexPars ?? ''}`)
      .replace('#include <beginnormal_vertex>', `vec3 P = position; vec3 N = normal;\n${o.vertex ?? ''}\nvec3 objectNormal = N;`)
      .replace('#include <begin_vertex>', 'vec3 transformed = P;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON}\nvarying vec3 vWp;\n${o.fragmentPars ?? ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 faceN = normalize(cross(dFdx(vWp), dFdy(vWp)));
        vec3 an = abs(faceN);
        vec2 sheet = an.y > 0.55 ? vWp.xz : (an.x > an.z ? vWp.zy : vWp.xy);
        vec4 pulp = texture2D(uPaper, sheet / 7.5);
        vec3 col = diffuseColor.rgb; vec3 glow = vec3(0.0);
        ${o.cut ?? ''}
        ${o.color ?? ''}
        glow += col * vec3(0.155, 0.085, 0.105) * sunAt(vWp.xz); // clay lights clay: shade in the pool stays violet
        col *= 1.0 + (pulp.b - 0.5) * ${(0.55 * (o.grain ?? 1)).toFixed(3)} + (pulp.a - 0.5) * 0.16;
        diffuseColor.rgb = max(col, vec3(0.0));`)
      .replace('#include <normal_fragment_maps>', `
        vec2 bump = (pulp.rg - 0.5) * ${(1.15 * (o.grain ?? 1)).toFixed(3)};
        vec3 bumpW = an.y > 0.55 ? vec3(bump.x, 0.0, bump.y) : (an.x > an.z ? vec3(0.0, bump.y, bump.x) : vec3(bump.x, bump.y, 0.0));
        ${o.soft ? 'normal = normalize(vNormal);' : ''}
        normal = normalize(normal + (viewMatrix * vec4(bumpW, 0.0)).xyz);`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += glow;');
  };
  return m;
}

/** Shadow-pass twin of a paper material, so unfolding and torn parts cast honest shadows. */
export function paperDepth(look: Look, o: PaperOptions): MeshDepthMaterial {
  const m = new MeshDepthMaterial({ side: DoubleSide });
  m.customProgramCacheKey = () => 'depth-' + o.key;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, look);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${COMMON}\n${o.vertexPars ?? ''}`)
      .replace('#include <begin_vertex>', `vec3 P = position; vec3 N = normal;\n${o.vertex ?? ''}\nvec3 transformed = P;`);
    if (o.cut) s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON}\n${o.fragmentPars ?? ''}`)
      .replace('#include <map_fragment>', `vec3 col = vec3(1.0); vec3 glow = vec3(0.0);\n${o.cut}`);
  };
  return m;
}

// ---------------------------------------------------------------- light

const SUN_OFFSET = new Vector3(-24, 17.5, -5);
export const POOL_HEIGHT = 1.2;
const POOL_Y = POOL_HEIGHT, HALF_ANGLE = 0.72;

/** Gobo that lands as a soft round pool on the ground even though the lamp rakes in low. */
function makeCookie(seed: number): DataTexture {
  const S = 256, d = new Uint8Array(S * S * 4), rnd = mulberry32(seed + 77);
  const cam = new PerspectiveCamera((HALF_ANGLE * 360) / Math.PI, 1, 0.5, 200);
  cam.position.copy(SUN_OFFSET); cam.lookAt(0, POOL_Y, 0); cam.updateMatrixWorld(true);
  const p1 = rnd() * 6, p2 = rnd() * 6, v = new Vector3();
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    v.set(((x + 0.5) / S) * 2 - 1, ((y + 0.5) / S) * 2 - 1, 0.5).unproject(cam).sub(cam.position).normalize();
    let l = 0;
    if (v.y < -0.02) {
      const t = (POOL_Y - cam.position.y) / v.y, gx = cam.position.x + v.x * t, gz = cam.position.z + v.z * t;
      const a = Math.atan2(gz, gx), r = Math.hypot(gx, gz) * (1 + Math.sin(a * 5 + p1) * 0.025 + Math.sin(a * 9 + p2) * 0.015);
      l = 0.66 * Math.exp(-Math.pow(r / 13.8, 2.6)) + 0.34 * Math.exp(-(r * r) / 150);
      // The near side of the pool faces the lamp more squarely; even it out so nothing burns.
      l = Math.min(1, l * Math.pow(-0.56 / v.y, 1.25) * 0.86) * (1 - smooth(12, 19, r));
    }
    const e = Math.max(Math.abs(x / S - 0.5), Math.abs(y / S - 0.5)) * 2;
    l *= 1 - smooth(0.86, 0.98, e);
    const i = (y * S + x) * 4; d[i] = d[i + 1] = d[i + 2] = Math.round(l * 255); d[i + 3] = 255;
  }
  const t = new DataTexture(d, S, S, RGBAFormat, UnsignedByteType);
  t.magFilter = t.minFilter = LinearFilter; t.colorSpace = NoColorSpace; t.needsUpdate = true;
  return t;
}

interface Mood { sky: Color; ground: Color; hemi: number; moon: number; horizon: Color; zenith: Color; sun: Color; sunPower: number; window: number; fire: number }
const c = (h: number) => new Color(h);
const MOODS = {
  dawn: { sky: c(0x4a5cb4), ground: c(0x3a3058), hemi: 0.62, moon: 1.5, horizon: c(0x1b2a4c), zenith: c(0x0d1530), sun: c(0xffb56a), sunPower: 17, window: 0.5, fire: 1 },
  living: { sky: c(0x5768b8), ground: c(0x4a3a5e), hemi: 0.6, moon: 1.55, horizon: c(0x1c2c48), zenith: c(0x13203e), sun: c(0xffbe72), sunPower: 16.5, window: 0.62, fire: 0.6 },
  dusk: { sky: c(0x7460a4), ground: c(0x6b3b4e), hemi: 0.85, moon: 1.25, horizon: c(0x2c2644), zenith: c(0x1a1838), sun: c(0xff9a55), sunPower: 19, window: 0.95, fire: 1 },
  night: { sky: c(0x4458a0), ground: c(0x2a2650), hemi: 0.5, moon: 1.15, horizon: c(0x14203f), zenith: c(0x0a1024), sun: c(0xff9a55), sunPower: 13, window: 0.92, fire: 1 },
  reveal: { sky: c(0x3a4d94), ground: c(0x1c1c40), hemi: 0.42, moon: 0.95, horizon: c(0x0b1430), zenith: c(0x070b1a), sun: c(0xffb066), sunPower: 14, window: 0.2, fire: 0.2 },
} satisfies Record<string, Mood>;
type MoodName = keyof typeof MOODS;

/** Where we are between moods. Depends only on phase and time, never on what was shown before. */
function blend(f: Frame): { a: MoodName; b: MoodName; t: number; reveal: number } {
  const s = f.state, since = Math.max(0, f.time - s.phaseTick / TICK_HZ);
  switch (s.phase) {
    case 'dawn': return { a: 'dawn', b: 'dawn', t: 0, reveal: 0 };
    case 'living': return { a: s.visit > 1 ? 'living' : 'dawn', b: 'living', t: smooth(0, 9, since), reveal: 0 };
    case 'preparing': {
      const k = since / (PHASE_AT.lanterns - PHASE_AT.preparing);
      return k < 0.55 ? { a: 'living', b: 'dusk', t: smooth(0, 0.55, k), reveal: 0 } : { a: 'dusk', b: 'night', t: smooth(0.55, 1, k), reveal: 0 };
    }
    case 'lanterns': { const t = smooth(0, 7, since); return { a: 'night', b: 'reveal', t, reveal: t }; }
    case 'after': { const t = smooth(0, 6, since); return { a: 'reveal', b: 'living', t, reveal: 1 - t }; }
    default: return { a: 'reveal', b: 'reveal', t: 0, reveal: 1 };
  }
}

export interface Lighting { object: Group; air: Air; update(f: Frame): void; setQuality(q: Quality): void; dispose(): void }

export function createLighting(look: Look, seed: number, quality: Quality): Lighting {
  const object = new Group();
  const cookie = makeCookie(seed);
  const sun = new SpotLight(0xffffff, 1, 0, HALF_ANGLE, 0.02, 0);
  sun.map = cookie; sun.castShadow = true;
  sun.shadow.camera.near = 4; sun.shadow.camera.far = 900;
  sun.shadow.bias = -0.0012; sun.shadow.normalBias = 0.035; sun.shadow.radius = 1.6;
  // Warm light bounced off the lit clay, so shade inside the pool is violet, not black.
  const bounce = new PointLight(0xc88fa8, 1, 30, 0.5);
  const hemi = new HemisphereLight(0xffffff, 0x000000, 1);
  const moon = new DirectionalLight(0x7f97f2, 1); // back left, 35 degrees up
  moon.position.set(-0.68, 0.5, -0.58);
  object.add(sun, sun.target, bounce, hemi, moon, moon.target);
  const air: Air = { night: 0, reveal: 0, horizon: new Color(), sky: new Color() };

  const setQuality = (q: Quality) => {
    const size = q.shadow || 1024;
    sun.shadow.intensity = q.shadow ? 1 : 0;
    if (sun.shadow.mapSize.x !== size) { sun.shadow.mapSize.set(size, size); sun.shadow.map?.dispose(); sun.shadow.map = null; }
  };
  setQuality(quality);

  return {
    object, air, setQuality,
    update(f) {
      const { a, b, t, reveal } = blend(f), A: Mood = MOODS[a], B: Mood = MOODS[b], L = f.light;
      const mix = (x: number, y: number) => x + (y - x) * t;
      hemi.color.lerpColors(A.sky, B.sky, t); hemi.groundColor.lerpColors(A.ground, B.ground, t); hemi.intensity = mix(A.hemi, B.hemi);
      moon.intensity = mix(A.moon, B.moon);
      sun.color.lerpColors(A.sun, B.sun, t); sun.intensity = mix(A.sunPower, B.sunPower) * L.intensity;
      sun.position.set(L.x, 0, L.z).add(SUN_OFFSET); sun.target.position.set(L.x, POOL_Y, L.z);
      // With the sun down there is nothing to shade, so the reveal gets the whole budget back.
      sun.shadow.autoUpdate = L.intensity > 0.002; if (!sun.shadow.map) sun.shadow.needsUpdate = true;
      bounce.position.set(L.x, 9, L.z); bounce.intensity = 4.2 * L.intensity;
      air.horizon.lerpColors(A.horizon, B.horizon, t); air.sky.lerpColors(A.zenith, B.zenith, t);
      air.reveal = reveal; air.night = 1 - L.intensity;
      look.uSun.value.set(L.x, L.z, L.intensity); look.uTime.value = f.reduced ? 0 : f.time; look.uYears.value = f.state.years;
      look.uWindow.value = mix(A.window, B.window); look.uFire.value = mix(A.fire, B.fire); look.uReveal.value = reveal;
      look.uDay.value = L.intensity;
    },
    dispose() { cookie.dispose(); sun.dispose(); hemi.dispose(); moon.dispose(); bounce.dispose(); object.clear(); },
  };
}

export const disposeAll = (...xs: ({ dispose(): void } | Material | undefined)[]) => { for (const x of xs) x?.dispose(); };
