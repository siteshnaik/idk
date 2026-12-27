import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DataTexture, DynamicDrawUsage, Float32BufferAttribute, Group, IcosahedronGeometry, InstancedBufferAttribute,
  InstancedBufferGeometry, LinearFilter, Mesh, NoColorSpace, RGFormat, ShaderMaterial, UnsignedByteType, Vector3,
} from 'three';
import type { Quality, WorldState } from '../shared/contracts';
import { MAX_BUILDINGS } from '../shared/constants';
import { hash2, mulberry32 } from '../shared/rng';
import { heightAt, shoreRadius } from '../shared/terrain';
import { buildingProgress, campfires, effectiveSize, STOREY_H } from './buildings';
import { SEA_Y } from './ground';
import { COMMON, paperDepth, paperMaterial, type Look, type PaperOptions } from './lighting';

type P3 = [number, number, number];
/** Loose triangles with a flat colour each. */
class Clay {
  pos: number[] = []; col: number[] = []; kind: number[] = [];
  tri(a: P3, b: P3, c: P3, h: number, k = 1, kind = 0) { const q = new Color(h); for (const v of [a, b, c]) { this.pos.push(...v); this.col.push(q.r * k, q.g * k, q.b * k); this.kind.push(kind); } }
  quad(a: P3, b: P3, c: P3, d: P3, h: number, k = 1, kind = 0) { this.tri(a, b, c, h, k, kind); this.tri(a, c, d, h, k, kind); }
  blob(cx: number, cy: number, cz: number, r: number, squash: number, seed: number, h: number, detail = 1) {
    const g = new IcosahedronGeometry(r, detail), p = g.attributes.position as BufferAttribute, v = new Vector3(), pts: P3[] = [];
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i); const n = hash2(Math.round(v.x * 40), Math.round(v.y * 40) * 99 + Math.round(v.z * 40), seed);
      v.multiplyScalar(0.88 + n * 0.24); if (v.y < 0) v.y *= 0.6; pts.push([cx + v.x, cy + v.y * squash, cz + v.z]);
    }
    for (let i = 0; i < pts.length; i += 3) { const y = (pts[i][1] + pts[i + 1][1] + pts[i + 2][1]) / 3; this.tri(pts[i], pts[i + 1], pts[i + 2], h, 0.72 + 0.4 * Math.max(0, Math.min(1, (y - cy) / r + 0.5)), 1); }
    g.dispose();
  }
  build(): InstancedBufferGeometry {
    const g = new BufferGeometry(); g.setAttribute('position', new Float32BufferAttribute(this.pos, 3)); g.setAttribute('color', new Float32BufferAttribute(this.col, 3)); g.setAttribute('aKind', new Float32BufferAttribute(this.kind, 1));
    g.computeVertexNormals(); const i = new InstancedBufferGeometry(); for (const k of Object.keys(g.attributes)) i.setAttribute(k, g.attributes[k]); return i;
  }
}

function trunk(c: Clay, h: number, r: number, bend: number) {
  const N = 5, rows = [[0, r * 1.5, 0], [h * 0.5, r, bend * 0.4], [h, r * 0.6, bend]];
  for (let j = 0; j < 2; j++) for (let i = 0; i < N; i++) {
    const p = (row: number[], k: number): P3 => { const a = (k / N) * Math.PI * 2; return [Math.cos(a) * row[1] + row[2], row[0], Math.sin(a) * row[1]]; };
    c.quad(p(rows[j], i + 1), p(rows[j], i), p(rows[j + 1], i), p(rows[j + 1], i + 1), 0x7a5238, i % 2 ? 1 : 0.8);
  }
}
function roundTree() {
  const c = new Clay(); trunk(c, 1.15, 0.13, 0.16);
  c.blob(0.16, 1.65, 0, 0.82, 0.86, 1, 0xffffff); c.blob(-0.38, 1.35, 0.3, 0.56, 0.85, 2, 0xe8e8e8, 0); c.blob(0.62, 1.32, 0.18, 0.5, 0.85, 3, 0xdadada, 0);
  return c.build();
}
function foldTree() {
  const c = new Clay(), N = 14; trunk(c, 0.7, 0.12, 0.03);
  const tiers = [[0.5, 0.98, 1.55], [1.15, 0.76, 2.15], [1.8, 0.52, 2.85]];
  tiers.forEach(([y, r, top], t) => {
    const twist = t * 0.5, p = (i: number): P3 => { const a = (i / N) * Math.PI * 2 + twist, q = r * (i % 2 ? 0.72 : 1.05); return [Math.cos(a) * q, y + (i % 2 ? 0.13 : 0), Math.sin(a) * q]; };
    for (let i = 0; i < N; i++) c.tri(p((i + 1) % N), p(i), [0.05 * t, top, 0.02], 0xffffff, (i % 2 ? 1.1 : 0.68) * (0.86 + t * 0.1), 1);
  });
  return c.build();
}
function rock() { const c = new Clay(); c.blob(0, 0.1, 0, 0.5, 0.75, 9, 0xa09488, 0); c.blob(0.45, 0.02, 0.2, 0.3, 0.8, 10, 0xb0a294, 0); for (let i = 0; i < c.kind.length; i++) c.kind[i] = 0; return c.build(); }

/** Logs, stones and three crossed paper flames. */
function fire() {
  const c = new Clay();
  for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.283, x = Math.cos(a) * 0.52, z = Math.sin(a) * 0.52, r = 0.13 + hash2(i, 1) * 0.05, t: P3 = [x, 0.2, z], q: P3[] = [[x - r, 0, z - r], [x + r, 0, z - r], [x + r, 0, z + r], [x - r, 0, z + r]]; for (let k = 0; k < 4; k++) c.tri(q[(k + 1) % 4], q[k], t, 0xa39b94, 0.8 + k * 0.08); }
  for (let i = 0; i < 4; i++) { const a = i * 1.57 + 0.4, x = Math.cos(a), z = Math.sin(a); c.quad([x * 0.42 - z * 0.06, 0, z * 0.42 + x * 0.06], [x * 0.42 + z * 0.06, 0, z * 0.42 - x * 0.06], [z * 0.05, 0.4, -x * 0.05], [-z * 0.05, 0.4, x * 0.05], 0x5b3a2a); }
  for (let i = 0; i < 3; i++) {
    const a = i * 1.047, x = Math.cos(a), z = Math.sin(a);
    c.tri([-x * 0.3, 0.08, -z * 0.3], [x * 0.3, 0.08, z * 0.3], [x * 0.06, 1.15 - i * 0.16, z * 0.06], 0xff8a30, 1, 2); c.tri([-x * 0.15, 0.1, -z * 0.15], [x * 0.17, 0.1, z * 0.17], [0, 0.7, 0], 0xffe0a0, 1, 3);
  }
  return c.build();
}
/** Folded newspaper boat, one lamp aboard. */
function boat() {
  const c = new Clay(), L = 1.7, W = 0.55, H = 0.62, P = 0xf0e4cc;
  for (const s of [1, -1]) {
    c.quad([-L * 0.55, 0, 0], [L * 0.55, 0, 0], [L, H, s * 0.02], [0, H * 0.7, s * W], P, s > 0 ? 1 : 0.8); c.tri([-L * 0.55, 0, 0], [0, H * 0.7, s * W], [-L, H, s * 0.02], P, s > 0 ? 0.95 : 0.76);
    c.tri([-0.62, 0.35, 0], [0.62, 0.35, 0], [0, 1.5, s * 0.02], P, s > 0 ? 1 : 0.82);
  }
  c.tri([0.75, 0.55, 0.12], [0.75, 0.55, -0.12], [0.85, 0.85, 0], 0xffc060, 1, 3); c.tri([0.62, 0.6, 0], [0.95, 0.6, 0], [0.8, 0.9, 0], 0xffc060, 1, 3);
  return c.build();
}

const PARS = 'attribute float aKind; attribute vec4 iA; attribute vec4 iB; varying vec4 vI; varying float vK; varying float vG;';
const FPARS = 'varying vec4 vI; varying float vK; varying float vG;';

export function createProps(look: Look, seed: number, quality: Quality) {
  const object = new Group(), rnd = mulberry32(seed + 501);
  const add = (geo: InstancedBufferGeometry, rows: number[][], o: PaperOptions, cast = true) => {
    const a = new Float32Array(rows.length * 4), b = new Float32Array(rows.length * 4);
    rows.forEach((r, i) => { a.set(r.slice(0, 4), i * 4); b.set(r.slice(4, 8), i * 4); });
    geo.setAttribute('iA', new InstancedBufferAttribute(a, 4)); geo.setAttribute('iB', new InstancedBufferAttribute(b, 4)); geo.instanceCount = rows.length;
    const m = new Mesh(geo, paperMaterial(look, { vertexColors: true, vertexPars: PARS, fragmentPars: FPARS, ...o }));
    m.frustumCulled = false; m.receiveShadow = true; m.castShadow = cast;
    if (cast) m.customDepthMaterial = paperDepth(look, { vertexPars: PARS, fragmentPars: FPARS, ...o });
    object.add(m); return m;
  };

  // Woods come in clumps with clearings. The last third of each clump only exists after long absence.
  const round: number[][] = [], fold: number[][] = [], rocks: number[][] = [], placed: [number, number][] = [];
  const tryPut = (list: number[][], x: number, z: number, gap: number, row: () => number[]) => {
    if (Math.hypot(x, z) > shoreRadius(x, z, seed) - 2.2 || placed.some(([a, b]) => (a - x) ** 2 + (b - z) ** 2 < gap * gap)) return;
    placed.push([x, z]); list.push([x, heightAt(x, z, seed) - 0.05, z, rnd() * 6.28, ...row()]);
  };
  for (let c = 0; c < 27; c++) {
    const a = rnd() * 6.283, r = 11 + Math.sqrt(rnd()) * 34, cx = Math.cos(a) * r, cz = Math.sin(a) * r, conifer = rnd() < 0.5, n = 6 + Math.floor(rnd() * 11), spread = 2.6 + rnd() * 3.6;
    for (let i = 0; i < n; i++) {
      const b = rnd() * 6.283, q = Math.sqrt(rnd()) * spread, later = i > n * 0.68 ? 20 + rnd() * 260 : 0, mine = rnd() < 0.85 ? conifer : !conifer;
      tryPut(mine ? fold : round, cx + Math.cos(b) * q, cz + Math.sin(b) * q, 1.35, () => [0.95 + rnd() * 0.75, rnd(), rnd(), later]);
    }
  }
  for (let i = 0; i < 46; i++) { const a = rnd() * 6.283, r = rnd() < 0.5 ? 41 + rnd() * 5 : rnd() * 42; tryPut(rocks, Math.cos(a) * r, Math.sin(a) * r, 1.6, () => [0.6 + rnd() * 1.1, rnd(), rnd(), 0]); }

  const treeVertex = /* glsl */`
    vec2 u = islandUv(iA.xz); vec4 f = texture2D(uField, u); vec4 mp = texture2D(uMap, u);
    float here = smoothstep(1.4, 2.6, f.a * 16.0) * (1.0 - smoothstep(0.2, 0.42, mp.g)) * step(iB.w, uYears + 0.001);
    vG = f.g; vI = iB; vK = aKind;
    float s = iB.x * here * (0.82 + 0.3 * smoothstep(0.1, 0.7, f.g));
    float sway = sin(uTime * 0.9 + iA.x * 0.3 + iB.y * 6.0) * 0.022 + 0.09 * (iB.z - 0.5);
    P.x += P.y * sway; P.z += P.y * 0.07 * (iB.y - 0.5);
    P.xz = turn(iA.w) * P.xz; N.xz = turn(iA.w) * N.xz; P = P * s + iA.xyz;`;
  const treeColor = /* glsl */`
    if (vK > 0.5) {
      vec3 dry = mix(vec3(0.36, 0.30, 0.15), vec3(0.50, 0.31, 0.14), step(0.62, vI.y)), leaf = mix(vec3(0.10, 0.21, 0.10), vec3(0.24, 0.31, 0.09), vI.z);
      if (vI.y > 0.93) leaf = vec3(0.62, 0.30, 0.15);
      col *= mix(dry, leaf, 0.45 + 0.55 * smoothstep(0.08, 0.45, vG)) * (0.85 + 0.35 * vI.y) * 1.25;
    }`;
  const statics = [
    add(roundTree(), round, { key: 'tree', vertex: treeVertex, color: treeColor }), add(foldTree(), fold, { key: 'tree', vertex: treeVertex, color: treeColor, double: true }),
    add(rock(), rocks, { key: 'tree', vertex: treeVertex, color: treeColor }),
  ];

  // Soft moon shade under every tree, drawn once: standing woods in red, woods of long absence in green.
  const M = 512, shade = new Uint8Array(M * M * 2), woods = new DataTexture(shade, M, M, RGFormat, UnsignedByteType);
  for (const [list, k] of [[round, 1], [fold, 1], [rocks, 0.5]] as const) for (const r of list) for (let q = 0; q < 4; q++) {
    const s = r[4] * k, cx = (r[0] + q * 0.5 * s + 64) * 4, cz = (r[2] + q * 0.43 * s + 64) * 4, R = (1.25 - q * 0.17) * s * 4, ch = r[7] > 0 ? 1 : 0;
    for (let j = Math.floor(cz - R); j <= cz + R; j++) for (let i = Math.floor(cx - R); i <= cx + R; i++) {
      const d = ((i + 0.5 - cx) ** 2 + (j + 0.5 - cz) ** 2) / (R * R); if (d >= 1 || i < 0 || j < 0 || i >= M || j >= M) continue;
      const o = (j * M + i) * 2 + ch; shade[o] = Math.min(255, shade[o] + (1 - d) * (1 - d) * 0.6 * (255 - shade[o]));
    }
  }
  woods.magFilter = woods.minFilter = LinearFilter; woods.colorSpace = NoColorSpace; woods.needsUpdate = true;

  const boats: number[][] = [];
  for (let i = 0; i < 5; i++) { const a = [0.35, 1.25, 2.3, 3.9, 5.2][i] + rnd() * 0.3, r = 57 + rnd() * 13; boats.push([Math.cos(a) * r, SEA_Y - 0.08, Math.sin(a) * r, rnd() * 6.28, 1.35 + rnd() * 0.5, rnd(), rnd(), 0]); }
  statics.push(add(boat(), boats, {
    key: 'boat', double: true,
    vertex: /* glsl */`
      vI = iB; vK = aKind; vG = 0.0; float w = uTime * 0.8 + iB.y * 6.28;
      P.y += sin(w) * 0.07; P.x += P.y * sin(w * 0.7) * 0.09; P.z += P.y * cos(w * 0.9) * 0.06;
      P.xz = turn(iA.w) * P.xz; N.xz = turn(iA.w) * N.xz; P = P * iB.x + iA.xyz; P.x += sin(uTime * 0.05 + iB.y * 6.0) * 2.0;`,
    color: 'if (vK > 2.5) glow = vec3(1.0, 0.45, 0.1) * 3.0 * mix(1.0, 0.4, uReveal);',
  }, false));

  // Fires: rebuilt from state only when the list changes.
  const MAX_FIRES = 24, fires = add(fire(), Array.from({ length: MAX_FIRES }, () => [0, -50, 0, 0, 0, 0, 0, 0]), {
    key: 'fire', double: true,
    vertex: /* glsl */`
      vI = iB; vK = aKind; vG = 1.0 - clamp(sunAt(iA.xz) * 1.5, 0.0, 1.0);
      if (aKind > 1.5) { float fl = sin(uTime * 11.0 + iB.y * 40.0) * 0.12 + sin(uTime * 17.0 + iB.y * 9.0) * 0.08; P.y *= (0.92 + fl) * mix(0.35, 1.0, vG); P.x += P.y * fl * 0.6; }
      P.xz = turn(iA.w) * P.xz; N.xz = turn(iA.w) * N.xz; P = P * iB.x + iA.xyz;`,
    color: 'if (vK > 1.5) { glow = (vK > 2.5 ? vec3(1.0, 0.72, 0.30) * 3.4 : vec3(1.0, 0.30, 0.05) * 2.6) * uFire * mix(0.5, 1.0, vG); }',
  }, false);
  statics.push(fires);

  // Soft paper-lantern bloom around doors and fires. One draw call.
  // Without tone mapping in post, full-strength fires burn out to flat yellow.
  const uSoft = { value: quality.post ? 1 : 0.55 };
  const MAX_H = MAX_BUILDINGS + MAX_FIRES, hg = new InstancedBufferGeometry(), hA = new Float32Array(MAX_H * 4), hB = new Float32Array(MAX_H * 4);
  hg.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  const ha = new InstancedBufferAttribute(hA, 4), hb = new InstancedBufferAttribute(hB, 4); ha.setUsage(DynamicDrawUsage); hb.setUsage(DynamicDrawUsage); hg.setAttribute('iA', ha); hg.setAttribute('iB', hb);
  const halos = new Mesh(hg, new ShaderMaterial({
    transparent: true, depthWrite: false, blending: AdditiveBlending, uniforms: { ...look, uSoft },
    vertexShader: `${COMMON} uniform float uSoft; attribute vec4 iA; attribute vec4 iB; varying vec2 vQ; varying vec3 vC;
      void main(){ vQ = position.xy;
        float home = step(iB.x, 0.5), L = sunAt(iA.xz);
        float lit = home > 0.5 ? smoothstep(0.55, 0.12, L + fract(iB.y * 13.7) * 0.2) * step(0.12, fract(iB.y * 31.7)) * uWindow * 0.2 : (1.0 - clamp(L * 1.5, 0.0, 1.0)) * uFire * (0.62 + 0.09 * sin(uTime * 10.0 + iB.y * 30.0));
        vC = vec3(1.0, home > 0.5 ? 0.42 : 0.34, 0.075) * lit * iB.z * (home > 0.5 ? 1.0 : uSoft);
        vec4 mv = viewMatrix * vec4(iA.xyz, 1.0); mv.xy += position.xy * iA.w; mv.z += mix(5.5, 0.25, home); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying vec2 vQ; varying vec3 vC;
      void main(){ float d = 1.0 - min(1.0, length(vQ)); gl_FragColor = vec4(vC * (d * d * 0.55 + d * d * d * d * 0.6), 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}`,
  }));
  halos.frustumCulled = false; halos.renderOrder = 5; object.add(halos);

  let key = '';
  return {
    object, woods,
    setQuality(q: Quality) { uSoft.value = q.post ? 1 : 0.55; },
    update(s: WorldState, tick: number) {
      let h = s.buildings.length * 7919 + s.seed; for (const b of s.buildings) h = (h * 31 + Math.round(buildingProgress(b, tick) * 60) + b.x + b.ruin) % 1e9;
      const k = `${h}:${s.fields.version}`; if (k === key) return; key = k;
      const list = campfires(s, tick), a = fires.geometry.attributes.iA as InstancedBufferAttribute, b = fires.geometry.attributes.iB as InstancedBufferAttribute;
      let n = 0;
      list.forEach((f, i) => { const y = heightAt(f.x, f.z, seed); a.setXYZW(i, f.x, y - 0.02, f.z, f.seed * 6.28); b.setXYZW(i, 1.05 * f.p, f.seed, 0, 0); hA.set([f.x, y + 0.6, f.z, 4.2], n * 4); hB.set([1, f.seed, f.p, 0], n * 4); n++; });
      fires.geometry.instanceCount = list.length; fires.visible = list.length > 0; a.needsUpdate = b.needsUpdate = true;
      for (const o of s.buildings) {
        const p = buildingProgress(o, tick); if (p < 0.9 || o.ruin > 0.25 || n >= MAX_H) continue;
        const e = effectiveSize(o), up = o.kind === 'tower' ? STOREY_H * o.floors * 0.42 : 0;
        hA.set([o.x + Math.sin(o.rot) * 0.9 * e, heightAt(o.x, o.z, seed) + 0.65 * e + up, o.z + Math.cos(o.rot) * 0.9 * e, 2.0 * e + up * 0.6], n * 4); hB.set([0, o.seed, (p - 0.9) * 10, 0], n * 4); n++;
      }
      hg.instanceCount = n; halos.visible = n > 0; ha.needsUpdate = hb.needsUpdate = true;
    },
    dispose() { woods.dispose(); for (const m of [...statics, halos]) { m.geometry.dispose(); (m.material as { dispose(): void }).dispose(); m.customDepthMaterial?.dispose(); } object.clear(); },
  };
}
