// Paper lanterns along everything the visitor drew, lit one after another in the order they drew it.
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CustomBlending, DynamicDrawUsage, Group, InstancedBufferAttribute,
  InstancedBufferGeometry, Line, MaxEquation, Mesh, MeshLambertMaterial, PlaneGeometry, ShaderMaterial, Vector3,
} from 'three';
import type { CreateLayer, Emblem, Frame, Quality, WorldState } from '../shared/contracts';
import { PHASE_AT } from '../shared/constants';
import { hash2 } from '../shared/rng';
import { FIRST_LANTERN, IGNITE_GLSL, ground, igniteAt, smooth, storyClock } from './avenues';
import { veilAt } from './camera';

export interface Lanterns {
  n: number;
  x: Float32Array; z: Float32Array;
  /** Unit vector away from the road. */
  ox: Float32Array; oz: Float32Array;
  /** Fraction of the drawing, 0..1. */
  f: Float32Array;
  /** Second it is set down, unlit. */
  placed: Float32Array;
  /** 0..1, how long the light stayed near here. */
  dwell: Float32Array;
  /** 0..1, less where many lanterns share the same ground. */
  room: Float32Array;
}
export const lanternCap = (q: Quality): number => q.tier === 'low' ? 420 : q.tier === 'medium' ? 640 : 820;
const plans = new WeakMap<Emblem, Map<number, Lanterns>>();

/** Pure: the same drawing always gives the same lanterns. Cached per emblem. */
export function planLanterns(s: WorldState, cap: number): Lanterns | null {
  const e = s.emblem;
  if (!e) return null;
  const known = plans.get(e)?.get(cap);
  if (known) return known;
  let total = 0;
  for (const p of e.strokes) for (let i = 2; i < p.length; i += 2) total += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  // Fixed spacing for ordinary lengths, so lanterns already set down stay put while the drawing grows.
  const gap = e.kind === 'drawn' ? Math.min(3, Math.max(cap < 500 ? 1.15 : 0.85, total / cap)) : Math.max(0.62, total / cap);
  const out: number[] = [], cells = new Map<number, number[]>(), key = (x: number, z: number) => Math.floor(x + 64) * 512 + Math.floor(z + 64);
  const free = (x: number, z: number, r: number) => {
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++)
      for (const k of cells.get(key(x + i, z + j)) ?? []) if ((out[k] - x) ** 2 + (out[k + 1] - z) ** 2 < r * r) return false;
    return true;
  };
  const put = (x: number, z: number, ox: number, oz: number, f: number) => {
    const k = key(x, z), c = cells.get(k); if (c) c.push(out.length); else cells.set(k, [out.length]);
    out.push(x, z, ox, oz, f);
  };
  // Lanterns never stand in the middle of another road, so crossings stay open and the drawing stays legible.
  const roads = new Map<number, number[]>(), big = (x: number, z: number) => Math.floor((x + 64) / 2) * 256 + Math.floor((z + 64) / 2);
  let arc = 0;
  for (const p of e.strokes) for (let a = 0; a < p.length; a += 2) {
    if (a) arc += Math.hypot(p[a] - p[a - 2], p[a + 1] - p[a - 1]);
    const k = big(p[a], p[a + 1]), c = roads.get(k); if (c) c.push(p[a], p[a + 1], arc); else roads.set(k, [p[a], p[a + 1], arc]);
  }
  const verge = (x: number, z: number, at: number) => {
    for (let v = -1; v <= 1; v++) for (let w = -1; w <= 1; w++) {
      const c = roads.get(big(x + v * 2, z + w * 2)); if (!c) continue;
      // Only earlier road counts: later road must not move lanterns that are already standing.
      for (let k = 0; k < c.length; k += 3) if (at - c[k + 2] > 3 && (c[k] - x) ** 2 + (c[k + 1] - z) ** 2 < 0.85) return false;
    }
    return true;
  };
  let run = 0, next = 0, side = 1, i = 0;
  for (const p of e.strokes) for (let a = 2; a < p.length; a += 2) {
    const dx = p[a] - p[a - 2], dz = p[a + 1] - p[a - 1], l = Math.hypot(dx, dz);
    if (l < 1e-5) continue;
    // Smooth the heading a little so rows do not cross at corners.
    const b0 = Math.max(0, a - 6), b1 = Math.min(p.length - 2, a + 4), hx = p[b1] - p[b0], hz = p[b1 + 1] - p[b0 + 1], hl = Math.hypot(hx, hz) || 1;
    const nx = -hz / hl, nz = hx / hl;
    while (next <= run + l && out.length / 5 < cap) {
      const t = (next - run) / l, f = next / (total || 1), h = hash2(i, 5, s.seed), off = i ? side * (1.18 + h * 0.3) : 0;
      const x = p[a - 2] + dx * t + nx * off, z = p[a - 1] + dz * t + nz * off;
      if (!i || (free(x, z, 0.92) && verge(x, z, next))) put(x, z, nx * side, nz * side, f);
      side = -side; next += gap * (0.86 + 0.28 * hash2(i, 6, s.seed)); i++;
    }
    run += l;
  }
  const n = out.length / 5, L: Lanterns = { n, x: new Float32Array(n), z: new Float32Array(n), ox: new Float32Array(n), oz: new Float32Array(n),
    f: new Float32Array(n), placed: new Float32Array(n), dwell: new Float32Array(n), room: new Float32Array(n) };
  const tr = s.path.trace, tn = s.path.traceN;
  for (let k = 0; k < n; k++) [L.x[k], L.z[k], L.ox[k], L.oz[k], L.f[k]] = out.slice(k * 5, k * 5 + 5);
  for (let k = 0; k < n; k++) {
    let near = 0;
    for (let j = 0; j < tn; j++) if ((tr[j * 2] - L.x[k]) ** 2 + (tr[j * 2 + 1] - L.z[k]) ** 2 < 7) near++;
    let crowd = 0;
    for (let j = 0; j < n; j++) if ((L.x[j] - L.x[k]) ** 2 + (L.z[j] - L.z[k]) ** 2 < 9) crowd++;
    L.room[k] = Math.min(1, 6 / crowd);
    L.dwell[k] = 1 - Math.exp(-near / 14);
    L.placed[k] = k ? 128 + 14 * hash2(k, 7, s.seed) : 131;
  }
  let m = plans.get(e); if (!m) plans.set(e, m = new Map());
  m.set(cap, L);
  return L;
}

/** Six-sided paper barrel with a dark foot and cap. aGlow: how much of the core shows through. */
function barrel(): BufferGeometry {
  const pos: number[] = [], glow: number[] = [], col: number[] = [];
  const rings: [number, number][] = [[0.02, 0.2], [0.1, 0.27], [0.32, 0.41], [0.66, 0.43], [0.9, 0.3], [0.96, 0.2]];
  const P = (r: number, k: number): [number, number, number] => {
    const [y, q] = rings[r], a = (k / 6) * Math.PI * 2 + 0.2;
    return [Math.cos(a) * q * (1 + 0.04 * Math.sin(k * 5 + r)), y, Math.sin(a) * q * (1 + 0.04 * Math.cos(k * 3 + r))];
  };
  const shade = [0, 0.55, 1, 0.95, 0.5, 0];
  for (let r = 0; r < rings.length - 1; r++) for (let k = 0; k < 6; k++) {
    const dark = r === 0 || r === 4;
    for (const [q, c] of [[r, k], [r + 1, k], [r + 1, k + 1], [r, k], [r + 1, k + 1], [r, k + 1]]) {
      pos.push(...P(q, c % 6)); glow.push(dark ? 0 : shade[q] * (0.86 + 0.14 * (k % 2)));
      col.push(...(dark ? [0.13, 0.075, 0.05] : [0.86, 0.74, 0.56]));
    }
  }
  for (let k = 0; k < 6; k++) { // open top: a ring of dark wood around a bright mouth
    const a = P(5, k), b = P(5, (k + 1) % 6);
    pos.push(...a, 0, 0.93, 0, ...b); glow.push(0.1, 1.2, 0.1); col.push(0.2, 0.1, 0.06, 0.9, 0.8, 0.6, 0.2, 0.1, 0.06);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aGlow', new BufferAttribute(new Float32Array(glow), 1));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  g.computeVertexNormals();
  return g;
}

/** Shared by all three passes, so core, halo and pool can never disagree. */
const LIFE = /* glsl */`
  attribute vec4 aAt;   // x, y, z, size
  attribute vec4 aLife; // fraction, first (1), placed second, hash
  attribute vec4 aMore; // ground slope x, z, dwell, room
  uniform float uT, uTime, uReduced;
  ${IGNITE_GLSL}
  float lampStart(){ return aLife.y > .5 ? ${FIRST_LANTERN.toFixed(3)} : igniteAt(aLife.x, uReduced) + (1. - uReduced) * (aLife.w - .5) * .35; }
  float lampLit(){
    float a = uT - lampStart(); if (a <= 0.) return 0.;
    float soft = smoothstep(0., .6, a);
    float flare = 1. - exp(-a * 7.) + 1.15 * smoothstep(0., .12, a) * exp(-a * 2.6);
    float breathe = 1. + (1. - uReduced) * (.07 * sin(uTime * (1.3 + aLife.w) + aLife.w * 40.) + .04 * sin(uTime * 4.7 + aLife.w * 90.));
    return mix(flare, soft, uReduced) * breathe * mix(.78, 1.2, aMore.z);
  }
  /** Everyone lets go for a moment, then the lanterns come home. */
  float lampLift(){
    float a = uT - 174.2 - aLife.x * 1.3; if (a <= 0. || uReduced > .5) return 0.;
    return smoothstep(0., 1.9, a) * (1. - smoothstep(2.8, 5.4, a)) * (2.5 + .5 * sin(uTime * 2.1 + aLife.w * 30.));
  }
  /** Hand-sized beside a villager, a touch larger from the sky so each one still counts. */
  float lampSize(){ return aAt.w * mix(.66, 1.12, smoothstep(45., 190., distance(cameraPosition, aAt.xyz))); }
  vec3 lampHue(){ return mix(vec3(1., .36, .075), vec3(1., .52, .18), fract(aLife.w * 7.3)); }`;

export const createLanterns: CreateLayer = (ctx) => {
  const group = new Group();
  const u = { uT: { value: -1 }, uTime: { value: 0 }, uReduced: { value: 0 }, uDark: { value: 0 } };
  const at = new InstancedBufferAttribute(new Float32Array(820 * 4), 4).setUsage(DynamicDrawUsage);
  const life = new InstancedBufferAttribute(new Float32Array(820 * 4), 4).setUsage(DynamicDrawUsage);
  const more = new InstancedBufferAttribute(new Float32Array(820 * 4), 4).setUsage(DynamicDrawUsage);
  const instanced = (src: BufferGeometry) => {
    const g = new InstancedBufferGeometry();
    g.index = src.index; for (const k of Object.keys(src.attributes)) g.setAttribute(k, src.attributes[k]);
    g.setAttribute('aAt', at); g.setAttribute('aLife', life); g.setAttribute('aMore', more); g.instanceCount = 0;
    return g;
  };
  const body = instanced(barrel()), quad = instanced(new PlaneGeometry(2, 2)), floor = instanced(new PlaneGeometry(2, 2));

  const paper = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
  paper.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${LIFE}\nattribute float aGlow; varying float vGlow; varying vec3 vHue;`)
      .replace('#include <begin_vertex>', `
        float up = clamp((uT - aLife.z) / .7, 0., 1.);
        float back = up - 1.; // pow() of a negative number is undefined on some GPUs
        up = up <= 0. ? 0. : 1. + 1.3 * back * back * back + .35 * back * back;
        float lit = lampLit(), ang = aLife.w * 6.28, tilt = (aLife.w - .5) * .16;
        vec3 p = position; p.x += p.y * tilt;
        p.xz = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * p.xz;
        vec3 transformed = aAt.xyz + p * lampSize() * max(up, 0.) + vec3(0., lampLift(), 0.);
        vGlow = aGlow * lit; vHue = lampHue();`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGlow; varying vec3 vHue;')
      .replace('#include <emissivemap_fragment>', `
        totalEmissiveRadiance += mix(vHue * .95, vec3(1.25, .86, .5), smoothstep(.55, 1.25, vGlow)) * vGlow * 1.25 * vColor.rgb;`);
  };
  const sprite = (vs: string, fs: string, off: boolean) => new ShaderMaterial({
    uniforms: u, transparent: true, depthWrite: false, blending: AdditiveBlending,
    polygonOffset: off, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    vertexShader: `${LIFE}\nvarying vec2 vP; varying vec3 vC;\nvoid main(){ vP = position.xy; ${vs} }`,
    fragmentShader: `varying vec2 vP; varying vec3 vC;\nvoid main(){ float r = length(vP); if (r > 1.) discard;
      gl_FragColor = vec4(vC, 1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      ${fs} gl_FragColor.rgb *= a; }` /* fall-off last, so light adds up the same with and without post */,
  });
  // Air glow: tight, so neighbours stay separate lanterns.
  const halo = sprite(`
    float lit = lampLit(); vec4 c = viewMatrix * vec4(aAt.xyz + vec3(0., .5 * lampSize() + lampLift(), 0.), 1.);
    c.z += .7; c.xy += position.xy * (lit > 0. ? lampSize() * mix(1.7, 3.4, aLife.y) * (.8 + .2 * lit) : 0.);
    vC = lampHue() * lit; gl_Position = projectionMatrix * c;`,
  `float a = exp(-r * r * 7.) * .34 + exp(-r * r * 40.) * .4; a *= 1. - smoothstep(.75, 1., r);`, false);
  // Light lying on the ground, tilted with the slope.
  const pool = sprite(`
    float lit = lampLit(), lift = lampLift(), R = lit > 0. ? mix(2.3, 3.3, aMore.z) * (1. + .5 * aLife.y) * (1. + lift * .16) : 0.;
    vec2 d = position.xy * R; vec3 w = aAt.xyz + vec3(d.x, .16 + dot(d, aMore.xy), d.y);
    vC = lampHue() * lit / (1. + lift * .5) * mix(.7, 1.1, aLife.w) * aMore.w; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);`,
  `float a = .19 * exp(-r * r * 6.5) * (1. - smoothstep(.6, 1., r)) + .03 * (1. - r);`, true);
  pool.side = 2;

  const trail = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(1600 * 3), 3).setUsage(DynamicDrawUsage));
  // Max, not add: a hundred laps over one spot stay as faint as one.
  const thread = new ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false, blending: CustomBlending, blendEquation: MaxEquation,
    vertexShader: 'void main(){ gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }',
    fragmentShader: `uniform float uT; void main(){
      float a = smoothstep(153.5, 157., uT) * mix(1., .35, smoothstep(163., 169., uT));
      gl_FragColor = vec4(vec3(.55, .36, .20) * .2 * a, 1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` });
  const veil = new ShaderMaterial({ uniforms: u, transparent: true, depthTest: false, depthWrite: false,
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `uniform float uDark; void main(){ gl_FragColor = vec4(.0025, .0035, .011, uDark);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }` });
  // The hush: the whole island dims around the very first lantern, then breathes out as the rest follow.
  const uHush = { uAt: { value: new Vector3() }, uHush: { value: 0 } };
  const hush = new ShaderMaterial({ uniforms: uHush, transparent: true, depthTest: false, depthWrite: false,
    vertexShader: `uniform vec3 uAt; varying vec2 vP;
      void main(){ vec4 c = projectionMatrix * viewMatrix * vec4(uAt, 1.); vP = position.xy - c.xy / c.w; vP.x *= projectionMatrix[1][1] / projectionMatrix[0][0]; gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: `uniform float uHush; varying vec2 vP; void main(){
      gl_FragColor = vec4(.0006, .0009, .0035, uHush * mix(.0, .93, smoothstep(.10, .56, length(vP))));
      #include <colorspace_fragment>
    }` });
  const hushMesh = new Mesh(new PlaneGeometry(2, 2), hush); hushMesh.renderOrder = 50;
  const line = new Line(trail, thread), veilMesh = new Mesh(new PlaneGeometry(2, 2), veil);
  const bodies = new Mesh(body, paper), halos = new Mesh(quad, halo), pools = new Mesh(floor, pool);
  pools.renderOrder = 5; line.renderOrder = 6; halos.renderOrder = 7; veilMesh.renderOrder = 999;
  for (const m of [bodies, hushMesh, halos, pools, line, veilMesh]) { m.frustumCulled = false; m.visible = false; group.add(m); }

  const clock = storyClock();
  let quality = ctx.quality, plan: Lanterns | null = null, traced = -1, tracedFrom: Float32Array | null = null;
  function fill(s: WorldState, L: Lanterns) {
    const g = ground(s.seed);
    for (let k = 0; k < L.n; k++) {
      const x = L.x[k], z = L.z[k], h = hash2(k, 8, s.seed), y = g.at(x, z);
      at.setXYZW(k, x, y + (k ? 0.02 : 0.16), z, (0.88 + 0.24 * h + 0.16 * L.dwell[k]) * (k ? 1 : 1.25));
      life.setXYZW(k, L.f[k], k ? 0 : 1, L.placed[k], hash2(k, 9, s.seed));
      more.setXYZW(k, (g.at(x + 1.2, z) - g.at(x - 1.2, z)) / 2.4, (g.at(x, z + 1.2) - g.at(x, z - 1.2)) / 2.4, L.dwell[k], L.room[k]);
    }
    at.needsUpdate = life.needsUpdate = more.needsUpdate = true;
    body.instanceCount = quad.instanceCount = floor.instanceCount = L.n;
  }
  return {
    object: group,
    update(f: Frame) {
      const s = f.state, t = clock(f), L = t >= PHASE_AT.preparing ? planLanterns(s, lanternCap(quality)) : null;
      u.uT.value = t; u.uTime.value = f.time; u.uReduced.value = f.reduced ? 1 : 0;
      if (L && L !== plan) fill(s, L);
      plan = L;
      bodies.visible = !!L; halos.visible = pools.visible = !!L && t > FIRST_LANTERN;
      uHush.uHush.value = L ? smooth(t, PHASE_AT.lanterns - 1, FIRST_LANTERN) * (1 - smooth(t, FIRST_LANTERN + 2.8, FIRST_LANTERN + 6.5)) : 0;
      hushMesh.visible = uHush.uHush.value > 0.001;
      if (hushMesh.visible && L?.n) uHush.uAt.value.set(L.x[0], ground(s.seed).at(L.x[0], L.z[0]) + 0.6, L.z[0]);
      line.visible = !!L && t > PHASE_AT.rise && s.path.traceN > 1;
      if (line.visible && (traced !== s.path.traceN || tracedFrom !== s.path.trace)) {
        traced = s.path.traceN; tracedFrom = s.path.trace;
        const g = ground(s.seed), p = trail.attributes.position as BufferAttribute, n = Math.min(1600, traced), step = Math.max(1, traced / n);
        for (let k = 0; k < n; k++) { const j = Math.floor(k * step) * 2, x = tracedFrom[j], z = tracedFrom[j + 1]; p.setXYZ(k, x, g.at(x, z) + 0.3, z); }
        p.needsUpdate = true; trail.setDrawRange(0, n);
      }
      u.uDark.value = veilAt(f); veilMesh.visible = u.uDark.value > 0.001;
    },
    setQuality(q) { quality = q; },
    dispose() {
      for (const g of [body, quad, floor, trail, veilMesh.geometry, hushMesh.geometry]) g.dispose();
      for (const m of [paper, halo, pool, thread, veil, hush]) m.dispose();
      group.clear();
    },
  };
};

/** How lit the lantern is, for faces standing next to it. */
export function lanternLit(L: Lanterns, k: number, t: number, reduced: boolean): number {
  return smooth(t - igniteAt(L.f[k], k === 0, reduced), 0, 0.5);
}
