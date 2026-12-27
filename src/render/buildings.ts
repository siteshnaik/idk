import { BufferGeometry, Color, DynamicDrawUsage, Float32BufferAttribute, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh } from 'three';
import type { Building, WorldState } from '../shared/contracts';
import { GRID, HALF, MAX_BUILDINGS, TICK_HZ } from '../shared/constants';
import { hash2 } from '../shared/rng';
import { heightAt, shoreRadius } from '../shared/terrain';
import { clamp01, paperDepth, paperMaterial, type Look } from './lighting';

const UNFOLD = 2.4 * TICK_HZ, FOLD = 1.4 * TICK_HZ;
/** 0 = flat packed, 1 = standing. Pure in tick, so any moment can be shown cold. */
export function buildingProgress(b: Building, tick: number): number {
  const up = b.bornTick <= 0 ? 1 : clamp01((tick - b.bornTick) / UNFOLD);
  return b.foldTick < 0 ? up : Math.min(up, 1 - clamp01((tick - b.foldTick) / FOLD));
}
export const effectiveSize = (b: Building) => 0.67 + 0.32 * b.size;

/** One home in ten or so keeps a fire outside. Never on a road or against another house. */
export function campfires(s: WorldState, tick: number): { x: number; z: number; p: number; seed: number; id: number }[] {
  const out: { x: number; z: number; p: number; seed: number; id: number }[] = [];
  for (const b of s.buildings) {
    if (b.ruin > 0.25 || !(b.id === 0 || hash2(b.id, 41, s.seed) < 0.13)) continue;
    const p = buildingProgress(b, tick); if (p < 0.9) continue;
    for (let k = 0; k < 6; k++) {
      const a = b.rot + [0, 0.7, -0.7, 1.6, -1.6, 3.1][k], r = 2.7, x = b.x + Math.sin(a) * r, z = b.z + Math.cos(a) * r;
      if (Math.hypot(x, z) > shoreRadius(x, z, s.seed) - 3) continue;
      const g = Math.floor(z + HALF) * GRID + Math.floor(x + HALF), d = s.fields.avenueDist[g];
      if (d < 1.7 || out.some((o) => Math.hypot(o.x - x, o.z - z) < 9)) continue;
      if (s.buildings.some((o) => o !== b && (o.foldTick < 0 || o.foldTick > tick) && o.bornTick <= tick && Math.hypot(o.x - x, o.z - z) < 1.9)) continue;
      out.push({ x, z, p: (p - 0.9) * 10, seed: b.seed, id: b.id }); break;
    }
    if (out.length >= 24) break;
  }
  return out;
}

// ---------------------------------------------------------------- folding-card geometry

type P3 = [number, number, number];
interface Part { hinge: P3; axis: P3; angle: number; delay: number; prob: number }
const FLAT: Part = { hinge: [0, 0, 0], axis: [0, 1, 0], angle: 0, delay: 0, prob: 1 };
const RAW = 0, WALL = 1, ROOF = 2, GLOW = 3;

/** Collects folded sheets. Every face remembers which crease it swings on, and when. */
class Kit {
  private pos: number[] = []; private col: number[] = []; private hinge: number[] = []; private axis: number[] = []; private meta: number[] = [];
  part: Part = FLAT;
  private jit([x, y, z]: P3): P3 {
    const a = Math.round(x * 50), b = Math.round(y * 50), c = Math.round(z * 50), w = 0.035;
    return [x + (hash2(a + b * 91, c, 1) - 0.5) * w, y <= 0.01 ? y - 0.06 : y + (hash2(a, c + b * 77, 2) - 0.5) * w, z + (hash2(a + c * 13, b, 3) - 0.5) * w];
  }
  tri(a: P3, b: P3, c: P3, tint: number, shade: number | P3 = 1, ground = true) {
    const p = this.part;
    for (const v of [a, b, c]) {
      const j = this.jit(v), ao = ground ? 0.58 + 0.42 * clamp01(v[1] / 0.55) : 1, s: P3 = typeof shade === 'number' ? [shade, shade, shade] : shade;
      this.pos.push(...j); this.col.push(s[0] * ao, s[1] * ao, s[2] * ao);
      this.hinge.push(...p.hinge); this.axis.push(...p.axis, p.angle); this.meta.push(tint, 0, p.prob, p.delay);
    }
  }
  quad(a: P3, b: P3, c: P3, d: P3, tint: number, shade: number | P3 = 1, ground = true) { this.tri(a, b, c, tint, shade, ground); this.tri(a, c, d, tint, shade, ground); }
  /** Box without a floor. */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, tint: number, shade: number | P3 = 1, top: number | P3 = shade) {
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], tint, shade); this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], tint, shade);
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], tint, shade); this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], tint, shade);
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], tint === RAW ? RAW : tint, top);
  }
  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3)); g.setAttribute('color', new Float32BufferAttribute(this.col, 3));
    g.setAttribute('aHinge', new Float32BufferAttribute(this.hinge, 3)); g.setAttribute('aAxis', new Float32BufferAttribute(this.axis, 4)); g.setAttribute('aMeta', new Float32BufferAttribute(this.meta, 4));
    g.computeVertexNormals();
    return g;
  }
}
const rgb = (h: number, k = 1): P3 => { const c = new Color(h); return [c.r * k, c.g * k, c.b * k]; };
const CREAM = rgb(0xf3e6cf), DOOR = rgb(0x6d3a2a), STONE = rgb(0x9b8f86), GOLD = rgb(0xe2b65a), WOOD = rgb(0x6b4a35);

/** A window: cream card frame, then the amber pane a finger in front of it. `u` runs along the wall. */
function pane(k: Kit, o: P3, u: P3, n: P3, w: number, h: number) {
  const at = (a: number, b: number, d: number): P3 => [o[0] + u[0] * a + n[0] * d, o[1] + b, o[2] + u[2] * a + n[2] * d], f = 0.085;
  k.quad(at(-w - f, -h - f, 0.03), at(w + f, -h - f, 0.03), at(w + f, h + f, 0.03), at(-w - f, h + f, 0.03), RAW, CREAM, false);
  k.quad(at(-w, -h, 0.06), at(w, -h, 0.06), at(w, h, 0.06), at(-w, h, 0.06), GLOW, 1, false);
}

const Q = Math.PI / 2;
function house(): BufferGeometry {
  const k = new Kit(), w = 0.95, d = 0.78, h = 1.1, r = 1.95;
  k.part = { hinge: [0, 0, d], axis: [1, 0, 0], angle: Q, delay: 0, prob: 1 };
  k.quad([-w, 0, d], [w, 0, d], [w, h, d], [-w, h, d], WALL);
  k.quad([0.12, 0, d + 0.04], [0.68, 0, d + 0.04], [0.66, 0.78, d + 0.04], [0.14, 0.78, d + 0.04], RAW, DOOR, false);
  k.tri([0.14, 0.78, d + 0.04], [0.66, 0.78, d + 0.04], [0.4, 0.95, d + 0.04], RAW, DOOR, false);
  pane(k, [-0.42, 0.62, d], [1, 0, 0], [0, 0, 1], 0.22, 0.22);
  k.part = { hinge: [0, 0, -d], axis: [1, 0, 0], angle: -Q, delay: 0.1, prob: 1 };
  k.quad([w, 0, -d], [-w, 0, -d], [-w, h, -d], [w, h, -d], WALL); pane(k, [0.1, 0.62, -d], [-1, 0, 0], [0, 0, -1], 0.25, 0.2);
  for (const s of [1, -1]) {
    k.part = { hinge: [s * w, 0, 0], axis: [0, 0, 1], angle: -s * Q, delay: 0.2, prob: 1 };
    const a: P3 = [s * w, 0, s * d], b: P3 = [s * w, 0, -s * d], c: P3 = [s * w, h, -s * d], e: P3 = [s * w, h, s * d];
    k.quad(a, b, c, e, WALL, 0.93); k.tri(e, c, [s * w, r - 0.06, 0], WALL, 0.93);
    pane(k, [s * w, 0.95, 0], [0, 0, -s], [s, 0, 0], 0.2, 0.26);
  }
  // Roof: a book opening along the ridge, three overlapping courses a side.
  const ez = 1.12, ey = 0.92, ex = 1.18, slope = Math.atan2(r - ey, ez);
  for (const s of [1, -1]) {
    k.part = { hinge: [0, r, 0], axis: [1, 0, 0], angle: -s * (Q + slope), delay: 0.42 + (s < 0 ? 0.07 : 0), prob: 1 };
    const on = (t: number, up: number, x: number): P3 => [x, r + (ey - r) * t + up, s * ez * t];
    for (let i = 0; i < 3; i++) {
      const t0 = i / 3, t1 = (i + 1) / 3 + 0.03, sh = 1.08 - i * 0.1, bx = ex + i * 0.025;
      k.quad(on(t0, 0.03, -bx * s), on(t1, 0.1, -bx * s), on(t1, 0.1, bx * s), on(t0, 0.03, bx * s), ROOF, sh, false);
      k.quad(on(t1, 0.1, -bx * s), on(t1, 0.0, -bx * s), on(t1, 0.0, bx * s), on(t1, 0.1, bx * s), i === 2 ? RAW : ROOF, i === 2 ? rgb(0xf3e6cf, 0.85) : 0.62, false);
    }
    for (const x of [ex + 0.05, -ex - 0.05]) k.quad(on(0, 0.05, x), on(1, 0.1, x), on(1, -0.04, x), on(0, -0.09, x), RAW, rgb(0xf3e6cf, 0.9), false);
  }
  k.part = { hinge: [0, r, 0], axis: [1, 0, 0], angle: 0, delay: 0.56, prob: 1 };
  k.box(-ex - 0.07, ex + 0.07, r - 0.02, r + 0.13, -0.09, 0.09, ROOF, 0.8, 1.2);
  k.part = { hinge: [-0.5, 1.4, -0.35], axis: [0, 1, 0], angle: 1.5, delay: 0.62, prob: 0.6 };
  k.box(-0.68, -0.36, 1.35, 2.25, -0.5, -0.2, WALL, 0.85); k.box(-0.73, -0.31, 2.2, 2.32, -0.55, -0.15, RAW, rgb(0x9b5a42));
  return k.build();
}

function tent(): BufferGeometry {
  const k = new Kit(), N = 7, top = 1.75;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2 + Math.PI / N, b = ((i + 1) / N) * Math.PI * 2 + Math.PI / N, front = i === N - 1;
    k.part = { hinge: [0, 0, 0], axis: [0, 1, 0], angle: 1.6, delay: 0.04 * i, prob: 1 };
    const A: P3 = [Math.sin(a) * 1.05, 0, Math.cos(a) * 1.05], B: P3 = [Math.sin(b) * 1.05, 0, Math.cos(b) * 1.05], T: P3 = [0.06, top, -0.04];
    const m = (u: P3, v: P3, t: number): P3 => [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t, u[2] + (v[2] - u[2]) * t];
    const A1 = m(A, T, 0.62), B1 = m(B, T, 0.62), tone = i % 2 ? rgb(0xe9d7b6) : rgb(0xc9805c);
    k.quad(A, B, B1, A1, RAW, tone); k.tri(A1, B1, T, RAW, rgb(0xa8503a), false);
    if (front) {
      const c = m(A, B, 0.22), e = m(A, B, 0.78), t = m(m(A, B, 0.5), T, 0.58), o = (p: P3): P3 => [p[0], p[1] + 0.02, p[2] + 0.05];
      k.tri(o(c), o(e), o(t), GLOW, 1, false); k.tri(o(m(A, B, 0.02)), o(c), o(t), RAW, CREAM, false);
    }
  }
  k.part = { ...FLAT, delay: 0.4 };
  for (let i = 0; i < 3; i++) { const a = i * 2.1, x = Math.sin(a), z = Math.cos(a); k.tri([x * 0.03 + 0.04, top - 0.1, z * 0.03], [x * -0.04 + 0.04, top - 0.1, z * 0.05], [x * 0.24, top + 0.42, z * 0.24], RAW, WOOD, false); }
  return k.build();
}

function ring(k: Kit, n: number, r0: number, y0: number, r1: number, y1: number, tint: number, shade: (i: number) => number | P3, pleat = 0, ground = false) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2, pa = 1 + (i % 2 ? pleat : -pleat), pb = 1 + (i % 2 ? -pleat : pleat);
    const v = (t: number, r: number, y: number): P3 => [Math.sin(t) * r, y, Math.cos(t) * r];
    if (r1 < 0.02) k.tri(v(a, r0 * pa, y0), v(b, r0 * pb, y0), v(0, 0, y1), tint, shade(i), ground);
    else k.quad(v(a, r0 * pa, y0), v(b, r0 * pb, y0), v(b, r1 * pb, y1), v(a, r1 * pa, y1), tint, shade(i), ground);
  }
}

function granary(): BufferGeometry {
  const k = new Kit();
  k.part = FLAT; ring(k, 12, 1.22, 0, 1.18, 0.16, RAW, () => STONE, 0, true); ring(k, 12, 1.18, 0.16, 0.8, 0.18, RAW, () => rgb(0xb9ab9c));
  k.part = { ...FLAT, hinge: [0, 0.1, 0], angle: 1.2, delay: 0.12 };
  ring(k, 12, 0.86, 0.1, 0.99, 0.85, WALL, (i) => 0.94 + (i % 3) * 0.05, 0, true); ring(k, 12, 0.99, 0.85, 0.84, 1.65, WALL, (i) => 0.94 + (i % 3) * 0.05);
  ring(k, 12, 1.03, 0.8, 1.03, 0.94, RAW, () => rgb(0xc9704a));
  pane(k, [0, 1.25, 0.86], [1, 0, 0], [0, 0, 1], 0.2, 0.2); pane(k, [-0.88, 1.2, 0], [0, 0, 1], [-1, 0, 0], 0.17, 0.17); pane(k, [0.88, 1.2, 0], [0, 0, -1], [1, 0, 0], 0.17, 0.17);
  k.quad([-0.3, 0.16, 0.97], [0.3, 0.16, 0.97], [0.28, 0.82, 1.03], [-0.28, 0.82, 1.03], RAW, DOOR, false);
  k.part = { hinge: [0, 1.5, 0], axis: [0, 1, 0], angle: -2, delay: 0.42, prob: 1 };
  ring(k, 18, 1.36, 1.42, 0.62, 2.15, RAW, (i) => rgb(0xd9aa55, i % 2 ? 1.05 : 0.82), 0.045); ring(k, 18, 1.36, 1.42, 1.3, 1.32, RAW, () => CREAM, 0.045);
  k.part = { ...k.part, delay: 0.55 };
  ring(k, 14, 0.78, 2.08, 0, 2.95, RAW, (i) => rgb(0xe2b65a, i % 2 ? 1.05 : 0.8), 0.05);
  return k.build();
}

export const STOREY_H = 1.28;
function storey(): BufferGeometry {
  const k = new Kit(), w = 0.84, t = 0.77, h = STOREY_H;
  for (let i = 0; i < 4; i++) {
    const a = i * Q, s = Math.sin(a), c = Math.cos(a), at = (u: number, y: number, r: number): P3 => [c * u + s * r, y, -s * u + c * r];
    k.part = { hinge: [s * w, 0, c * w], axis: [c, 0, -s], angle: Q, delay: i * 0.08, prob: 1 };
    k.quad(at(-w, 0, w), at(w, 0, w), at(t, h, t), at(-t, h, t), WALL, i % 2 ? 0.92 : 1);
    pane(k, at(0, 0.68, 0.81), [c, 0, -s], [s, 0, c], 0.2, 0.29);
  }
  k.part = { ...FLAT, hinge: [0, h, 0], delay: 0.45 };
  k.box(-0.93, 0.93, h - 0.1, h + 0.05, -0.93, 0.93, RAW, CREAM, rgb(0xd8c4a0));
  return k.build();
}

function cap(): BufferGeometry {
  const k = new Kit();
  k.part = { hinge: [0, 0, 0], axis: [0, 1, 0], angle: 2.2, delay: 0.2, prob: 1 };
  ring(k, 8, 1.24, -0.06, 0.66, 0.85, ROOF, (i) => (i % 2 ? 1.08 : 0.8), 0.04); ring(k, 8, 1.24, -0.06, 1.18, -0.16, RAW, () => CREAM, 0.04);
  k.part = { ...k.part, delay: 0.38 }; ring(k, 8, 0.78, 0.78, 0, 2.05, ROOF, (i) => (i % 2 ? 1 : 0.76), 0.04);
  k.part = { ...FLAT, hinge: [0, 2, 0], delay: 0.6 };
  k.box(-0.03, 0.03, 1.95, 2.5, -0.03, 0.03, RAW, WOOD); // a little gold sun, turned up to be seen
  for (let i = 0; i < 9; i++) { const a = (i / 9) * 6.2832, b = ((i + 1) / 9) * 6.2832; k.tri([Math.cos(a) * 0.3, 2.62 + Math.sin(a) * 0.2, Math.sin(a) * 0.24], [Math.cos(b) * 0.3, 2.62 + Math.sin(b) * 0.2, Math.sin(b) * 0.24], [0, 2.66, 0.05], RAW, GOLD, false); }
  return k.build();
}

// ---------------------------------------------------------------- shaders

const VARY = 'varying vec3 vL; varying vec4 vS; varying float vTint;';
const VERT_PARS = `attribute vec3 aHinge; attribute vec4 aAxis; attribute vec4 aMeta; attribute vec4 iA; attribute vec4 iB; ${VARY}
vec3 swing(vec3 v, vec3 k, float a){ float c = cos(a), s = sin(a); return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c); }`;
const vert = (lean: number) => /* glsl */`
  float seed = iB.w, ruin = iB.z, e0 = (iB.y - aMeta.w) / 0.38;
  float grow = smoothstep(0.0, 0.4, e0) * step(fract(seed * 7.31 + aMeta.z * 5.0), aMeta.z + (aMeta.z > 0.99 ? 1.0 : 0.0));
  float roofy = step(1.5, aMeta.x) * step(aMeta.x, 2.5);
  float ang = aAxis.w * (1.0 - over(e0));
  float lurch = fract(seed * 23.7 + aAxis.x * 0.37 + aHinge.z * 0.31);
  ang += sign(aAxis.w) * ruin * (aHinge.y > 1.0 ? -0.75 * lurch : 0.42 * lurch) * step(0.01, abs(aAxis.w)) * (1.0 - abs(aAxis.y));
  vL = P; vTint = aMeta.x;
  P = aHinge + swing(P - aHinge, aAxis.xyz, ang) * max(grow, 0.0001);
  N = swing(N, aAxis.xyz, ang);
  P.y -= ruin * (aHinge.y > 1.0 ? 0.55 : 0.12) * smoothstep(0.0, 0.4, P.y);
  P.x += P.y * ${lean.toFixed(3)} * (seed - 0.5); P.z += P.y * ${lean.toFixed(3)} * (fract(seed * 9.1) - 0.5);
  float lit = smoothstep(0.55, 0.12, sunAt(iA.xz) + fract(seed * 13.7) * 0.2) * step(ruin, 0.25) * smoothstep(0.9, 1.0, iB.y) * step(0.12, fract(seed * 31.7));
  vS = vec4(seed, ruin, lit * uWindow, fract(seed * 5.3));
  float ca = cos(iA.w), sa = sin(iA.w);
  P *= iB.x; P.xz = turn(iA.w) * P.xz; N.xz = turn(iA.w) * N.xz; P += iA.xyz;`;
const CUT = /* glsl */`
  float torn = 0.0;
  if (vS.y > 0.02) {
    float t = texture2D(uPaper, vec2(vL.x + vL.y * 0.4, vL.z - vL.y * 0.3) / 5.5 + vS.x * 7.0).a;
    float k = (vTint > 1.5 && vTint < 2.5) || vL.y > 1.45 ? t - 0.12 - vS.y * 0.62 : 1.62 - vS.y * 1.15 + (t - 0.5) * 1.5 - vL.y;
    if (k < 0.0) discard;
    torn = 1.0 - smoothstep(0.03, 0.07, k);
  }`;
const COLOR = /* glsl */`
  float h1 = fract(vS.x * 17.13), h2 = fract(vS.x * 41.7);
  vec3 wall = h1 < 0.42 ? vec3(0.87, 0.76, 0.58) : (h1 < 0.66 ? vec3(0.80, 0.53, 0.35) : (h1 < 0.85 ? vec3(0.82, 0.63, 0.36) : vec3(0.70, 0.42, 0.33)));
  vec3 roof = h2 < 0.5 ? vec3(0.50, 0.095, 0.055) : (h2 < 0.76 ? vec3(0.62, 0.20, 0.085) : (h2 < 0.9 ? vec3(0.70, 0.44, 0.13) : vec3(0.20, 0.20, 0.205)));
  float tone = 0.9 + 0.2 * fract(vS.x * 71.0);
  if (vTint > 2.5) {
    col = vec3(0.16, 0.085, 0.06);
    glow = vec3(1.0, 0.43, 0.085) * vS.z * 3.4;
  } else if (vTint > 1.5) col *= roof * tone;
  else if (vTint > 0.5) col *= wall * tone;
  // Abandoned places grey, then go green from the top.
  float moss = vS.y * smoothstep(0.25, 0.6, pulp.a + faceN.y * 0.25 - 0.1);
  col = mix(col, vec3(dot(col, vec3(0.34))) * vec3(0.80, 0.78, 0.70) + vec3(0.13, 0.12, 0.10), min(1.0, vS.y * 1.15)); col = mix(col, vec3(0.27, 0.36, 0.12), moss * 0.7);
  col = mix(col, vec3(0.50, 0.42, 0.36), torn);`;

type Batch = { mesh: Mesh<InstancedBufferGeometry>; a: Float32Array; b: Float32Array; n: number; max: number };

export function createBuildings(look: Look, seed: number) {
  const object = new Group(), batches: Record<string, Batch> = {};
  const make = (key: string, base: BufferGeometry, max: number, lean: number) => {
    const g = new InstancedBufferGeometry(); for (const k of Object.keys(base.attributes)) g.setAttribute(k, base.attributes[k]);
    const a = new Float32Array(max * 4), b = new Float32Array(max * 4);
    for (const [n, d] of [['iA', a], ['iB', b]] as const) { const at = new InstancedBufferAttribute(d, 4); at.setUsage(DynamicDrawUsage); g.setAttribute(n, at); }
    g.instanceCount = 0;
    const o = { key: 'b' + lean, vertexColors: true, double: true, vertexPars: VERT_PARS, vertex: vert(lean), fragmentPars: VARY, cut: CUT, color: COLOR };
    const mesh = new Mesh(g, paperMaterial(look, o)); mesh.customDepthMaterial = paperDepth(look, o);
    mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; object.add(mesh);
    batches[key] = { mesh, a, b, n: 0, max };
  };
  make('house', house(), MAX_BUILDINGS, 0.11); make('tent', tent(), MAX_BUILDINGS, 0.11); make('granary', granary(), MAX_BUILDINGS, 0.07);
  make('storey', storey(), 640, 0); make('cap', cap(), MAX_BUILDINGS, 0);
  const all = Object.values(batches), tmp = new Float32Array(8);

  const put = (b: Batch, ...v: number[]) => {
    if (b.n >= b.max) return false;
    const o = b.n++ * 4; tmp.set(v); let changed = false;
    for (let i = 0; i < 4; i++) { if (b.a[o + i] !== tmp[i]) { b.a[o + i] = tmp[i]; changed = true; } if (b.b[o + i] !== tmp[4 + i]) { b.b[o + i] = tmp[4 + i]; changed = true; } }
    if (changed) { b.mesh.geometry.attributes.iA.needsUpdate = true; b.mesh.geometry.attributes.iB.needsUpdate = true; }
    return changed;
  };
  return {
    object,
    update(s: WorldState, tick: number) {
      for (const b of all) b.n = 0;
      for (const b of s.buildings) {
        const p = buildingProgress(b, tick); if (p <= 0) continue;
        const e = effectiveSize(b), y = heightAt(b.x, b.z, seed) - 0.03;
        if (b.kind !== 'tower') { put(batches[b.kind], b.x, y, b.z, b.rot, e, p, b.ruin, b.seed); continue; }
        // Towers are houses that kept going: crooked storeys, each a little smaller.
        const floors = Math.max(2, Math.min(8, b.floors)), standing = b.ruin > 0.25 ? Math.max(1, Math.round(floors * (1 - b.ruin * 0.7))) : floors;
        let yy = y, x = b.x, z = b.z, k = e * 1.06;
        for (let i = 0; i < standing; i++) {
          const local = clamp01(p * (1 + standing * 0.25) - i * 0.25);
          if (local <= 0) break;
          put(batches.storey, x, yy, z, b.rot + (hash2(b.id, i, seed) - 0.5) * 0.24, k, local, i === standing - 1 ? b.ruin : b.ruin * 0.25, (b.seed + i * 0.0007) % 1);
          yy += STOREY_H * k; x += (hash2(b.id, i, seed + 1) - 0.5) * 0.12; z += (hash2(b.id, i, seed + 2) - 0.5) * 0.12; k *= 0.935;
        }
        if (b.ruin <= 0.25) put(batches.cap, x, yy, z, b.rot, k, clamp01(p * 1.6 - 0.6), 0, b.seed);
      }
      for (const b of all) { b.mesh.geometry.instanceCount = b.n; b.mesh.visible = b.n > 0; }
    },
    dispose() { for (const b of all) { b.mesh.geometry.dispose(); (b.mesh.material as { dispose(): void }).dispose(); b.mesh.customDepthMaterial?.dispose(); } object.clear(); },
  };
}
