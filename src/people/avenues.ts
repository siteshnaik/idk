// Hand-laid clay roads. They grow where the pen went, and quietly keep the order they were laid in.
import {
  BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, Mesh, MeshLambertMaterial,
} from 'three';
import type { CreateLayer, Emblem, Frame, Stroke, WorldState } from '../shared/contracts';
import { HALF, PHASE_AT, TICK_HZ } from '../shared/constants';
import { heightAt } from '../shared/terrain';
import { hash2 } from '../shared/rng';

/* ---------- shared by the people layers ---------- */

/** Seconds since first light, on the same scale as PHASE_AT. Negative before the first light. */
export function sinceLight(s: WorldState, time: number): number {
  if (s.phase === 'dawn') return -1;
  const start = s.phase === 'after' ? 1000 : PHASE_AT[s.phase];
  return start + Math.max(0, secondsInPhase(s, time));
}
export function secondsInPhase(s: WorldState, time: number): number {
  const now = Math.abs(time - s.tick / TICK_HZ) > 0.25 ? s.tick / TICK_HZ : time;
  return now - s.phaseTick / TICK_HZ;
}
/** Skipping ahead jumps the story clock; this lets the lanterns race to catch up instead of blinking on. */
export function storyClock(): (f: Frame) => number {
  let last = NaN, shown = -1;
  return (f) => {
    const t = sinceLight(f.state, f.time), gap = f.time - last;
    last = f.time;
    if (!(gap >= 0 && gap < 0.5) || t < shown || t < PHASE_AT.lanterns || f.reduced) shown = t;
    else if (shown >= PHASE_AT.hold - 1) shown = shown > 184 ? t : Math.min(t, shown + gap);
    else shown = Math.min(t, shown + gap * (t - shown > 1 ? 14 : 1) + 1e-4);
    return shown;
  };
}
export const smooth = (x: number, a = 0, b = 1): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export interface Ground { at(x: number, z: number): number }
const grounds = new Map<number, Ground>();
/** heightAt baked to a half-unit grid: exact enough for feet, and cheap for crowds. */
export function ground(seed: number): Ground {
  const old = grounds.get(seed);
  if (old) return old;
  const N = 2 * HALF * 2 + 1, h = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) h[j * N + i] = heightAt(i / 2 - HALF, j / 2 - HALF, seed);
  const g: Ground = {
    at(x, z) {
      const u = Math.min(N - 1.001, Math.max(0, (x + HALF) * 2)), v = Math.min(N - 1.001, Math.max(0, (z + HALF) * 2));
      const i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * N + i;
      return (h[k] * (1 - a) + h[k + 1] * a) * (1 - b) + (h[k + N] * (1 - a) + h[k + N + 1] * a) * b;
    },
  };
  if (grounds.size > 3) grounds.clear();
  grounds.set(seed, g);
  return g;
}

/** When the lantern at fraction f (0..1) of the drawing catches. Index 0 is alone in the dark first. */
export const FIRST_LANTERN = PHASE_AT.lanterns + 1;
const RUN_FROM = PHASE_AT.lanterns + 3.6, RUN_FOR = 17.2, RUN_POW = 0.54;
export function igniteAt(f: number, first: boolean, reduced: boolean): number {
  if (first) return FIRST_LANTERN;
  if (reduced) return PHASE_AT.rise + 2.4 + Math.min(7, Math.floor(f * 8)) * 1.35;
  return RUN_FROM + RUN_FOR * Math.pow(f, RUN_POW);
}
export const IGNITE_GLSL = /* glsl */`
  float igniteAt(float f, float reduced){
    float run = ${RUN_FROM.toFixed(3)} + ${RUN_FOR.toFixed(3)} * pow(max(f, 1e-5), ${RUN_POW.toFixed(3)});
    float steps = ${(PHASE_AT.rise + 2.4).toFixed(3)} + min(7., floor(f * 8.)) * 1.35;
    return mix(run, steps, reduced);
  }`;

/* ---------- roads ---------- */

const PROFILE = [ // across the road: position -1..1, height
  [-1.06, -0.12], [-0.9, 0.1], [-0.5, 0.15], [0, 0.17], [0.5, 0.15], [0.9, 0.1], [1.06, -0.12],
] as const;
const V = PROFILE.length, CAP = 2200, HALF_W = 1.12;

class Road {
  readonly geo = new BufferGeometry();
  private pos = new BufferAttribute(new Float32Array(CAP * V * 3), 3).setUsage(DynamicDrawUsage);
  private nor = new BufferAttribute(new Float32Array(CAP * V * 3), 3).setUsage(DynamicDrawUsage);
  /** x: across -1..1, y: birth second, z: order along the drawing (-1 none) */
  private info = new BufferAttribute(new Float32Array(CAP * V * 3), 3).setUsage(DynamicDrawUsage);
  private idx = new BufferAttribute(new Uint16Array(CAP * (V - 1) * 6), 1).setUsage(DynamicDrawUsage);
  used = 0; private indices = 0;
  constructor() {
    this.geo.setAttribute('position', this.pos);
    this.geo.setAttribute('normal', this.nor);
    this.geo.setAttribute('aInfo', this.info);
    this.geo.setIndex(this.idx);
    this.geo.setDrawRange(0, 0);
  }
  clear() { this.used = 0; this.indices = 0; this.geo.setDrawRange(0, 0); }
  add(joined: boolean): number {
    if (this.used >= CAP) return -1;
    const k = this.used++;
    if (joined) {
      for (let v = 0; v < V - 1; v++) {
        const a = (k - 1) * V + v, b = k * V + v;
        this.idx.array.set([a, a + 1, b, a + 1, b + 1, b], this.indices);
        this.indices += 6;
      }
      this.idx.needsUpdate = true;
      this.geo.setDrawRange(0, this.indices);
    }
    return k;
  }
  /** Lay one cross-section at a point of a polyline. */
  lay(k: number, p: ArrayLike<number>, n: number, i: number, birth: number, g: Ground, width: number, seed: number, sink: number) {
    const X = (j: number) => p[Math.min(n - 1, Math.max(0, j)) * 2], Z = (j: number) => p[Math.min(n - 1, Math.max(0, j)) * 2 + 1];
    const x = (X(i - 1) + 2 * X(i) + X(i + 1)) / 4, z = (Z(i - 1) + 2 * Z(i) + Z(i + 1)) / 4;
    let tx = X(i + 2) - X(i - 2), tz = Z(i + 2) - Z(i - 2);
    const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    const taper = Math.min(1, 0.55 + 0.25 * Math.min(i, n - 1 - i));
    for (let v = 0; v < V; v++) {
      const [w, h] = PROFILE[v], side = w < 0 ? 0 : 1;
      const wob = 0.86 + 0.26 * hash2(i, side, seed) + 0.1 * Math.sin(i * 0.7 + side * 2);
      const off = w * HALF_W * width * wob * taper, px = x - tz * off, pz = z + tx * off;
      const o = (k * V + v) * 3;
      this.pos.array[o] = px; this.pos.array[o + 2] = pz;
      this.pos.array[o + 1] = g.at(px, pz) + h - sink + (hash2(i * 9 + v, 3, seed) - 0.5) * 0.05;
      const e = 0.6, nx = g.at(px - e, pz) - g.at(px + e, pz), nz = g.at(px, pz - e) - g.at(px, pz + e);
      const lean = w * w * w * 0.85, ax = nx / (2 * e) - tz * lean, az = nz / (2 * e) + tx * lean, m = Math.hypot(ax, 1, az);
      this.nor.array[o] = ax / m; this.nor.array[o + 1] = 1 / m; this.nor.array[o + 2] = az / m;
      this.info.array[o] = w; this.info.array[o + 1] = birth; this.info.array[o + 2] = -1;
    }
    this.pos.needsUpdate = this.nor.needsUpdate = this.info.needsUpdate = true;
  }
  /** Tell every section where it falls in the finished drawing, so the lantern light can pass along it. */
  order(e: Emblem) {
    const pts: number[] = []; let run = 0;
    for (const s of e.strokes) for (let i = 0; i < s.length; i += 2) {
      if (i) run += Math.hypot(s[i] - s[i - 2], s[i + 1] - s[i - 1]);
      pts.push(s[i], s[i + 1], run);
    }
    for (let k = 0; k < this.used; k++) {
      const c = (k * V + 3) * 3, x = this.pos.array[c], z = this.pos.array[c + 2];
      let best = 9, f = -1;
      for (let i = 0; i < pts.length; i += 3) {
        const d = (pts[i] - x) ** 2 + (pts[i + 1] - z) ** 2;
        if (d < best - 0.3) { best = d; f = pts[i + 2] / (run || 1); }
      }
      for (let v = 0; v < V; v++) this.info.array[(k * V + v) * 3 + 2] = f;
    }
    this.info.needsUpdate = true;
  }
}

function clayMaterial(old: boolean, u: Record<string, { value: unknown }>): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ color: 0xffffff, transparent: old, depthWrite: !old,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aInfo; uniform float uTime; varying vec3 vInfo; varying vec3 vPos;`)
      .replace('#include <begin_vertex>', `
        float g = clamp((uTime - aInfo.y) / 1.1, 0., 1.);
        g = 1. - pow(1. - g, 3.) * cos(g * 5.);
        vec3 transformed = position; transformed.y -= (1. - g) * .5;
        vInfo = aInfo; vPos = position;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uT, uReduced; uniform vec3 uWarm; varying vec3 vInfo; varying vec3 vPos;
        ${IGNITE_GLSL}
        vec2 h22(vec2 p){ p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.xx + p.yx) * p.xy * 7.13); }
        /** x: distance to the joint between slabs, y: slab id */
        vec2 slabs(vec2 p){
          vec2 c = floor(p), f = p - c; float a = 9., b = 9., id = 0.;
          for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(i, j), o = h22(c + g), r = g + .18 + o * .64 - f;
            float d = dot(r, r);
            if (d < a) { b = a; a = d; id = o.x + o.y; } else if (d < b) b = d;
          }
          return vec2(sqrt(b) - sqrt(a), fract(id * 3.7));
        }
        float bump;`)
      .replace('#include <color_fragment>', `
        vec2 q = vPos.xz * 1.25; q += .12 * sin(q.yx * 2.3);
        vec2 sl = slabs(q);
        float far = smoothstep(.12, .5, fwidth(q.x) + fwidth(q.y));
        float slab = mix(smoothstep(.0, .22, sl.x), .72, far);
        bump = slab * .05 * (1. - far);
        float thumb = .5 + .5 * sin(vPos.x * 1.7 + sin(vPos.z * 1.3) * 2.);
        vec3 clay = mix(vec3(.44, .285, .19), vec3(.55, .40, .28), mix(sl.y, .5, far));
        clay = mix(clay, vec3(.66, .52, .36), thumb * .28);
        vec3 col = mix(vec3(.25, .17, .115), clay, .42 + .58 * slab);
        float edge = smoothstep(.72, 1.02, abs(vInfo.x) + (sl.y - .5) * .25 * (1. - far));
        col = mix(col, vec3(.30, .31, .15), edge * .75);
        ${old ? 'diffuseColor.a = .5 * (1. - edge) * smoothstep(.12, .5, sl.y + .3 * thumb); col = mix(col, vec3(.33,.30,.17), .45);' : ''}
        diffuseColor.rgb = col;`)
      .replace('#include <normal_fragment_maps>', `
        { vec3 sx = dFdx(vViewPosition), sy = dFdy(vViewPosition);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx); float det = dot(sx, r1);
          vec3 grad = sign(det) * (dFdx(bump) * r1 + dFdy(bump) * r2);
          normal = normalize(abs(det) * normal + grad); }`)
      .replace('#include <emissivemap_fragment>', old ? '' : `
        if (vInfo.z >= 0.) {
          float lit = smoothstep(-.1, 1.2, uT - igniteAt(vInfo.z, uReduced));
          float across = .55 + .45 * abs(vInfo.x);
          totalEmissiveRadiance += diffuseColor.rgb * uWarm * lit * across;
        }`);
  };
  m.customProgramCacheKey = () => 'clay' + old;
  return m;
}

export const createAvenues: CreateLayer = () => {
  const clock = storyClock(), group = new Group(), road = new Road(), relic = new Road();
  const u = { uTime: { value: 0 }, uT: { value: -1 }, uReduced: { value: 0 }, uWarm: { value: new Color(1, 0.46, 0.13).multiplyScalar(0.42) } };
  const mats = [clayMaterial(false, u), clayMaterial(true, u)];
  const mesh = new Mesh(road.geo, mats[0]), relicMesh = new Mesh(relic.geo, mats[1]);
  for (const m of [mesh, relicMesh]) { m.frustumCulled = false; m.receiveShadow = true; group.add(m); }
  mesh.renderOrder = 1;
  let seen: { s: Stroke; done: number; ids: number[] }[] = [], lastTick = -1, version = -1;
  let emblem: Emblem | null = null, ordered = 0, old: Float32Array[] | null = null, seed = NaN;

  function sync(s: WorldState) {
    const strokes = s.path.strokes;
    if (s.tick < lastTick || s.seed !== seed || seen.length > strokes.length || seen.some((q, i) => q.s !== strokes[i] || strokes[i].n < q.done)) {
      road.clear(); seen = []; version = -1; emblem = null; old = seed === s.seed ? old : null;
    }
    lastTick = s.tick; seed = s.seed;
    const g = ground(s.seed);
    if (old !== s.oldRoads) {
      old = s.oldRoads; relic.clear();
      for (const p of old) for (let i = 0; i < p.length / 2; i++) {
        const k = relic.add(i > 0);
        if (k >= 0) relic.lay(k, p, p.length / 2, i, -9, g, 0.9, s.seed + 5, 0.07);
      }
    }
    if (version !== s.path.version) {
      version = s.path.version;
      for (let k = 0; k < strokes.length; k++) {
        const st = strokes[k], q = (seen[k] ??= { s: st, done: 0, ids: [] });
        if (q.done === st.n) continue;
        for (let i = Math.max(0, q.done - 3); i < st.n; i++) {
          if (i >= q.done) q.ids[i] = road.add(i > 0);
          if (q.ids[i] >= 0) road.lay(q.ids[i], st.pts, st.n, i, st.ticks[i] / TICK_HZ, g, 1, s.seed + k * 13, k * 0.004);
        }
        q.done = st.n; ordered = -1;
      }
    }
    // Only the reveal needs the order, and sorting is too slow to redo for every new stone.
    const drawn = s.phase !== 'living' && s.phase !== 'preparing';
    if (drawn && s.emblem && (s.emblem !== emblem || ordered !== road.used)) { emblem = s.emblem; ordered = road.used; road.order(emblem); }
  }
  return {
    object: group,
    update(f: Frame) {
      sync(f.state);
      u.uTime.value = f.time; u.uT.value = clock(f); u.uReduced.value = f.reduced ? 1 : 0;
      relicMesh.visible = relic.used > 0; mesh.visible = road.used > 1;
    },
    setQuality() { /* one cheap mesh at every tier */ },
    dispose() { road.geo.dispose(); relic.geo.dispose(); for (const m of mats) m.dispose(); group.clear(); },
  };
};
