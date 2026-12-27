import {
  BackSide, BufferAttribute, BufferGeometry, CircleGeometry, Color, DataTexture, DataUtils, Float32BufferAttribute, Group, HalfFloatType, LinearFilter,
  Mesh, NoColorSpace, RedFormat, RepeatWrapping, RGBAFormat, RGFormat, ShaderMaterial, SphereGeometry, UnsignedByteType, type Texture,
} from 'three';
import type { Fields, Frame, WorldState } from '../shared/contracts';
import { GRID } from '../shared/constants';
import { hash2, mulberry32 } from '../shared/rng';
import { heightAt, shoreRadius } from '../shared/terrain';
import { buildingProgress, campfires, effectiveSize } from './buildings';
import { clamp01, disposeAll, paperMaterial, type Air, type Look } from './lighting';

export const SEA_Y = -4.4;

// ---------------------------------------------------------------- field texture

export function createFieldTexture() {
  const data = new Uint8Array(GRID * GRID * 4);
  const texture = new DataTexture(data, GRID, GRID, RGBAFormat, UnsignedByteType);
  texture.magFilter = texture.minFilter = LinearFilter; texture.colorSpace = NoColorSpace;
  let last: Float32Array | null = null, version = -1;
  return {
    texture,
    update(f: Fields) {
      if (f.version === version && f.growth === last) return;
      version = f.version; last = f.growth;
      for (let i = 0, j = 0; i < GRID * GRID; i++, j += 4) {
        data[j] = clamp01(f.exposure[i]) * 255; data[j + 1] = clamp01(f.growth[i]) * 255;
        data[j + 2] = clamp01(f.crop[i]) * 255; data[j + 3] = Math.min(255, Math.max(0, f.avenueDist[i] * 16)) || (f.avenueDist[i] > 0 ? 255 : 0);
      }
      texture.needsUpdate = true;
    },
  };
}

// ---------------------------------------------------------------- what homes do to the ground

const MAP = 512, K = MAP / 128;
/** Contact shade, trodden earth, and amber spill around doors and fires, redrawn whole from state. */
export function createGroundMap() {
  const data = new Uint8Array(MAP * MAP * 4);
  const texture = new DataTexture(data, MAP, MAP, RGBAFormat, UnsignedByteType);
  texture.magFilter = texture.minFilter = LinearFilter; texture.colorSpace = NoColorSpace;
  const splat = (ch: number, x: number, z: number, r: number, amp: number, pow = 1) => {
    const cx = (x + 64) * K, cz = (z + 64) * K, R = r * K;
    const x0 = Math.max(0, Math.floor(cx - R)), x1 = Math.min(MAP - 1, Math.ceil(cx + R)), z0 = Math.max(0, Math.floor(cz - R)), z1 = Math.min(MAP - 1, Math.ceil(cz + R));
    for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
      const d = ((i + 0.5 - cx) ** 2 + (j + 0.5 - cz) ** 2) / (R * R);
      if (d >= 1) continue;
      const k = (j * MAP + i) * 4 + ch, v = amp * Math.pow((1 - d) * (1 - d), pow) * 255;
      data[k] = Math.min(255, data[k] + v * (1 - data[k] / 255)); // screen, so clusters never clip flat
    }
  };
  let key = '', shownAt = NaN, shownN = -1, shownOf: WorldState | null = null;
  return {
    texture,
    update(s: WorldState, tickF: number) {
      // Three steps a second is plenty for a stain on the ground, and repainting it is slow on phones.
      const t = Math.floor(tickF / 6) * 6;
      if (t === shownAt && s.buildings.length === shownN && s === shownOf) return;
      shownAt = t; shownN = s.buildings.length; shownOf = s;
      const prog = s.buildings.map((b) => buildingProgress(b, t));
      let k = `${s.seed}:${s.buildings.length}`, moving = 0;
      for (let i = 0; i < prog.length; i++) { moving = moving * 31 + Math.round(prog[i] * 40) + Math.round(s.buildings[i].ruin * 9) + s.buildings[i].x; moving %= 1e9; }
      const fires = campfires(s, t);
      k += ':' + moving; for (const f of fires) k += `|${f.id},${f.x.toFixed(1)},${f.p.toFixed(1)}`;
      if (k === key) return; key = k;
      data.fill(0);
      for (let i = 0; i < prog.length; i++) {
        const p = prog[i]; if (p <= 0) continue;
        const b = s.buildings[i], e = effectiveSize(b), sx = Math.sin(b.rot), cz = Math.cos(b.rot), live = b.ruin > 0.25 ? 0 : p;
        splat(0, b.x, b.z, 2.0 * e, 0.95 * p, 0.8);
        const tall = b.kind === 'tower' ? 2.4 : 1; // moon shade, falling towards the viewer's right
        for (let q = 1; q <= 3; q++) splat(0, b.x + q * 0.62 * tall, b.z + q * 0.53 * tall, (1.75 - q * 0.22) * e, (0.62 - q * 0.12) * p * (1 - b.ruin * 0.5));
        splat(1, b.x + sx * 0.5, b.z + cz * 0.5, 2.9 * e, 0.95 * p * (1 - b.ruin * 0.6), 0.6);
        splat(2, b.x + sx * 1.7 * e, b.z + cz * 1.7 * e, 2.5 * e, 0.75 * live);
        splat(2, b.x, b.z, 3 * e, 0.22 * live);
      }
      for (const f of fires) { splat(1, f.x, f.z, 1.9, 0.9 * f.p); splat(3, f.x, f.z, 6.5, 0.9 * f.p, 1.6); splat(0, f.x, f.z, 0.9, 0.5 * f.p); }
      texture.needsUpdate = true;
    },
  };
}

// ---------------------------------------------------------------- quilt of fields

/** Crooked field boundaries, each with its own ploughing direction. */
export function createQuilt(seed: number) {
  const C = 9.5, site = (i: number, j: number) => [(i + 0.15 + hash2(i, j, seed + 3) * 0.7) * C, (j + 0.15 + hash2(i, j, seed + 4) * 0.7) * C];
  const at = (x: number, z: number) => {
    const ci = Math.floor(x / C), cj = Math.floor(z / C);
    let d1 = 1e9, d2 = 1e9, bi = 0, bj = 0;
    for (let j = cj - 1; j <= cj + 1; j++) for (let i = ci - 1; i <= ci + 1; i++) {
      const [sx, sz] = site(i, j), d = Math.hypot(sx - x, sz - z);
      if (d < d1) { d2 = d1; d1 = d; bi = i; bj = j; } else if (d < d2) d2 = d;
    }
    return { angle: hash2(bi, bj, seed + 5) * Math.PI, margin: (d2 - d1) / 2, kind: hash2(bi, bj, seed + 6) };
  };
  const S = 1024, data = new Uint8Array(S * S * 2);
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const x = ((i + 0.5) / S) * 128 - 64, z = ((j + 0.5) / S) * 128 - 64;
    if (x * x + z * z > 2700) continue;
    const q = at(x, z), v = -x * Math.sin(q.angle) + z * Math.cos(q.angle);
    data[(j * S + i) * 2] = (0.5 + 0.5 * Math.sin((v / 1.05) * Math.PI * 2)) * 255;
    data[(j * S + i) * 2 + 1] = clamp01(q.margin / 1.5) * 255;
  }
  const texture = new DataTexture(data, S, S, RGFormat, UnsignedByteType);
  texture.magFilter = texture.minFilter = LinearFilter; texture.colorSpace = NoColorSpace; texture.needsUpdate = true;
  return { at, texture };
}

// ---------------------------------------------------------------- land, cliffs, sea, sky

function landGeometry(seed: number): BufferGeometry {
  const SEG = 150, radii: number[] = [];
  for (let i = 0; i <= 30; i++) radii.push(i / 30 * 0.88);
  for (let i = 1; i <= 9; i++) radii.push(0.88 + (i / 9) * 0.12);
  const pos: number[] = [0, heightAt(0, 0, seed), 0], idx: number[] = [];
  for (let r = 1; r < radii.length; r++) for (let s = 0; s < SEG; s++) {
    const a = (s / SEG) * Math.PI * 2, R = shoreRadius(Math.cos(a), Math.sin(a), seed) * radii[r], x = Math.cos(a) * R, z = Math.sin(a) * R;
    pos.push(x, r === radii.length - 1 ? 0 : heightAt(x, z, seed), z);
  }
  for (let s = 0; s < SEG; s++) idx.push(0, 1 + ((s + 1) % SEG), 1 + s);
  for (let r = 1; r < radii.length - 1; r++) for (let s = 0; s < SEG; s++) {
    const a = 1 + (r - 1) * SEG + s, b = 1 + (r - 1) * SEG + ((s + 1) % SEG), d = a + SEG, e = b + SEG;
    idx.push(a, b, d, b, e, d);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** Five stacked sheets of card, each cut a little wider and rougher than the one above. */
function cliffGeometry(seed: number): BufferGeometry {
  const SEG = 180, tops = [0xe6d2a4, 0xd28a60, 0xf0dfba, 0xb96a4c, 0xd9c3a0], pos: number[] = [], nor: number[] = [], col: number[] = [];
  const cream = new Color(0xf3e6cf), c = new Color(), H = (-SEA_Y + 0.4) / 5;
  const wob = (l: number, a: number) => {
    let v = 0; for (let k = 0; k < 4; k++) v += Math.sin(a * (3 + k * 5 + l) + hash2(l, k, seed) * 6.28) / (1.4 + k); return v;
  };
  const R = (l: number, s: number) => {
    const a = (s / SEG) * Math.PI * 2;
    return shoreRadius(Math.cos(a), Math.sin(a), seed) + (l === 0 ? 0.3 : l * 1.35 + wob(l, a) * 0.55) + (hash2(s % SEG, l, seed + 9) - 0.5) * 0.16;
  };
  for (let l = 0; l < 5; l++) {
    const y = 0.015 - l * H; c.set(tops[l]);
    for (let s = 0; s < SEG; s++) {
      const t = s + 1, a = (s / SEG) * Math.PI * 2, b = (t / SEG) * Math.PI * 2, r0 = R(l, s), r1 = R(l, t % SEG);
      const p = (ang: number, r: number, yy: number) => [Math.cos(ang) * r, yy, Math.sin(ang) * r];
      const inA = p(a, r0 - (l ? 3.2 : 0.7), y), inB = p(b, r1 - (l ? 3.2 : 0.7), y), oA = p(a, r0, y), oB = p(b, r1, y), dA = p(a, r0 + 0.04, y - H * 1.05), dB = p(b, r1 + 0.04, y - H * 1.05);
      pos.push(...inA, ...inB, ...oA, ...inB, ...oB, ...oA, ...oA, ...oB, ...dA, ...oB, ...dB, ...dA);
      const nx = Math.cos((a + b) / 2), nz = Math.sin((a + b) / 2), v = 0.94 + hash2(s, l, seed + 2) * 0.12;
      for (let k = 0; k < 6; k++) { nor.push(0, 1, 0); const inner = k < 2 || k === 3 ? 0.2 : 1; col.push(c.r * v * inner, c.g * v * inner, c.b * v * inner); }
      for (let k = 0; k < 6; k++) { nor.push(nx, 0.15, nz); const low = k === 2 || k > 3 ? 0.5 : 1; col.push(cream.r * v * low, cream.g * v * low, cream.b * v * low); }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new Float32BufferAttribute(nor, 3)); g.setAttribute('color', new Float32BufferAttribute(col, 3));
  return g;
}

function shoreTexture(seed: number): Texture {
  const N = 512, d = new Uint16Array(N);
  for (let i = 0; i < N; i++) { const a = ((i + 0.5) / N) * Math.PI * 2; d[i] = DataUtils.toHalfFloat(shoreRadius(Math.cos(a), Math.sin(a), seed)); }
  const t = new DataTexture(d, N, 1, RedFormat, HalfFloatType);
  t.wrapS = RepeatWrapping; t.magFilter = t.minFilter = LinearFilter; t.colorSpace = NoColorSpace; t.needsUpdate = true;
  return t;
}

export function createGround(look: Look, seed: number, air: Air, quilt: ReturnType<typeof createQuilt>, woods: Texture) {
  const object = new Group(), shore = shoreTexture(seed);
  const uQuilt = { value: quilt.texture as Texture }, uShore = { value: shore }, uHorizon = { value: air.horizon }, uSky = { value: air.sky };

  const land = new Mesh(landGeometry(seed), paperMaterial(look, {
    key: 'land', grain: 1.1,
    fragmentPars: 'uniform sampler2D uQuilt; uniform sampler2D uWoods;',
    color: /* glsl */`
      vec2 uvI = islandUv(vWp.xz);
      vec4 fd = texture2D(uField, uvI), mp = texture2D(uMap, uvI); vec2 qt = texture2D(uQuilt, uvI).rg;
      float big = blotch(vWp.xz, 74.0), mid = blotch(vWp.zx + 13.0, 27.0), fine = blotch(vWp.xz, 9.0);
      float road = fd.a * 16.0, rough = (mid - 0.5) * 0.9 + (fine - 0.5) * 0.55;
      vec3 sand = mix(vec3(0.60, 0.41, 0.25), vec3(0.75, 0.58, 0.37), smoothstep(0.3, 0.7, big));
      sand = mix(sand, vec3(0.42, 0.37, 0.20), smoothstep(0.5, 0.75, mid) * 0.5);
      col = sand;
      // Growth laid down as torn sheets of green card, each with a pale edge and a little shade beneath.
      float g = fd.g + rough * 0.34; float px = max(fwidth(g), 0.004);
      vec3 sheets[4]; sheets[0] = vec3(0.46, 0.41, 0.17); sheets[1] = vec3(0.33, 0.40, 0.13); sheets[2] = vec3(0.21, 0.33, 0.11); sheets[3] = vec3(0.13, 0.25, 0.10);
      for (int i = 0; i < 4; i++) {
        float e = 0.09 + float(i) * 0.21, k = (g - e), on = smoothstep(-px, px, k);
        col *= 1.0 - 0.38 * (1.0 - on) * smoothstep(-0.055 - px * 2.0, 0.0, k);
        col = mix(col, sheets[i] * (0.9 + 0.25 * big), on);
        col = mix(col, vec3(0.80, 0.74, 0.50), on * (1.0 - smoothstep(px * 0.4, px * 1.6 + 0.012, k)) * 0.55);
      }
      // Ploughed fields.
      float crop = smoothstep(0.22, 0.4, fd.b + (fine - 0.5) * 0.2) * smoothstep(0.12, 0.3, qt.g);
      col = mix(col, mix(vec3(0.33, 0.19, 0.12), vec3(0.70, 0.46, 0.14), smoothstep(0.25, 0.75, qt.r)), crop * 0.92);
      // Hills read as stacked sheets, like a paper relief map.
      float h = vWp.y + (mid - 0.5) * 0.22, st = h / 0.56, fr = fract(st), w = max(fwidth(st), 0.02);
      if (vWp.y > 0.35) {
        float lip = (1.0 - smoothstep(w * 0.5, w * 1.9 + 0.03, fr)), under = smoothstep(0.62, 1.0, fr);
        float keep = 1.0 - crop * 0.7;
        col *= 1.0 - 0.36 * under * under * keep; col = mix(col, vec3(0.93, 0.84, 0.66), lip * 0.3 * keep);
      }
      // Worn earth along roads and round homes.
      float worn = max(1.0 - smoothstep(0.9, 2.1, road + rough * 1.4), smoothstep(0.32, 0.62, mp.g + rough * 0.35));
      col = mix(col, vec3(0.62, 0.43, 0.28) * (0.88 + 0.3 * fine), worn * 0.86);
      col = mix(col, vec3(0.80, 0.68, 0.48), smoothstep(0.55, 0.1, vWp.y) * 0.75);
      float lunar = 1.0 - 0.75 * clamp(sunAt(vWp.xz) * 1.4, 0.0, 1.0);
      vec2 wd = texture2D(uWoods, uvI).rg; float woods = (wd.r + wd.g * smoothstep(20.0, 260.0, uYears)) * smoothstep(1.2, 2.6, road) * (1.0 - smoothstep(0.2, 0.45, mp.g));
      col *= (1.0 - 0.78 * mp.r * mix(0.62, 1.0, lunar)) * (1.0 - 0.7 * min(1.0, woods) * lunar);
      // Moonlight comes from the far left, so the near right sinks into the table.
      col *= mix(1.0 + dot(vWp.xz, vec2(-0.0048, -0.0060)), 1.0, clamp(sunAt(vWp.xz), 0.0, 1.0));
      float dark = 1.0 - clamp(sunAt(vWp.xz) * 1.6, 0.0, 1.0);
      float fl = 0.86 + 0.14 * sin(uTime * 9.0 + vWp.x) * sin(uTime * 5.3 + vWp.z);
      glow += (vec3(0.85, 0.30, 0.055) * mp.b * mp.b * 0.98 * uWindow + vec3(1.35, 0.42, 0.075) * mp.a * mp.a * 1.7 * fl * uFire) * dark * (0.55 + col);`,
  }));
  patchUniforms(land.material, { uQuilt, uWoods: { value: woods } });
  land.receiveShadow = true;

  const cliffs = new Mesh(cliffGeometry(seed), paperMaterial(look, { key: 'cliff', vertexColors: true, grain: 0.9 }));
  cliffs.receiveShadow = true;

  const seaGeo = new CircleGeometry(520, 96); seaGeo.rotateX(-Math.PI / 2);
  const sea = new Mesh(seaGeo, paperMaterial(look, {
    key: 'sea', grain: 0.7,
    fragmentPars: 'uniform sampler2D uShore; uniform vec3 uHorizon;',
    color: /* glsl */`
      float ang = atan(vWp.z, vWp.x) / 6.2831853, rad = length(vWp.xz);
      float d = rad - texture2D(uShore, vec2(ang, 0.5)).r - 5.6;
      // Card sheets cut in waves; each floats over the next darker one.
      float edge[6]; edge[0] = 1.1; edge[1] = 4.6; edge[2] = 10.5; edge[3] = 20.0; edge[4] = 35.0; edge[5] = 58.0;
      vec3 tone[7]; tone[0] = vec3(0.66, 0.64, 0.52); tone[1] = vec3(0.26, 0.38, 0.33); tone[2] = vec3(0.145, 0.255, 0.235);
      tone[3] = vec3(0.09, 0.175, 0.175); tone[4] = vec3(0.06, 0.12, 0.13); tone[5] = vec3(0.045, 0.085, 0.10); tone[6] = vec3(0.034, 0.062, 0.08);
      col = tone[6];
      for (int i = 5; i >= 0; i--) {
        float fi = float(i), amp = 0.5 + fi * 0.75;
        vec2 q = vWp.xz + vec2(sin(uTime * 0.21 + fi * 1.7), cos(uTime * 0.17 + fi * 2.3)) * (0.35 + fi * 0.12);
        float wave = (blotch(q + fi * 31.0, 52.0 + fi * 16.0) - 0.5) * amp * 3.2 + (blotch(q.yx + fi * 17.0, 17.0) - 0.5) * (0.9 + fi * 0.2);
        float k = edge[i] + wave - d, p1 = max(fwidth(k), 0.01);
        float on = smoothstep(-p1, p1, k);
        col *= 1.0 - 0.42 * (1.0 - on) * smoothstep(-0.8 - fi * 0.22, 0.0, k);
        col = mix(col, tone[i], on);
        col = mix(col, min(tone[i] * 1.9 + 0.05, vec3(0.95)), on * (1.0 - smoothstep(0.0, p1 * 1.2 + 0.1, k)) * 0.38);
      }
      col *= 0.45 + 0.55 * smoothstep(-0.6, 1.1, d);
      float far = smoothstep(75.0, 230.0, rad);
      col *= 1.0 - far; glow += uHorizon * far;`,
  }));
  patchUniforms(sea.material, { uShore, uHorizon });
  sea.position.y = SEA_Y; sea.receiveShadow = true;

  const sky = new Mesh(new SphereGeometry(900, 24, 12), new ShaderMaterial({
    side: BackSide, depthWrite: false, uniforms: { uHorizon, uSky },
    vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0); gl_Position = p.xyww; }',
    fragmentShader: 'varying vec3 vD; uniform vec3 uHorizon; uniform vec3 uSky; void main(){ gl_FragColor = vec4(mix(uHorizon, uSky, smoothstep(0.0, 0.5, vD.y)), 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
  }));
  sky.frustumCulled = false; sky.renderOrder = -10;
  object.add(sky, sea, cliffs, land);
  return {
    object, update(_f: Frame) { /* all motion is in shared uniforms */ },
    dispose() { for (const m of [land, cliffs, sea, sky]) { m.geometry.dispose(); m.material.dispose(); } disposeAll(shore, quilt.texture); object.clear(); },
  };
}

/** Adds extra uniforms to a patched material. */
export function patchUniforms(m: { onBeforeCompile: (s: never, r: never) => void }, extra: Record<string, { value: unknown }>) {
  const before = m.onBeforeCompile as unknown as (s: { uniforms: object }, r: unknown) => void;
  m.onBeforeCompile = ((s: { uniforms: object }, r: unknown) => { before(s, r); Object.assign(s.uniforms, extra); }) as never;
}

export type Vec4Attr = BufferAttribute;
export const shuffledOrder = (n: number, seed: number) => {
  const r = mulberry32(seed), a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
