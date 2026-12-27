import type { Building, Emblem, SaveV1, V2, WorldState } from '../shared/contracts';
import { GRID, HALF, MAX_BUILDINGS } from '../shared/constants';
import { hash2, type Rng } from '../shared/rng';
import { isLand } from '../shared/terrain';
import type { Growth } from './growth';
import { lineLength, planEmblem } from './emblem';
import { firstCamp, inView, make, settleOne, type Roads } from './settle';

const KINDS: Building['kind'][] = ['tent', 'house', 'granary', 'tower'];
const EMBLEMS: Emblem['kind'][] = ['drawn', 'rosette', 'still'];
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const SMALL = 32;
export const NO_AGEING_MS = 5 * 60 * 1000;
/** After ageing, at most this many old buildings remain, so there is room to build again. */
const KEEP = 145;

function encode(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    s += B64[n >> 18] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=');
  }
  return s;
}
function decode(s: string, size: number): Uint8Array | null {
  const out = new Uint8Array(size), clean = s.replace(/=+$/, '');
  if (Math.floor(clean.length * 3 / 4) !== size) return null;
  let bits = 0, n = 0, k = 0;
  for (let i = 0; i < clean.length; i++) {
    const v = B64.indexOf(clean[i]);
    if (v < 0) return null;
    bits = ((bits << 6) | v) & 0xffffff; n += 6;
    if (n >= 8 && k < size) { n -= 8; out[k++] = (bits >> n) & 255; }
  }
  return out;
}

export function toSave(s: WorldState, revealed: boolean, dwell: V2, nowMs: number): SaveV1 {
  const small = new Uint8Array(SMALL * SMALL), k = GRID / SMALL;
  for (let j = 0; j < SMALL; j++) for (let i = 0; i < SMALL; i++) {
    let sum = 0;
    for (let b = 0; b < k; b++) for (let a = 0; a < k; a++) sum += s.fields.growth[(j * k + b) * GRID + i * k + a];
    small[j * SMALL + i] = Math.round(Math.min(1, sum / (k * k)) * 255);
  }
  // A short second visit should not overwrite a finished monument.
  let emblem = s.emblem;
  if (!emblem && s.phase !== 'dawn' && (!s.monument || s.path.length > 80)) emblem = planEmblem(s.path, dwell).emblem;
  emblem ??= s.monument;
  return {
    v: 1, seed: s.seed, savedAt: Number.isFinite(nowMs) ? nowMs : 0, visit: s.visit, revealed,
    buildings: s.buildings.filter((b) => b.foldTick < 0).slice(0, MAX_BUILDINGS).map((b) => {
      const turn = b.rot - Math.floor(b.rot / (Math.PI * 2)) * Math.PI * 2;
      return [KINDS.indexOf(b.kind) as 0 | 1 | 2 | 3, Math.round(b.x * 10), Math.round(b.z * 10), Math.round(turn * 100),
        Math.round(b.size * 100), b.floors, Math.round(b.ruin * 100)];
    }),
    growth: encode(small),
    emblem: emblem && { kind: emblem.kind, strokes: emblem.strokes.map((p) => Array.from(p, (v) => Math.round(v * 10))) },
  };
}

const num = (v: unknown, lo: number, hi: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null;

export interface Loaded { seed: number; visit: number; buildings: number[][]; growth: Uint8Array | null; emblem: Emblem | null }

/** Reads a save that may be anything at all. Bad parts are dropped; a bad whole gives null. */
export function readSave(raw: unknown): Loaded | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const s = raw as Record<string, unknown>, seed = num(s.seed, -2147483648, 4294967295);
  if (s.v !== 1 || seed === null) return null;
  const buildings: number[][] = [];
  if (Array.isArray(s.buildings)) for (const b of s.buildings.slice(0, MAX_BUILDINGS)) {
    if (!Array.isArray(b)) continue;
    const r = [num(b[0], 0, 3), num(b[1], -480, 480), num(b[2], -480, 480), num(b[3], -10000, 10000), num(b[4], 80, 160), num(b[5], 1, 12), num(b[6], 0, 100)];
    if (r.every((v) => v !== null)) buildings.push(r as number[]);
  }
  let emblem: Emblem | null = null;
  const e = s.emblem as { kind?: unknown; strokes?: unknown } | null;
  if (typeof e === 'object' && e !== null && EMBLEMS.includes(e.kind as Emblem['kind']) && Array.isArray(e.strokes)) {
    const strokes: Float32Array[] = [];
    for (const p of e.strokes.slice(0, 200)) {
      if (!Array.isArray(p) || p.length < 4 || p.length > 8192) continue;
      const q = p.slice(0, p.length & ~1).map((v) => num(v, -480, 480));
      if (q.every((v) => v !== null)) strokes.push(Float32Array.from(q as number[], (v) => v / 10));
    }
    if (strokes.length) emblem = { kind: e.kind as Emblem['kind'], strokes, length: strokes.reduce((a, p) => a + lineLength(p), 0) };
  }
  return { seed, visit: Math.floor(num(s.visit, 1, 1e6) ?? 1), buildings, growth: typeof s.growth === 'string' ? decode(s.growth, SMALL * SMALL) : null, emblem };
}

/** Puts the saved island back and lets the missing years pass over it. */
export function restore(s: WorldState, g: Growth, save: Loaded, years: number, rnd: Rng): void {
  const seed = s.seed, y = Math.min(300, years), list = s.buildings;
  s.visit = save.visit + 1; s.years = years; s.monument = save.emblem; s.oldRoads = save.emblem ? save.emblem.strokes : [];
  if (save.growth) {
    const keep = y > 0 ? Math.max(0.25, Math.exp(-y / 80)) : 1, G = g.fields.growth, src = save.growth, k = GRID / SMALL;
    const at = (i: number, j: number): number => src[Math.max(0, Math.min(SMALL - 1, j)) * SMALL + Math.max(0, Math.min(SMALL - 1, i))] / 255;
    for (let i = 0; i < GRID * GRID; i++) {
      const cx = i % GRID, cz = Math.floor(i / GRID);
      if (!isLand(cx - HALF + 0.5, cz - HALF + 0.5, seed)) continue;
      const u = (cx + 0.5) / k - 0.5, v = (cz + 0.5) / k - 0.5, a = Math.floor(u), b = Math.floor(v), fu = u - a, fv = v - b;
      G[i] = keep * ((at(a, b) * (1 - fu) + at(a + 1, b) * fu) * (1 - fv) + (at(a, b + 1) * (1 - fu) + at(a + 1, b + 1) * fu) * fv);
    }
  }
  const rows = save.buildings.map((b) => {
    const h = hash2(b[1], b[2], seed + 5), falls = y > 0 && b[6] === 0 && h < 0.65 * (1 - Math.exp(-y / 30));
    return { b, h, ruin: b[6] > 0 ? Math.min(1, b[6] / 100 + y / 400) : falls ? 0.35 + 0.65 * Math.min(1, hash2(b[2], b[1], seed + 6) * 0.5 + y / 200) : 0 };
  });
  let spare = y > 0 ? Math.max(0, Math.min(rows.length - KEEP, rows.filter((r) => r.ruin > 0.5).length - 15)) : 0;
  for (const { b, h, ruin } of rows) {
    const x = b[1] / 10, z = b[2] / 10;
    if (!isLand(x, z, seed) || (s.monument && (Math.hypot(x, z) < 6.5 || inView(x, z, 5, 13)))) continue;
    if (ruin > 0.5 && spare > 0) { spare--; continue; } // the oldest ruins are gone entirely
    let kind = KINDS[Math.round(b[0])], floors = Math.round(b[5]);
    if (y >= 1 && !ruin) {
      if (kind === 'tent') kind = 'house';
      if (hash2(b[1], b[2], seed + 9) < 0.15 && h > 0 && !(s.monument && inView(x, z, 15))) { kind = 'tower'; floors = Math.max(floors, 2 + Math.min(6, Math.floor(Math.log2(1 + y)))); }
    }
    if (y > 0 && kind === 'tower' && s.monument && inView(x, z, 15)) { kind = 'house'; floors = 1; }
    const n = make(list, kind, x, z, b[3] / 100, b[4] / 100, floors, 0, seed);
    n.ruin = ruin; list.push(n); g.occupy(x, z);
  }
  // Those who stayed kept building beside the old roads.
  if (y >= 0.5 && s.oldRoads.length) {
    const xs: number[] = [], zs: number[] = [];
    for (const p of s.oldRoads) for (let i = 0; i < p.length; i += 2) { xs.push(p[i]); zs.push(p[i + 1]); g.stamp(p[i], p[i + 1]); }
    const roads: Roads = { count: xs.length, pointX: (i) => xs[i], pointZ: (i) => zs[i] };
    const extra = Math.min(24, 3 + Math.floor(3 * Math.log2(1 + y)));
    for (let i = 0; i < extra; i++) {
      const b = settleOne(list, g, rnd, { seed, tick: 0, roads, light: s.light, plaza: null, square: true, first: null });
      if (b) b.bornTick = 0;
    }
    g.clearRoads();
  }
  if (list.filter((b) => !b.ruin).length < 4) for (const t of firstCamp(rnd, seed)) {
    if (list.length < MAX_BUILDINGS && list.every((b) => Math.hypot(b.x - t.x, b.z - t.z) > 2.4)) { t.id = list.length; list.push(t); }
  }
}
export const yearsFor = (absenceMs: number): number =>
  Number.isFinite(absenceMs) && absenceMs >= NO_AGEING_MS ? absenceMs / 3600000 : 0;
