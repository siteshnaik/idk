// The people: thumb-sized clay teardrops in folded paper hats. They hop, stare, dance, panic and carry lanterns.
// Every pose is worked out from the world and the clock, twelve times a second, like stop motion.
import { campfires } from '../render/buildings';
import {
  BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedBufferGeometry,
  Mesh, MeshLambertMaterial, PlaneGeometry, ShaderMaterial,
} from 'three';
import type { Building, CreateLayer, Emblem, Frame, Quality, Stroke, WorldState } from '../shared/contracts';
import { PHASE_AT, TICK_HZ } from '../shared/constants';
import { hash2 } from '../shared/rng';
import { isLand } from '../shared/terrain';
import { type Ground, ground, igniteAt, secondsInPhase, sinceLight, smooth } from './avenues';
import { type Lanterns, lanternCap, planLanterns } from './lanterns';
import { MONUMENT, MONUMENT_CLEAR } from './monument';

const FPS = 12, TAU = Math.PI * 2, FIRSTS = 12, CREW = 5, MAX = 1400, SLOTS = 4;
const PART = { body: 0, armL: 1, armR: 2, head: 3, eye: 4, hat: 5, lantern: 6, clay: 7, pole: 8 };
const CARRY = { none: 0, lantern: 1, clay: 2, pole: 3 };

/* ---------- the model ---------- */

function model(fine: boolean): BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], part: number[] = [];
  type P3 = [number, number, number];
  const tri = (v: P3[], n: P3[] | null, c: P3, p: number) => {
    const [a, b, d] = v, u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const f: P3 = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...f) || 1;
    for (let i = 0; i < 3; i++) { pos.push(...v[i]); nor.push(...(n ? n[i] : [f[0] / l, f[1] / l, f[2] / l] as P3)); col.push(...c); part.push(p); }
  };
  const lathe = (prof: [number, number][], segs: number, c: P3, p: number, cy: number) => {
    const at = (r: number, k: number): P3 => { const a = k / segs * TAU + 0.3; return [Math.sin(a) * prof[r][0], prof[r][1], Math.cos(a) * prof[r][0]]; };
    const norm = (r: number, k: number): P3 => {
      const a = k / segs * TAU + 0.3, A = prof[Math.max(0, r - 1)], B = prof[Math.min(prof.length - 1, r + 1)];
      const nr = B[1] - A[1], ny = A[0] - B[0], l = Math.hypot(nr, ny) || 1;
      return [Math.sin(a) * nr / l, ny / l, Math.cos(a) * nr / l];
    };
    void cy;
    for (let r = 0; r < prof.length - 1; r++) for (let k = 0; k < segs; k++) {
      if (prof[r + 1][0] > 0) tri([at(r, k), at(r + 1, k + 1), at(r + 1, k)], [norm(r, k), norm(r + 1, k + 1), norm(r + 1, k)], c, p);
      if (prof[r][0] > 0) tri([at(r, k), at(r, k + 1), at(r + 1, k + 1)], [norm(r, k), norm(r, k + 1), norm(r + 1, k + 1)], c, p);
    }
  };
  // A teardrop: heavy at the bottom, pinched where a thumb and finger met.
  lathe(fine ? [[0.24, 0], [0.335, 0.11], [0.33, 0.25], [0.245, 0.45], [0.13, 0.66], [0, 0.74]] : [[0.27, 0], [0.335, 0.2], [0.2, 0.52], [0, 0.74]],
    fine ? 9 : 6, [1, 1, 1], PART.body, 0);
  const hy = 0.84, hr = 0.245;
  lathe((fine ? [-0.95, -0.5, 0, 0.5, 0.95] : [-0.9, 0, 0.9]).map((s): [number, number] => [Math.sqrt(1 - s * s) * hr, hy + s * hr]), fine ? 9 : 6, [1.08, 1.06, 1.04], PART.head, hy);
  // Eyes: two dots, set wide and low so they read as faces from far away.
  for (const s of [-1, 1]) {
    const a = s * 0.44, y = 0.0, e = (dx: number, dy: number): P3 => {
      const q = a + dx, z = Math.sqrt(Math.max(0, hr * hr - (y + dy) ** 2)) + 0.012;
      return [Math.sin(q) * z, hy + y + dy, Math.cos(q) * z];
    };
    const n = fine ? 6 : 4, rx = 0.235, ry = 0.066;
    for (let k = 0; k < n - 2; k++) {
      const v = (j: number) => e(Math.cos(j / n * TAU) * rx, Math.sin(j / n * TAU) * ry);
      tri([v(0), v(k + 1), v(k + 2)], null, [0.045, 0.03, 0.03], PART.eye);
    }
  }
  // Folded paper boat hat: a turned-up brim and one sharp crease.
  const L: P3 = [-0.37, 1.0, 0], R: P3 = [0.37, 1.0, 0], F: P3 = [0, 0.93, 0.27], B: P3 = [0, 0.93, -0.27];
  const T1: P3 = [-0.1, 1.37, 0], T2: P3 = [0.1, 1.37, 0], cream: P3 = [1, 1, 1], fold: P3 = [0.8, 0.76, 0.72];
  tri([L, F, T1], null, cream, PART.hat); tri([F, R, T2], null, cream, PART.hat); tri([F, T2, T1], null, [0.93, 0.92, 0.9], PART.hat);
  tri([R, B, T2], null, fold, PART.hat); tri([B, L, T1], null, fold, PART.hat); tri([B, T1, T2], null, fold, PART.hat);
  if (fine) { // the brim
    const l2: P3 = [-0.40, 1.10, 0.02], r2: P3 = [0.40, 1.10, 0.02], f2: P3 = [0, 1.07, 0.30], b2: P3 = [0, 1.07, -0.30];
    tri([L, F, f2], null, cream, PART.hat); tri([L, f2, l2], null, cream, PART.hat);
    tri([F, R, r2], null, cream, PART.hat); tri([F, r2, f2], null, cream, PART.hat);
    tri([R, B, b2], null, fold, PART.hat); tri([R, b2, r2], null, fold, PART.hat);
    tri([B, L, l2], null, fold, PART.hat); tri([B, l2, b2], null, fold, PART.hat);
  }
  // Stick arms, hanging from the shoulder; the shader swings them.
  for (const s of [-1, 1]) {
    const x = s * 0.19, y = 0.5, w = 0.046, len = 0.4, p = s < 0 ? PART.armL : PART.armR, c: P3 = [0.24, 0.13, 0.08];
    const k = (i: number, yy: number, q: number): P3 => [x + Math.cos(i / 3 * TAU) * q, yy, Math.sin(i / 3 * TAU) * q];
    for (let i = 0; i < 3; i++) {
      tri([k(i, y, w), k(i + 1, y, w), k(i + 1, y - len, w * 0.7)].reverse() as P3[], null, c, p);
      tri([k(i, y, w), k(i + 1, y - len, w * 0.7), k(i, y - len, w * 0.7)].reverse() as P3[], null, c, p);
    }
  }
  const g = new BufferGeometry();
  const set = (k: string, a: number[], n: number) => g.setAttribute(k, new BufferAttribute(new Float32Array(a), n));
  set('position', pos, 3); set('normal', nor, 3); set('color', col, 3); set('aPart', part, 1);
  return g;
}
/** Things they carry: an unlit lantern, a lump of clay, the surveyor's flag. */
function parcels(): BufferGeometry {
  const pos: number[] = [], col: number[] = [], part: number[] = [];
  const box = (x: number, y: number, z: number, w: number, h: number, top: number, c: number[], p: number, n = 5) => {
    const k = (i: number, yy: number, r: number) => [x + Math.cos(i / n * TAU) * r, yy, z + Math.sin(i / n * TAU) * r];
    for (let i = 0; i < n; i++) {
      pos.push(...k(i, y, w), ...k(i + 1, y + h, top), ...k(i + 1, y, w), ...k(i, y, w), ...k(i, y + h, top), ...k(i + 1, y + h, top));
      pos.push(...k(i, y + h, top), x, y + h + top * 0.35, z, ...k(i + 1, y + h, top));
      for (let j = 0; j < 9; j++) { col.push(...c); part.push(p); }
    }
  };
  box(0, 0.42, 0.42, 0.13, 0.2, 0.2, [0.80, 0.68, 0.5], PART.lantern, 6); box(0, 0.62, 0.42, 0.2, 0.2, 0.11, [0.80, 0.68, 0.5], PART.lantern, 6);
  box(0, 1.38, 0.02, 0.26, 0.16, 0.2, [0.55, 0.27, 0.15], PART.clay); box(0.05, 1.52, 0, 0.17, 0.12, 0.1, [0.60, 0.31, 0.18], PART.clay);
  box(0.4, 0, 0.12, 0.03, 1.95, 0.03, [0.24, 0.13, 0.08], PART.pole, 3);
  for (const s of [0, 1]) {
    const v = [[0.42, 1.92, 0.12], [0.98, 1.74, 0.16], [0.42, 1.52, 0.12]]; if (s) v.reverse();
    for (const q of v) { pos.push(...q); col.push(0.72, 0.22, 0.15); part.push(PART.pole); }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  g.setAttribute('aPart', new BufferAttribute(new Float32Array(part), 1));
  g.computeVertexNormals();
  return g;
}

const POSE_VERTEX = /* glsl */`
  float C = cos(aRot.x), S = sin(aRot.x), Cr = cos(aRot.y), Sr = sin(aRot.y), Cp = cos(aRot.z), Sp = sin(aRot.z);
  mat3 turn = mat3(C, 0., -S, 0., 1., 0., S, 0., C) * mat3(Cr, Sr, 0., -Sr, Cr, 0., 0., 0., 1.) * mat3(1., 0., 0., 0., Cp, Sp, 0., -Sp, Cp);
  vec3 P = position, N = normal;
  if (aPart > .5 && aPart < 2.5) {            // arms
    float left = aPart < 1.5 ? 1. : -1., a = (left > 0. ? aPose.x : aPose.y);
    vec3 o = vec3(-.19 * left, .5, 0.); float c = cos(a * left), s = -sin(a * left);
    mat3 m = mat3(c, s, 0., -s, c, 0., 0., 0., 1.); P = o + m * (P - o); N = m * N;
  } else if (aPart > 2.5 && aPart < 5.5) {    // head, eyes, hat
    if (aPart > 3.5 && aPart < 4.5) P.y = mix(.835, P.y, aLook.w);
    if (aPart > 4.5) {
      float h = aPose.z, c = cos(h * 5.), s = sin(h * 5.);
      if (h > .001) { P.y -= 1.1; P.xy = mat2(c, s, -s, c) * P.xy; N.xy = mat2(c, s, -s, c) * N.xy; P += vec3(h * .75, 1.1 + 3.6 * h * (1.05 - h) - h * 1.02, -h * .3); }
    }
    float c = cos(-aPose.w), s = sin(-aPose.w); vec3 o = vec3(0., .70, 0.); mat3 m = mat3(1., 0., 0., 0., c, s, 0., -s, c);
    if (aPart < 4.5 || aPose.z < .001) { P = o + m * (P - o); N = m * N; }
  } else if (aPart > 5.5 && abs(aPart - 5. - aRot.w) > .5) P = vec3(0., .5, 0.);
  P.y *= aAt2.x; P.xz *= aAt2.y;
  vec3 at = aAt.xyz + turn * P * aAt.w; N = turn * N;`;

function clay(carried: boolean): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aPart; attribute vec4 aAt, aRot, aPose, aLook; attribute vec2 aAt2; varying vec3 vTint; varying float vGlow;`)
      .replace('#include <beginnormal_vertex>', `${POSE_VERTEX}\nvec3 objectNormal = N;`)
      .replace('#include <begin_vertex>', `vec3 transformed = at;
        vec3 body = aLook.x < .24 ? vec3(.50, .19, .09) : aLook.x < .44 ? vec3(.60, .31, .12) : aLook.x < .58 ? vec3(.36, .10, .07)
          : aLook.x < .72 ? vec3(.25, .30, .14) : aLook.x < .86 ? vec3(.20, .24, .31) : vec3(.66, .46, .30);
        body *= .88 + .24 * fract(aLook.x * 37.);
        vec3 hat = aLook.y < .72 ? vec3(.93, .83, .67) : aLook.y < .86 ? vec3(.85, .55, .24) : vec3(.70, .28, .19);
        bool skin = aPart < .5 || (aPart > 2.5 && aPart < 3.5);
        vTint = ${carried ? 'vec3(1.)' : 'skin ? body * (aPart < .5 ? mix(.72, 1.05, smoothstep(0., .45, position.y)) : 1.1) : aPart > 4.5 ? hat : vec3(1.)'};
        vGlow = aLook.z * (.3 + .9 * smoothstep(-.5, .9, normal.z)) * mix(1.1, .7, smoothstep(.2, 1.2, position.y));`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTint; varying float vGlow;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vTint;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += diffuseColor.rgb * vec3(1., .56, .22) * vGlow;');
  };
  m.customProgramCacheKey = () => 'folk' + carried;
  return m;
}

/* ---------- the layer ---------- */

interface Home { x: number; z: number; born: number; stroke: Stroke | null; j: number; since: number }
interface Pose { x: number; z: number; y: number; yaw: number; roll: number; pitch: number; size: number; tall: number; wide: number;
  armL: number; armR: number; hat: number; tilt: number; eyes: number; glow: number; carry: number; shade: number }
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const pop = (x: number) => { const t = Math.min(1, Math.max(0, x)) - 1; return x <= 0 ? 0 : 1 + 2.3 * t * t * t + 1.3 * t * t; };

export const createCitizens: CreateLayer = (ctx) => {
  const group = new Group();
  const buffer = (n: number) => new InstancedBufferAttribute(new Float32Array(MAX * n), n).setUsage(DynamicDrawUsage);
  const make = () => ({ aAt: buffer(4), aRot: buffer(4), aPose: buffer(4), aLook: buffer(4), aAt2: buffer(2) });
  type Rows = ReturnType<typeof make>;
  const dress = (src: BufferGeometry, rows: Rows) => {
    const g = new InstancedBufferGeometry();
    for (const k of Object.keys(src.attributes)) g.setAttribute(k, src.attributes[k]);
    for (const [k, a] of Object.entries(rows)) g.setAttribute(k, a);
    g.instanceCount = 0; return g;
  };
  const rows = [make(), make(), make()];              // near folk, everyone else, parcels
  const geos = [dress(model(true), rows[0]), dress(model(false), rows[1]), dress(parcels(), rows[2])];
  const counts = [0, 0, 0], limits = [150, MAX, 700];
  const skin = clay(false), goods = clay(true);
  const meshes = geos.map((g, i) => new Mesh(g, i < 2 ? skin : goods));
  // One soft long shadow each, thrown away from the lamp.
  const shadeAt = buffer(4), shadeTo = buffer(4), shadeGeo = new InstancedBufferGeometry(), plane = new PlaneGeometry(2, 2);
  shadeGeo.index = plane.index; shadeGeo.setAttribute('position', plane.attributes.position);
  shadeGeo.setAttribute('aS', shadeAt); shadeGeo.setAttribute('aD', shadeTo); shadeGeo.instanceCount = 0;
  const shade = new ShaderMaterial({ transparent: true, depthWrite: false, side: 2, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    uniforms: { uInk: { value: new Color(0x120a1c) } },
    vertexShader: `attribute vec4 aS, aD; varying vec2 vP; varying float vA;
      void main(){ vP = position.xy; vA = aS.w; vec2 dir = aD.xy; float len = aD.z, r = aD.w;
        vec2 o = dir * (position.y * (r + len * .5) + len * .5) + vec2(-dir.y, dir.x) * position.x * r;
        gl_Position = projectionMatrix * viewMatrix * vec4(aS.x + o.x, aS.y, aS.z + o.y, 1.); }`,
    fragmentShader: `uniform vec3 uInk; varying vec2 vP; varying float vA;
      void main(){ float r = length(vP); gl_FragColor = vec4(uInk, vA * (1. - smoothstep(.35, 1., r)) * mix(1., .45, vP.y * .5 + .5));
      #include <colorspace_fragment>
      }` });
  const shades = new Mesh(shadeGeo, shade); shades.renderOrder = 2;
  meshes.forEach((m) => { m.receiveShadow = true; });
  for (const m of [shades, ...meshes]) { m.frustumCulled = false; group.add(m); }

  let quality: Quality = ctx.quality, homes: Home[] = [], roof: Building[] | null = null, pathVersion = -1, lastTick = -1, stroke0: Stroke | null = null;
  let lastStep = NaN, lastState: WorldState | null = null;
  let spin = 0, lastPhase = NaN;
  let firsts: { x: number; z: number }[] = [], waver = -1, firstSeed = NaN, waverKey = '';
  let jobs: Int32Array = new Int32Array(0), jobsFor: Emblem | null = null, jobsN = 0, jobsCap = 0;
  const cells = new Map<number, number[]>();
  const cell = (x: number, z: number) => Math.floor((x + 64) / 4) * 64 + Math.floor((z + 64) / 4);
  const p: Pose = { x: 0, z: 0, y: 0, yaw: 0, roll: 0, pitch: 0, size: 1, tall: 1, wide: 1, armL: 0, armR: 0, hat: 0, tilt: 0, eyes: 1, glow: 0, carry: 0, shade: 1 };

  /** Where each household meets the road. Settled once and then never changed, so nobody jumps. */
  function sync(s: WorldState) {
    const B = s.buildings;
    if (roof !== B || s.tick < lastTick || homes.length > B.length || (s.path.strokes[0] ?? null) !== stroke0 && stroke0) { homes = []; pathVersion = -1; cells.clear(); }
    roof = B; lastTick = s.tick; stroke0 = s.path.strokes[0] ?? null;
    for (let i = homes.length; i < B.length; i++) {
      const b = B[i];
      homes.push({ x: b.x, z: b.z, born: Math.max(0, b.bornTick) / TICK_HZ, stroke: null, j: 0, since: 0 });
      const c = cell(b.x, b.z), l = cells.get(c); if (l) l.push(i); else cells.set(c, [i]);
      pathVersion = -1;
    }
    if (pathVersion === s.path.version) return;
    pathVersion = s.path.version;
    for (const h of homes) {
      if (h.stroke) continue;
      search: for (const st of s.path.strokes) for (let i = 0; i < st.n - 1; i++) {
        const d = (st.pts[i * 2] - h.x) ** 2 + (st.pts[i * 2 + 1] - h.z) ** 2;
        if (d > 72) continue;
        const e = (st.pts[i * 2 + 2] - h.x) ** 2 + (st.pts[i * 2 + 3] - h.z) ** 2;
        if (e < d) continue; // still getting closer
        h.stroke = st; h.j = i; h.since = Math.max(h.born, st.ticks[i + 1] / TICK_HZ); break search;
      }
    }
  }
  /** Twelve early risers spread over the island, so someone is always close to the first light. */
  function wake(s: WorldState) {
    if (firstSeed !== s.seed) {
      firstSeed = s.seed; firsts = [];
      const fires = campfires(s, s.tick);
      for (let i = 0; i < FIRSTS; i++) {
        const r = 34 * Math.sqrt((i + 0.35) / FIRSTS), a = i * 2.39996 + hash2(1, 3, s.seed) * TAU;
        const fire = i < 4 && fires.length ? fires[i % fires.length] : null, side = a + (i >> 1) * 2.2, near = 2.7 + hash2(i, 6, s.seed) * 1.1;
        if (fire) { firsts.push({ x: fire.x + Math.cos(side) * near, z: fire.z + Math.sin(side) * near }); continue; }
        firsts.push({ x: Math.cos(a) * r + hash2(i, 4, s.seed) * 2, z: Math.sin(a) * r + hash2(i, 5, s.seed) * 2 });
      }
    }
    const has = s.path.traceN > 0, x = has ? s.path.trace[0] : s.light.x, z = has ? s.path.trace[1] : s.light.z, key = `${s.seed},${has},${x},${z}`;
    if (key !== waverKey || waver < 0) {
      waverKey = key; let best = 1e9;
      firsts.forEach((f, i) => { const d = (f.x - x) ** 2 + (f.z - z) ** 2; if (d < best) { best = d; waver = i; } });
    }
    return { x, z };
  }
  /** Lantern by lantern in path order, the nearest free pair of hands. Order keeps earlier choices stable while the drawing grows. */
  function assign(s: WorldState, L: Lanterns, n: number) {
    if (jobsFor === s.emblem && jobsN === n && jobsCap === L.n) return;
    jobsFor = s.emblem; jobsN = n; jobsCap = L.n;
    jobs = new Int32Array(MAX + 300).fill(-1);
    const total = homes.length * SLOTS, taken = new Uint8Array(total);
    for (let k = 0; k < L.n; k++) {
      let best = 900, who = -1;
      for (let b = 0; b < homes.length; b++) {
        if (!able(s, b)) continue;
        const d = (homes[b].x - L.x[k]) ** 2 + (homes[b].z - L.z[k]) ** 2;
        if (d >= best) continue;
        for (let q = 0; q < SLOTS; q++) if (!taken[b * SLOTS + q] && present(b, q, n) > 0.5) { best = d; who = b * SLOTS + q; break; }
      }
      if (who >= 0) { taken[who] = 1; if (who < jobs.length) jobs[who] = k; }
    }
  }
  const able = (s: WorldState, b: number) => s.buildings[b].ruin <= 0;
  /** Fewer people per house when the budget is tight; they leave gently, not all at once. */
  const present = (b: number, q: number, n: number) => Math.min(1, Math.max(0, ((n - FIRSTS - CREW) / Math.max(1, homes.length) - q - hash2(b, q, 11)) * 4 + (homes.length * SLOTS <= n ? 9 : 0)));

  function write(g: Ground, light: { x: number; z: number; k: number }, near: boolean, id: number, seed: number) {
    if (p.size < 0.02) return;
    const y = g.at(p.x, p.z), r = near && counts[0] < limits[0] ? 0 : 1, sz = p.size * (1.1 + 0.24 * hash2(id, 21, seed));
    const put = (R: Rows, i: number) => {
      R.aAt.setXYZW(i, p.x, y + p.y, p.z, sz); R.aRot.setXYZW(i, p.yaw, p.roll, p.pitch, p.carry);
      R.aPose.setXYZW(i, p.armL, p.armR, p.hat, p.tilt); R.aLook.setXYZW(i, hash2(id, 22, seed), hash2(id, 23, seed), p.glow, p.eyes);
      R.aAt2.setXY(i, p.tall, p.wide);
    };
    if (counts[0] + counts[1] >= MAX) return;
    const at = counts[0] + counts[1];
    put(rows[r], counts[r]++);
    if (p.carry && counts[2] < limits[2]) put(rows[2], counts[2]++);
    let dx = p.x - light.x + 24, dz = p.z - light.z + 5; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const lean = light.k * 1.25 * sz / (1 + p.y * 0.8), slope = g.at(p.x + dx * lean * 0.5, p.z + dz * lean * 0.5);
    shadeAt.setXYZW(at, p.x, Math.max(y, slope) + 0.07, p.z, (0.30 + 0.32 * light.k) / (1 + p.y * 1.2) * p.shade);
    shadeTo.setXYZW(at, dx, dz, lean, 0.38 * sz);
  }
  const rest = () => { p.y = p.roll = p.pitch = p.hat = p.tilt = p.glow = p.carry = 0; p.size = p.tall = p.wide = p.eyes = p.shade = 1; p.armL = p.armR = 0.78; };
  /** One hop: up, stretch, land, squash. */
  const hop = (phase: number, h: number) => {
    const u = phase - Math.floor(phase), a = Math.sin(Math.PI * Math.min(1, u / 0.72));
    p.y = u < 0.72 ? a * h : 0;
    const sq = u < 0.72 ? 1 + a * 0.12 * Math.min(1, h * 4) : 1 - 0.2 * Math.sin((u - 0.72) / 0.28 * Math.PI) * Math.min(1, h * 4);
    p.tall *= sq; p.wide *= 1 / Math.sqrt(sq);
  };

  function draw(f: Frame, T: number) {
    const s = f.state, g = ground(s.seed), m = s.mood, seed = s.seed, t = sinceLight(s, T), calm = f.reduced ? 0.3 : 1;
    counts[0] = counts[1] = counts[2] = 0;
    sync(s);
    const first = wake(s), n = Math.min(quality.citizens, MAX - 20), sun = f.light;
    const lit = (x: number, z: number) => sun.intensity * Math.exp(-((x - sun.x) ** 2 + (z - sun.z) ** 2) / 98);
    const shadeLight = { x: sun.x, z: sun.z, k: 0 };
    const L = t >= PHASE_AT.preparing ? planLanterns(s, lanternCap(quality)) : null;
    if (L) assign(s, L, n);
    const eye = L && L.n && t > 138 ? { x: L.x[0], z: L.z[0] } : sun;
    const home = s.phase === 'after' ? secondsInPhase(s, T) : 0;
    const dPhase = m.dancePhase - lastPhase;
    spin = dPhase >= 0 && dPhase < 0.5 ? spin + dPhase * m.danceDir : m.dancePhase * m.danceDir; lastPhase = m.dancePhase;
    const beat = m.dancePhase * 1.55, night = m.dark;
    let gathered = 0; // places taken around the first lantern

    /** Shared by everyone who is awake: greet the light, flee it, or dance around it. */
    const react = (id: number, h: number, h2: number) => {
      const l = lit(p.x, p.z), moving = p.y > 0.001 || p.tall !== 1;
      // Dancing.
      const far = Math.hypot(p.x - m.danceX, p.z - m.danceZ), w = m.dance * smooth(34 - far, 0, 10) * (h2 < 0.86 ? 1 : 0);
      const wd = smooth(w, h * 0.35, h * 0.35 + 0.5);
      if (wd > 0) {
        const ring = Math.floor(h * 5) % 4, r = Math.max(4.5, m.danceR) + ring * 1.75 + (ring - 1) * 0.1, places = Math.max(10, Math.floor(TAU * r / 1.25));
        const a = Math.floor(((id * 0.61803) % 1) * places) / places * TAU + spin * (f.reduced ? 0 : 0.36) * (ring % 2 ? 0.9 : 1);
        p.x = mix(p.x, m.danceX + Math.cos(a) * r, wd); p.z = mix(p.z, m.danceZ + Math.sin(a) * r, wd);
        if (wd > 0.4) {
          const step = Math.floor(beat * 2 + ring) % 4, face = Math.atan2(-Math.cos(a), -Math.sin(a)), along = Math.atan2(-Math.sin(a) * m.danceDir, Math.cos(a) * m.danceDir);
          rest(); p.yaw = f.reduced ? face : step < 2 ? along : face;
          const up = step % 2 ? 2.7 : 1.9; p.armL = p.armR = f.reduced ? 1.6 : up;
          p.roll = Math.sin(beat * Math.PI * 2 + ring) * 0.2 * calm; hop(beat * 2, 0.42 * calm); p.tilt = 0.25;
        }
      }
      // Panic: outwards, arms up, hats off.
      const dx = p.x - sun.x, dz = p.z - sun.z, d = Math.hypot(dx, dz) || 1, fear = m.panic * smooth(40 - d, 0, 18) * (1 - wd);
      if (fear > 0.02) {
        const a = Math.atan2(dx, dz) + (h - 0.5) * 1.5, run = fear * (3.5 + 5 * h2) * (f.reduced ? 0 : 1), zig = Math.sin(T * 9 + id * 2.1) * 0.35 * fear * calm;
        p.x += Math.sin(a) * run + Math.cos(a) * zig; p.z += Math.cos(a) * run - Math.sin(a) * zig;
        if (fear > 0.12) {
          rest();
          if (f.reduced || h2 > 0.82) { p.tall = 0.72; p.wide = 1.15; p.armL = p.armR = 2.6; p.yaw = a; p.eyes = 0.2; } // hides where they stand
          else {
            p.yaw = a + Math.sin(T * 13 + id) * 0.35; hop(T * 3.6 + h, 0.5); p.pitch = 0.22; p.roll = Math.sin(T * 11 + id) * 0.16;
            p.armL = 2.5 + 0.5 * Math.sin(T * 26 + id); p.armR = 2.5 + 0.5 * Math.cos(T * 26 + id); p.eyes = 1.35;
          }
          if (h2 < 0.55) p.hat = smooth(fear, 0.12, 0.95);
        }
        return;
      }
      if (wd > 0.4 || l < 0.22) return;
      // Awe: standing people turn, look up, and now and then wave.
      if (!moving) {
        p.yaw = Math.atan2(sun.x - p.x + 1e-3, sun.z - p.z + 5); p.tilt = 0.42 * smooth(l, 0.2, 0.6);
        const turn = (T * 0.16 + h * 7) % 1;
        if (turn < 0.3) greet(T * 2.4 + h);
        else if (h2 > 0.6) hop(T * 1.7 + h, 0.16 * calm);
      } else p.tilt = 0.25 * l;
    };
    const greet = (phase: number) => { p.armR = 2.55 + Math.sin(phase * TAU) * 0.5 * (f.reduced ? 0.3 : 1); p.roll = 0.06; hop(phase * 0.8, 0.13 * calm); };
    /** Keep out of walls. */
    const clear = (x: number, z: number, out: { x: number; z: number }) => {
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const k of cells.get(cell(x + i * 4, z + j * 4)) ?? []) {
        const b = s.buildings[k]; if (b.foldTick >= 0) continue;
        const r = 1.05 * b.size * Math.min(1, Math.max(0, T - homes[k].born)) + 0.3, dx = x - b.x, dz = z - b.z, d = Math.hypot(dx, dz);
        if (d < r) { const q = r / (d || 1); x = b.x + (dx || 0.01) * q; z = b.z + dz * q; }
      }
      if (s.monument) { const dx = x - MONUMENT.x, dz = z - MONUMENT.z, d = Math.hypot(dx, dz); if (d < MONUMENT_CLEAR) { const q = MONUMENT_CLEAR / (d || 1); x = MONUMENT.x + (dx || 0.01) * q; z = MONUMENT.z + dz * q; } }
      out.x = x; out.z = z;
    };
    const finish = (id: number) => {
      clear(p.x, p.z, p);
      const r = Math.hypot(p.x, p.z); if (r > 43 && !isLand(p.x * 1.04, p.z * 1.04, seed)) { p.x *= 42 / r; p.z *= 42 / r; }
      shadeLight.k = lit(p.x, p.z) * Math.max(0, Math.cos(p.roll));
      write(g, shadeLight, Math.hypot(p.x - eye.x, p.z - eye.z) < 17 || id < FIRSTS, id, seed);
    };

    /* the first twelve */
    const leave = smooth(t, 13, 20), trace = s.path.trace, known = Math.min(s.path.traceN, 90);
    if (leave < 1) firsts.forEach((o, i) => {
      rest();
      const h = hash2(i, 31, seed), d = Math.hypot(o.x - first.x, o.z - first.z), me = i === waver;
      // Whoever the light touches wakes, and says hello.
      let touched = 99;
      for (let j = 0; j < known; j++) if ((trace[j * 2] - o.x) ** 2 + (trace[j * 2 + 1] - o.z) ** 2 < 90) { touched = j * 0.2 + 0.2 + h * 0.3; break; }
      const up = me ? 0.35 : Math.min(touched, 4 + d / 6 + h), k = smooth(t, up, up + 0.45);
      p.x = o.x; p.z = o.z; p.size = (1 - leave) * (me ? 1.25 : 1.1); p.glow = 0.35 * (1 - k); p.yaw = h * TAU;
      // Asleep on one side, breathing slowly.
      const breath = f.reduced ? 0 : Math.sin(T * 1.6 + h * 9) * 0.07;
      p.roll = (1 - k) * 1.1 * (h > 0.5 ? 1 : -1); p.y = (1 - k) * 0.26; p.eyes = k < 0.6 ? 0.12 : 1; p.wide = 1 + breath; p.armL = p.armR = 0.15; p.tilt = -0.25 * (1 - k);
      if (k >= 1) {
        if (me) {
          // Hurries into the light and waves: the first thing that happens on the island.
          const go = smooth(t, up + 0.45, up + 0.55 + Math.min(1.1, d / 9)), stop = Math.max(0, d - 2.6);
          const ux = (first.x - o.x) / (d || 1), uz = (first.z - o.z) / (d || 1);
          p.x += ux * stop * go; p.z += uz * stop * go;
          if (go < 1 && stop > 0.4) { p.yaw = Math.atan2(ux, uz); hop(t * 3, 0.45 * calm); p.armL = p.armR = 1.2; }
          else { p.yaw = 0.1; p.tilt = 0.38; greet(t * 2.2); p.armL = 0.9; if (t % 3 < 1.2) p.armL = p.armR; }
        } else if (t - up < 5 && m.panic < 0.1) { p.yaw = 0.15 + (h - 0.5) * 0.6; p.tilt = 0.35; greet(t * 2 + h); p.armL = h > 0.5 ? p.armR : 0.9; }
        else react(i, h, 0.5);
        if (me && m.panic > 0.1) react(i, h, 0.3);
      }
      finish(i);
    });

    /* surveyor and clay-carriers, just ahead of the road */
    const busy = smooth(t, 3.2, 4.2) * (1 - smooth(t, 121, 124)), crewStroke = s.path.strokes[s.path.strokes.length - 1];
    if (busy > 0 && crewStroke && crewStroke.n > 1) for (let c = 0; c < CREW; c++) {
      rest();
      const back = c ? 1 + c * 2.3 : 0, at = Math.max(0, crewStroke.n - 1 - back), a = Math.floor(at), b = Math.min(crewStroke.n - 1, a + 1), q = at - a, P = crewStroke.pts;
      const x = c ? mix(P[a * 2], P[b * 2], q) : s.path.pen.x, z = c ? mix(P[a * 2 + 1], P[b * 2 + 1], q) : s.path.pen.z;
      const a0 = Math.max(0, a - 1), dx = P[b * 2] - P[a0 * 2], dz = P[b * 2 + 1] - P[a0 * 2 + 1], dl = Math.hypot(dx, dz) || 1, side = c % 2 ? 0.5 : -0.5;
      p.x = x - dz / dl * side * (c ? 1 : 0); p.z = z + dx / dl * side * (c ? 1 : 0); p.yaw = Math.atan2(dx, dz); p.size = busy;
      const age = T - crewStroke.ticks[crewStroke.n - 1] / TICK_HZ;
      p.carry = c ? CARRY.clay : CARRY.pole; p.armL = p.armR = c ? 2.8 : 0.9;
      if (age < 1.2) hop(T * 2.6 + c * 0.37, 0.3 * calm); else { p.yaw = Math.atan2(sun.x - p.x, sun.z - p.z + 3); p.tilt = 0.3; }
      if (m.panic > 0.1) { p.carry = 0; react(FIRSTS + c, hash2(c, 32, seed), 0.4); }
      finish(FIRSTS + c);
    }

    /* households */
    for (let q = 0; q < SLOTS; q++) for (let b = 0; b < homes.length; b++) {
      const B = s.buildings[b], H = homes[b];
      if (B.ruin > 0) continue;
      const here = present(b, q, n);
      if (here <= 0) continue;
      const i = b * SLOTS + q, id = FIRSTS + CREW + i, h = hash2(i, 33, seed), h2 = hash2(i, 34, seed);
      // Tents wake in a ripple from the first light; new houses fill as they finish.
      const out = B.bornTick > 0 ? H.born + 1.1 + q * 0.5 : s.visit > 1 ? -5 : 2.4 + Math.hypot(H.x - first.x, H.z - first.z) / 7 + q * 0.7 + h;
      const grown = B.bornTick > 0 ? T - out : t - out;
      if (grown <= 0) continue;
      rest();
      p.size = here * pop(grown / 0.5);
      const door = B.rot + (q - 1.5) * 0.85 + (h - 0.5) * 0.3, gap = 1.5 * B.size + 0.6 + hash2(i, 36, seed) * 2.6;
      const hx = B.x + Math.sin(door) * gap, hz = B.z + Math.cos(door) * gap;
      p.x = hx; p.z = hz; p.yaw = door;
      const st = H.stroke, homely = h2 < 0.3;
      if (st) {
        // Home, down to the road, along it, and back again.
        const join = smooth(T, H.since + 0.5, H.since + 5), u = ((m.walkPhase / TAU) * (0.75 + 0.5 * h2) + h) % 1;
        const len = (5 + 9 * h) * (h2 > 0.65 ? 1 : -1), lane = (hash2(i, 35, seed) - 0.5) * 1.5, J = H.j;
        const road = (d: number) => {
          const e = Math.min(st.n - 1, Math.max(0, J + d)), a = Math.floor(e), c = Math.min(st.n - 1, a + 1), r = e - a, P = st.pts;
          const a0 = Math.max(0, a - 1), c1 = Math.min(st.n - 1, c + 1), dx = P[c1 * 2] - P[a0 * 2], dz = P[c1 * 2 + 1] - P[a0 * 2 + 1], dl = Math.hypot(dx, dz) || 1;
          return { x: mix(P[a * 2], P[c * 2], r) - dz / dl * lane, z: mix(P[a * 2 + 1], P[c * 2 + 1], r) + dx / dl * lane };
        };
        const where = (v: number) => {
          if (homely) { const k = smooth(v, 0.3, 0.42) * (1 - smooth(v, 0.72, 0.84)), r = road(0); return { x: mix(hx, r.x, k * 0.75), z: mix(hz, r.z, k * 0.75) }; }
          const d = len * (v < 0.55 ? Math.min(1, Math.max(0, (v - 0.27) / 0.24)) : Math.min(1, Math.max(0, (0.86 - v) / 0.24)));
          const r = road(d), k = v < 0.5 ? Math.min(1, Math.max(0, (v - 0.12) / 0.15)) : Math.min(1, Math.max(0, (1 - v) / 0.14));
          return { x: mix(hx, r.x, k), z: mix(hz, r.z, k) };
        };
        const w0 = where(u), w1 = where(Math.min(0.999, u + 0.012)), dx = w1.x - w0.x, dz = w1.z - w0.z;
        p.x = mix(hx, w0.x, join); p.z = mix(hz, w0.z, join);
        if (Math.hypot(dx, dz) > 0.04) { p.yaw = Math.atan2(dx, dz); hop(T * 2.3 + h * 3, 0.26 * calm); p.armL = 0.95 + Math.sin(T * 14 + id) * 0.4 * calm; p.armR = 1.9 - p.armL; }
      }
      if (!L) react(id, h, h2);
      else {
        const k = i < jobs.length ? jobs[i] : -1, back = s.phase === 'after' ? smooth(home, 1.5 + h * 5, 6 + h * 5) : 0;
        if (back >= 1 || (k < 0 && t < PHASE_AT.lanterns - 12)) react(id, h, h2);
        else {
          // Carry it to the roadside, set it down, wait beside it.
          const j = k >= 0 ? k : Math.floor(h * 0.999 * L.n), crowd = k >= 0 ? 0 : 1, r = 0.95 + crowd * (0.9 + h2 * 1.3), sw = (h - 0.5) * (crowd ? 2.4 : 0.7);
          let tx = L.x[j] + L.ox[j] * r - L.oz[j] * sw, tz = L.z[j] + L.oz[j] * r + L.ox[j] * sw;
          if (j === 0 || (crowd && h < 0.02)) { const slot = j === 0 ? 0 : ++gathered, a = 0.7 + ((0.5 + slot * 0.61803) % 1) * (TAU - 1.4) + Math.PI / 2, R = 1.95 + (slot % 3) * 0.55; tx = L.x[0] + Math.cos(a) * R; tz = L.z[0] + Math.sin(a) * R; }
          const arrive = crowd ? 134 + h2 * 9 : L.placed[j], dist = Math.hypot(tx - p.x, tz - p.z), start = Math.max(120.5, arrive - Math.max(2.5, dist / 2.6));
          const w = Math.min(1, Math.max(0, (t - start) / (arrive - start))) * (1 - back);
          const dx = tx - p.x, dz = tz - p.z;
          p.x += dx * w; p.z += dz * w;
          const walking = w > 0 && w < 1;
          if (!crowd && t < arrive && t > start - 1.5) { p.carry = CARRY.lantern; p.armL = p.armR = 0.75; }
          if (walking) { const sgn = back > 0 ? -1 : 1; p.yaw = Math.atan2(dx * sgn, dz * sgn); p.tall = p.wide = 1; hop(T * 2.4 + h * 3, 0.26 * calm); if (back > 0) react(id, h, h2); }
          else if (w <= 0) react(id, h, h2);
          else {
            const start = igniteAt(L.f[j], j === 0, f.reduced) + (crowd ? h * 0.5 : 0), a = t - start, spot = Math.hypot(L.x[0] - p.x, L.z[0] - p.z);
            const firstGlow = t > PHASE_AT.lanterns + 1 ? Math.exp(-spot * spot / 7) : 0;
            p.y = 0; p.tall = p.wide = 1; p.armL = p.armR = 0.75;
            p.yaw = Math.atan2(L.x[j] - p.x, L.z[j] - p.z); p.tilt = -0.12;
            p.glow = Math.max(firstGlow * 0.6, smooth(a, 0, 0.5) * (crowd ? 0.25 : 0.5)) * (1 - back);
            if (a > 0 && a < 0.9 && !f.reduced) hop(a / 0.9, 0.5);                       // delight
            else if (a > 0 || firstGlow > 0.2) {
              if (a > 1.6) { p.yaw = (h - 0.5) * 1.4; p.tilt = 0.5; }                    // then they look up, for you
              if (t > PHASE_AT.hold - 1 && h2 < 0.6) greet(T * 1.1 + h);
              else p.roll = Math.sin(T * 1.7 + h * 6) * 0.07 * calm;
            }
          }
        }
      }
      if (night > 0.5 && !L && p.y === 0 && h2 < 0.2 && lit(p.x, p.z) < 0.1) { p.tall = 0.86; p.wide = 1.1; p.eyes = 0.15; p.tilt = -0.2; } // dozing on the doorstep
      finish(id);
    }

    rows.forEach((R, i) => {
      geos[i].instanceCount = counts[i]; meshes[i].visible = counts[i] > 0;
      for (const a of Object.values(R)) { a.clearUpdateRanges(); a.addUpdateRange(0, counts[i] * a.itemSize); a.needsUpdate = true; }
    });
    const all = counts[0] + counts[1]; shadeGeo.instanceCount = all;
    for (const a of [shadeAt, shadeTo]) { a.clearUpdateRanges(); a.addUpdateRange(0, all * 4); a.needsUpdate = true; }
  }

  return {
    object: group,
    update(f) {
      const step = Math.floor(f.time * FPS + 1e-4);
      if (step === lastStep && f.state === lastState && f.time > 0) return;
      lastStep = step; lastState = f.state;
      draw(f, step / FPS);
    },
    setQuality(q) { quality = q; lastStep = NaN; jobsFor = null; },
    dispose() {
      for (const g of [...geos, shadeGeo, plane]) g.dispose();
      for (const m of [skin, goods, shade]) m.dispose();
      group.clear(); homes = []; roof = null; firsts = [];
    },
  };
};
