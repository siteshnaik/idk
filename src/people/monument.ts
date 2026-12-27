// What they made of the last visit: a leaning clay disc with the old path pressed into it in gold.
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshLambertMaterial } from 'three';
import type { CreateLayer, Emblem, Frame, V2 } from '../shared/contracts';
import { hash2 } from '../shared/rng';
import { ground } from './avenues';

export const MONUMENT: V2 = { x: 0, z: 0 };
/** Nothing else should stand closer than this. */
export const MONUMENT_CLEAR = 5.4;
const R = 4.7, TILT = -0.2, LIFT = 1.55;
type P3 = [number, number, number];

function carve(e: Emblem, seed: number, years: number): BufferGeometry {
  const pos: number[] = [], col: number[] = [], glow: number[] = [];
  const tri = (a: P3, b: P3, c: P3, k: P3, g = 0) => {
    pos.push(...a, ...b, ...c);
    const v = 0.93 + 0.14 * hash2(Math.round(a[0] * 90 + b[1] * 50), Math.round(b[2] * 90 + c[0] * 70), seed);
    for (let i = 0; i < 3; i++) { col.push(k[0] * v, k[1] * v, k[2] * v); glow.push(g); }
  };
  const quad = (a: P3, b: P3, c: P3, d: P3, k: P3, g = 0) => { tri(a, b, c, k, g); tri(a, c, d, k, g); };
  // Three uneven round steps.
  const stone: P3 = [0.52, 0.40, 0.28], N = 26;
  const ring = (r: number, y: number, i: number, s: number): P3 => {
    const a = (i % N) / N * Math.PI * 2, q = r * (1 + 0.05 * (hash2(i % N, s, seed) - 0.5) + 0.02 * Math.sin(a * 3 + s));
    return [Math.cos(a) * q, y + 0.09 * (hash2(i % N, s + 9, seed) - 0.5), Math.sin(a) * q];
  };
  [[4.7, -1.4, 0.5], [3.8, 0.4, 1.0], [2.9, 0.9, 1.5]].forEach(([r, y0, y1], s) => {
    const k: P3 = [stone[0] * (1 + s * 0.09), stone[1] * (1 + s * 0.09), stone[2] * (1 + s * 0.09)];
    for (let i = 0; i < N; i++) {
      quad(ring(r, y0, i, s), ring(r * 0.985, y1 - 0.12, i, s), ring(r * 0.985, y1 - 0.12, i + 1, s), ring(r, y0, i + 1, s), k);
      quad(ring(r * 0.985, y1 - 0.12, i, s), ring(r * 0.95, y1, i, s), ring(r * 0.95, y1, i + 1, s), ring(r * 0.985, y1 - 0.12, i + 1, s), k);
      tri(ring(r * 0.95, y1, i, s), [0, y1, 0], ring(r * 0.95, y1, i + 1, s), k);
    }
  });
  // The disc, pressed by hand: face space is (x, y, toward the viewer), then tilted back.
  const c = Math.cos(TILT), sn = Math.sin(TILT), cy = LIFT + R * 0.97;
  const put = (x: number, y: number, z: number): P3 => [x, cy + y * c - z * sn, y * sn + z * c];
  const M = 44, clay: P3 = [0.56, 0.25, 0.14], lip: P3 = [0.64, 0.33, 0.19], back: P3 = [0.40, 0.19, 0.12];
  const rim = (q: number, z: number, i: number): P3 => {
    const a = (i % M) / M * Math.PI * 2, r = R * q * (1 + 0.018 * Math.sin(a * 5 + 1) + 0.02 * (hash2(i % M, 31, seed) - 0.5));
    return put(Math.cos(a) * r, Math.sin(a) * r, z);
  };
  const shape: [number, number, P3][] = [[0.86, 0.42, lip], [0.89, 0.62, lip], [0.97, 0.62, lip], [1.03, 0.38, lip], [1.04, -0.3, clay], [0.95, -0.62, back]];
  for (let i = 0; i < M; i++) {
    for (let r = 0; r < shape.length - 1; r++)
      quad(rim(shape[r][0], shape[r][1], i), rim(shape[r + 1][0], shape[r + 1][1], i), rim(shape[r + 1][0], shape[r + 1][1], i + 1), rim(shape[r][0], shape[r][1], i + 1), shape[r + 1][2]);
    for (let r = 0; r < 4; r++) { // dished face, rings for thumb-shaded colour
      const q0 = 0.86 * r / 4, q1 = 0.86 * (r + 1) / 4, z = (q: number) => 0.36 + 0.06 * q;
      quad(rim(q0, z(q0), i), rim(q1, z(q1), i), rim(q1, z(q1), i + 1), rim(q0, z(q0), i + 1), clay);
    }
    tri(rim(0.95, -0.62, i + 1), rim(0.95, -0.62, i), put(0, 0, -0.62), back);
  }
  // The path, as seen from above: away from the visitor is up.
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const s of e.strokes) for (let i = 0; i < s.length; i += 2) { x0 = Math.min(x0, s[i]); x1 = Math.max(x1, s[i]); z0 = Math.min(z0, s[i + 1]); z1 = Math.max(z1, s[i + 1]); }
  const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2; let far = 1;
  for (const s of e.strokes) for (let i = 0; i < s.length; i += 2) far = Math.max(far, Math.hypot(s[i] - mx, s[i + 1] - mz));
  const k = R * 0.76 / far, gold: P3 = [0.90, 0.58, 0.19], deep: P3 = [0.62, 0.34, 0.10];
  for (const s of e.strokes) {
    const pts: [number, number][] = []; let px = 1e9, py = 1e9;
    for (let i = 0; i < s.length; i += 2) {
      const x = (s[i] - mx) * k, y = -(s[i + 1] - mz) * k;
      if (i + 2 >= s.length || Math.hypot(x - px, y - py) > 0.17) { pts.push([x, y]); px = x; py = y; }
    }
    const side = (i: number, w: number, z: number): P3 => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const q = w * (0.88 + 0.24 * hash2(i, 41, seed));
      return put(pts[i][0] - (b[1] - a[1]) / l * q, pts[i][1] + (b[0] - a[0]) / l * q, z);
    };
    for (let i = 0; i < pts.length - 1; i++) {
      quad(side(i, 0.125, 0.38), side(i + 1, 0.125, 0.38), side(i + 1, 0, 0.53), side(i, 0, 0.53), gold, 1);
      quad(side(i, 0, 0.53), side(i + 1, 0, 0.53), side(i + 1, -0.125, 0.38), side(i, -0.125, 0.38), deep, 1);
    }
  }
  // Offerings: five small lanterns that never went out.
  for (let i = 0; i < 5; i++) {
    const a = Math.PI * (0.18 + 0.16 * i), x = Math.cos(a) * 3.3, z = Math.sin(a) * 3.3, h = 0.45 + 0.2 * hash2(i, 51, seed);
    const q = (j: number, y: number, r: number): P3 => [x + Math.cos(j / 6 * 6.283) * r, 1 + y, z + Math.sin(j / 6 * 6.283) * r];
    for (let j = 0; j < 6; j++) {
      quad(q(j, 0, 0.14), q(j, h / 2, 0.24), q(j + 1, h / 2, 0.24), q(j + 1, 0, 0.14), [0.9, 0.7, 0.45], 2);
      quad(q(j, h / 2, 0.24), q(j, h, 0.14), q(j + 1, h, 0.14), q(j + 1, h / 2, 0.24), [0.9, 0.7, 0.45], 2);
      tri(q(j, h, 0.16), [x, 1 + h + 0.12, z], q(j + 1, h, 0.16), [0.14, 0.08, 0.05]);
    }
  }
  // Moss gathers low and in shade as the years pass.
  const moss = Math.min(0.75, Math.log2(1 + years) * 0.08);
  for (let i = 0; i < col.length; i += 9) if (!glow[i / 3]) {
    const y = (pos[i + 1] + pos[i + 4] + pos[i + 7]) / 3, m = hash2(Math.round(pos[i] * 3), Math.round((y + pos[i + 2]) * 3), seed + 2) < moss * Math.max(0.12, 1 - y / 4.5) ? 0.7 : 0;
    for (let v = 0; v < 9; v++) col[i + v] = col[i + v] * (1 - m) + [0.17, 0.23, 0.10][v % 3] * m;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
  g.setAttribute('aEmit', new BufferAttribute(new Float32Array(glow), 1));
  g.computeVertexNormals();
  return g;
}

export const createMonument: CreateLayer = () => {
  const u = { uDark: { value: 0 }, uTime: { value: 0 } };
  const mat = new MeshLambertMaterial({ vertexColors: true, flatShading: true, side: DoubleSide });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aEmit; varying float vEmit; varying vec3 vO;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEmit = aEmit; vO = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vEmit; varying vec3 vO; uniform float uDark, uTime;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb *= .9 + .1 * sin(vO.x * 3.1 + sin(vO.y * 4.3) * 1.5) * sin(vO.y * 2.7 + vO.z);`)
      .replace('#include <emissivemap_fragment>', `
        float foot = .75 * uDark * exp(-max(0., vO.y - 1.) * .17) * smoothstep(-1., 3., vO.z) * step(vEmit, .5);
        float gild = vEmit > 1.5 ? 1.5 : vEmit > .5 ? mix(.12, .85 + .12 * sin(vO.y * 1.4 - uTime * .5), uDark) : 0.;
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1., .62, .28) * (gild * 1.5 + foot);`);
  };
  let mesh: Mesh = new Mesh(new BufferGeometry(), mat), made: Emblem | null = null, seed = NaN;
  mesh.castShadow = mesh.receiveShadow = true; mesh.visible = false;
  return {
    object: mesh,
    update(f: Frame) {
      const s = f.state;
      u.uDark.value = s.mood.dark; u.uTime.value = f.reduced ? 0 : f.time;
      mesh.visible = !!s.monument;
      if (s.monument && (s.monument !== made || s.seed !== seed)) {
        made = s.monument; seed = s.seed;
        mesh.geometry.dispose(); mesh.geometry = carve(made, seed, s.years);
        mesh.position.set(MONUMENT.x, ground(seed).at(MONUMENT.x, MONUMENT.z), MONUMENT.z);
      }
    },
    setQuality() { /* one mesh at every tier */ },
    dispose() { mesh.geometry.dispose(); mat.dispose(); },
  };
};
