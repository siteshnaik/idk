import { BufferGeometry, Float32BufferAttribute, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh } from 'three';
import type { Quality } from '../shared/contracts';
import { mulberry32 } from '../shared/rng';
import { heightAt, shoreRadius } from '../shared/terrain';
import { shuffledOrder, type createQuilt } from './ground';
import { paperMaterial, type Look } from './lighting';

const MAX_TUFTS = 40000;

/** Four folded paper blades. `position.y` 0..1; colour carries the root-to-tip fade. */
function tuft(): BufferGeometry {
  const r = mulberry32(11), pos: number[] = [], t: number[] = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + r() * 0.8, h = 0.65 + r() * 0.4, w = 0.1 + r() * 0.05, ox = Math.cos(a) * 0.1, oz = Math.sin(a) * 0.1, l = 0.24 + r() * 0.24;
    pos.push(ox - Math.sin(a) * w, 0, oz + Math.cos(a) * w, ox + Math.sin(a) * w, 0, oz - Math.cos(a) * w, ox + Math.cos(a) * l, h, oz + Math.sin(a) * l);
    t.push(0, 0, 1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3)); g.setAttribute('aTip', new Float32BufferAttribute(t, 1));
  g.setAttribute('normal', new Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  return g;
}

/** A leaning sheaf: three stalks with fat folded ears. */
function sheaf(): BufferGeometry {
  const r = mulberry32(5), pos: number[] = [], t: number[] = [];
  for (let i = 0; i < 3; i++) {
    const a = r() * 6.28, x = (i - 1) * 0.2, z = (r() - 0.5) * 0.2, h = 0.72 + r() * 0.25, lx = Math.cos(a) * 0.12, lz = Math.sin(a) * 0.12, c = Math.cos(a) * 0.085, s = Math.sin(a) * 0.085;
    pos.push(x - 0.035, 0, z, x + 0.035, 0, z, x + lx, h * 0.7, z + lz); t.push(0, 0, 0.6);
    pos.push(x + lx - s, h * 0.72, z + lz + c, x + lx + s, h * 0.72, z + lz - c, x + lx * 1.6, h * 1.12, z + lz * 1.6); t.push(0.8, 0.8, 1);
    pos.push(x + lx + s, h * 0.72, z + lz - c, x + lx - s, h * 0.72, z + lz + c, x + lx, h * 0.45, z + lz); t.push(0.8, 0.8, 0.65);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3)); g.setAttribute('aTip', new Float32BufferAttribute(t, 1));
  g.setAttribute('normal', new Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  return g;
}

function instanced(base: BufferGeometry, a: Float32Array, b: Float32Array): InstancedBufferGeometry {
  const g = new InstancedBufferGeometry();
  for (const k of Object.keys(base.attributes)) g.setAttribute(k, base.attributes[k]);
  g.setAttribute('iA', new InstancedBufferAttribute(a, 4)); g.setAttribute('iB', new InstancedBufferAttribute(b, 4));
  return g;
}

const PARS = 'attribute float aTip; attribute vec4 iA; attribute vec4 iB; uniform float uThick; varying float vTip; varying vec4 vI; varying vec4 vF;';
const SWAY = /* glsl */`
  float gust = sin(uTime * 1.3 + iA.x * 0.23 + iA.z * 0.17) + 0.5 * sin(uTime * 2.9 + iA.x * 0.7);`;

export function createGrass(look: Look, seed: number, quilt: ReturnType<typeof createQuilt>, quality: Quality) {
  const object = new Group(), rnd = mulberry32(seed + 21), uThick = { value: 1 };

  const A = new Float32Array(MAX_TUFTS * 4), B = new Float32Array(MAX_TUFTS * 4);
  for (let i = 0; i < MAX_TUFTS;) {
    const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 47, x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (r > shoreRadius(x, z, seed) - 1.6) continue;
    A.set([x, heightAt(x, z, seed) - 0.03, z, rnd() * 6.28], i * 4); B.set([0.6 + rnd() * 0.75, rnd(), rnd(), rnd()], i * 4); i++;
  }
  const grass = new Mesh(instanced(tuft(), A, B), paperMaterial(look, {
    key: 'grass', double: true, soft: true, grain: 0.3,
    vertexPars: PARS,
    vertex: /* glsl */`
      vec2 u = islandUv(iA.xz); vF = texture2D(uField, u); vec4 mp = texture2D(uMap, u);
      float patchy = blotch(iA.xz, 21.0);
      float g = smoothstep(0.05, 0.75, vF.g + (patchy - 0.5) * 0.35 - iB.y * 0.16) * smoothstep(1.2, 2.3, vF.a * 16.0) * (1.0 - smoothstep(0.22, 0.45, mp.g)) * (1.0 - 0.75 * smoothstep(0.2, 0.34, vF.b));
      g *= step(0.04, vF.g);
      // A dry straw tuft here and there even where nobody has been.
      g = max(g, step(0.98 - 0.3 * smoothstep(0.55, 0.8, patchy), iB.z) * 0.55 * smoothstep(1.2, 2.3, vF.a * 16.0) * (1.0 - smoothstep(0.2, 0.4, mp.g)));
      float s = iB.x * over(g) * uThick; vTip = aTip; vI = iB;
      P.xz = turn(iA.w) * P.xz; ${SWAY}
      P.xz += vec2(0.10, 0.05) * gust * aTip; P *= vec3(s, s * (0.55 + 0.6 * vF.g), s); P += iA.xyz;`,
    fragmentPars: 'varying float vTip; varying vec4 vI; varying vec4 vF;',
    color: /* glsl */`
      vec3 dry = vec3(0.55, 0.43, 0.20), lush = mix(vec3(0.24, 0.36, 0.10), vec3(0.42, 0.47, 0.14), vI.w);
      col = mix(dry, lush, smoothstep(0.08, 0.4, vF.g)); col *= mix(0.5, 1.22, vTip);
      float bloom = step(0.9, vI.z) * smoothstep(0.45, 0.7, vF.g) * step(0.55, vTip);
      col = mix(col, vI.w < 0.4 ? vec3(0.90, 0.78, 0.62) : (vI.w < 0.75 ? vec3(0.78, 0.33, 0.20) : vec3(0.86, 0.62, 0.22)), bloom);`,
  }));

  // Wheat stands in rows, following the furrows baked into the quilt.
  const spots: number[] = [], angles: number[] = [];
  for (let gz = -46; gz < 46; gz += 1.02) for (let gx = -46; gx < 46; gx += 0.62) {
    // March along a rotated lattice per field by testing the furrow phase.
    const x = gx + (rnd() - 0.5) * 0.2, z0 = gz + rnd() * 0.3; if (x * x + z0 * z0 > 2000) continue;
    const q = quilt.at(x, z0); if (q.margin < 0.35) continue;
    const v = (-x * Math.sin(q.angle) + z0 * Math.cos(q.angle)) / 1.05, dv = (Math.round(v - 0.25) + 0.25 - v) * 1.05;
    spots.push(x - Math.sin(q.angle) * dv, z0 + Math.cos(q.angle) * dv); angles.push(-q.angle, q.kind);
  }
  const n = spots.length / 2, order = shuffledOrder(n, seed + 9), CA = new Float32Array(n * 4), CB = new Float32Array(n * 4);
  order.forEach((o, i) => {
    const x = spots[o * 2], z = spots[o * 2 + 1];
    CA.set([x, heightAt(x, z, seed) - 0.03, z, angles[o * 2] + (rnd() - 0.5) * 0.5], i * 4); CB.set([0.85 + rnd() * 0.4, rnd(), angles[o * 2 + 1], rnd()], i * 4);
  });
  const crops = new Mesh(instanced(sheaf(), CA, CB), paperMaterial(look, {
    key: 'crops', double: true, soft: true, grain: 0.3,
    vertexPars: PARS,
    vertex: /* glsl */`
      vec2 u = islandUv(iA.xz); vF = texture2D(uField, u); vec4 mp = texture2D(uMap, u);
      float g = smoothstep(0.12 + iB.y * 0.1, 0.4 + iB.y * 0.12, vF.b) * (1.0 - smoothstep(0.2, 0.42, mp.g)) * smoothstep(1.8, 2.8, vF.a * 16.0);
      float s = iB.x * over(g) * mix(1.0, uThick, 0.7) * 1.25; vTip = aTip; vI = iB;
      P.xz = turn(iA.w) * P.xz; ${SWAY}
      P.xz += vec2(0.13, 0.06) * gust * aTip; P *= s; P += iA.xyz;`,
    fragmentPars: 'varying float vTip; varying vec4 vI; varying vec4 vF;',
    color: /* glsl */`
      vec3 ripe = vI.z < 0.5 ? vec3(0.78, 0.44, 0.09) : (vI.z < 0.8 ? vec3(0.70, 0.48, 0.12) : vec3(0.72, 0.34, 0.17));
      col = mix(vec3(0.36, 0.38, 0.12), ripe, smoothstep(0.35, 0.9, vTip) * (0.6 + 0.4 * vI.w)); col *= mix(0.55, 1.15, vTip);`,
  }));
  for (const m of [grass, crops]) {
    m.frustumCulled = false; m.receiveShadow = true;
    const before = m.material.onBeforeCompile;
    m.material.onBeforeCompile = (s, r) => { before.call(m.material, s, r); s.uniforms.uThick = uThick; };
    object.add(m);
  }
  const setQuality = (q: Quality) => {
    grass.geometry.setDrawRange(0, q.tier === 'low' ? 9 : 12);
    grass.geometry.instanceCount = Math.min(MAX_TUFTS, q.grass);
    crops.geometry.instanceCount = Math.min(n, Math.round(q.grass * 0.21 - 160));
    uThick.value = Math.min(1.75, Math.pow(MAX_TUFTS / Math.max(1, q.grass), 0.3)); // fewer tufts, each a bit fuller
  };
  setQuality(quality);
  return { object, setQuality, dispose() { for (const m of [grass, crops]) { m.geometry.dispose(); m.material.dispose(); } object.clear(); } };
}
