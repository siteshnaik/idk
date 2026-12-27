import type { Building, Light, V2 } from '../shared/contracts';
import { BUILD_R, MAX_BUILDINGS } from '../shared/constants';
import { hash2, type Rng } from '../shared/rng';
import { isLand } from '../shared/terrain';
import { cellOf, lightAt, type Growth } from './growth';

export const SPACING = 2.6;
/** Open ground around the first lantern. */
export const FIRST_CLEAR = 4;
const NEAR = 2.2, REACH = 7;
/** How far a building must stay from the middle of a road. */
export const clearance = (size: number): number => 1.1 + 0.55 * size;

/** The returning visitor first sees the monument from here; keep that view open. */
const VIEW = { x: Math.sin(-Math.PI / 20), z: Math.cos(-Math.PI / 20) };
/** Is (x,z) between the returning camera and the monument, within `half` units of the line of sight? */
export function inView(x: number, z: number, half: number, reach = Infinity): boolean {
  const along = x * VIEW.x + z * VIEW.z;
  return along > -2 && along < reach && Math.abs(x * VIEW.z - z * VIEW.x) < half;
}

export interface Roads { count: number; pointX(i: number): number; pointZ(i: number): number }
export interface SettleOptions {
  seed: number; tick: number; roads: Roads; light: Light;
  plaza: V2 | null;       // where the light dwells when there is no road there
  square: boolean;        // keep the island centre clear for a monument
  first: V2 | null;       // where the first lantern will stand; nobody builds in front of it
}

export function firstCamp(rnd: Rng, seed: number): Building[] {
  const out: Building[] = [], turn = rnd() * 6.28;
  for (let i = 0; i < 8; i++) {
    const a = turn + (i / 8) * Math.PI * 2 + (rnd() - 0.5) * 0.35, r = 5 + rnd() * 2.4;
    out.push(make(out, 'tent', Math.cos(a) * r, Math.sin(a) * r, Math.atan2(-Math.cos(a), -Math.sin(a)), 0.8 + rnd() * 0.25, 1, 0, seed));
  }
  return out;
}

export function make(list: Building[], kind: Building['kind'], x: number, z: number, rot: number, size: number,
  floors: number, bornTick: number, seed: number): Building {
  return { id: list.length, kind, x, z, rot, size, floors, bornTick, foldTick: -1, ruin: 0,
    seed: hash2(Math.round(x * 100), Math.round(z * 100), seed) };
}

/** Try 48 plots beside the roads and build on the best one. */
export function settleOne(list: Building[], g: Growth, rnd: Rng, o: SettleOptions): Building | null {
  if (list.length >= MAX_BUILDINGS || (!o.roads.count && !o.plaza)) return null;
  const { growth: G, avenueDist: D } = g.fields;
  let best = 0.35, bx = 0, bz = 0, brot = 0, crowd = 0;
  for (let k = 0; k < 48; k++) {
    const usePlaza = o.plaza !== null && (!o.roads.count || rnd() < 0.3);
    const pick = Math.floor(rnd() * o.roads.count);
    // Half of all scouts go to the newest road, where the visitor is looking.
    const i = rnd() < 0.5 ? pick : Math.max(0, o.roads.count - 1 - Math.floor(pick * 0.12));
    const sx = usePlaza ? o.plaza!.x : o.roads.pointX(i), sz = usePlaza ? o.plaza!.z : o.roads.pointZ(i);
    const a = rnd() * Math.PI * 2, r = NEAR + rnd() * (REACH - NEAR + (usePlaza ? 9 : 0));
    const x = sx + Math.cos(a) * r, z = sz + Math.sin(a) * r;
    if (Math.hypot(x, z) > BUILD_R - 1 || (o.square && (Math.hypot(x, z) < 6.5 || inView(x, z, 5, 13))) || !isLand(x, z, o.seed)) continue;
    if (o.first && Math.hypot(x - o.first.x, z - o.first.z) < FIRST_CLEAR) continue;
    if (usePlaza && !o.roads.count) {
      // Around a sun that never moves, leave a ring and eight streets open.
      const q = a / (Math.PI / 4), off = Math.abs(q - Math.round(q)) * Math.PI / 4 * r;
      if (Math.abs(r - 7) < 1.9 || (r > 8 && off < 1.9)) continue;
    }
    const c = cellOf(x, z), grass = G[c];
    if (grass < 0.2) continue;
    let d = Infinity, nx = sx, nz = sz;
    if (D[c] < 14) for (let q = 0; q < o.roads.count; q++) {
      const e = Math.hypot(o.roads.pointX(q) - x, o.roads.pointZ(q) - z);
      if (e < d) { d = e; nx = o.roads.pointX(q); nz = o.roads.pointZ(q); }
    }
    if (d < NEAR) continue;
    if (d > REACH) { if (!usePlaza) continue; nx = sx; nz = sz; }
    const reach = Math.min(d, usePlaza ? r * 0.6 : Infinity);
    let near = 0, ok = true;
    for (const b of list) {
      if (b.foldTick >= 0) continue;
      const e = Math.hypot(b.x - x, b.z - z);
      if (e < SPACING) { ok = false; break; }
      if (e < 6) near++;
    }
    if (!ok) continue;
    const score = 0.5 * grass + 0.35 * (1 - reach / REACH) + 0.15 * Math.min(1, near / 4)
      - (near > 7 ? 0.1 : 0) + 0.12 * lightAt(o.light, x, z);
    if (score > best) { best = score; bx = x; bz = z; brot = Math.atan2(nx - x, nz - z); crowd = near; }
  }
  if (best <= 0.35) return null;
  const s = rnd(), n = list.length;
  const kind = n > 30 && n % 41 === 0 ? 'tower' : n > 14 && n % 13 === 0 ? 'granary' : 'house';
  const size = kind === 'house' ? 0.85 + s * 0.45 : 1.1 + s * 0.3;
  const floors = kind === 'tower' ? 3 : kind === 'house' && crowd >= 4 && s > 0.55 ? 2 : 1;
  const b = make(list, kind, bx, bz, brot + (rnd() - 0.5) * 0.24, size, floors, o.tick, o.seed);
  list.push(b); g.occupy(bx, bz);
  return b;
}

/** Fold away whatever stands where a road point was just laid. */
export function makeWay(list: Building[], x: number, z: number, tick: number, folded: (id: number) => void): void {
  for (const b of list) {
    if (b.foldTick >= 0 || Math.hypot(b.x - x, b.z - z) >= clearance(b.size)) continue;
    b.foldTick = tick; folded(b.id);
  }
}
