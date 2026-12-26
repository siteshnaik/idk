import { hash2 } from './rng';
import { ISLAND_R } from './constants';
import type { V2 } from './contracts';

function noise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** Shoreline radius in the direction of (x,z), about 45..51. */
export function shoreRadius(x: number, z: number, seed: number): number {
  const r = Math.hypot(x, z) || 1;
  return ISLAND_R + (noise((x / r) * 2.2 + 9, (z / r) * 2.2 + 9, seed) - 0.5) * 6;
}
export function isLand(x: number, z: number, seed: number): boolean {
  return Math.hypot(x, z) < shoreRadius(x, z, seed);
}
/** Ground height. Land is about 0.4..4.5; sea level is 0; below shore it falls to -3. */
export function heightAt(x: number, z: number, seed: number): number {
  const inside = shoreRadius(x, z, seed) - Math.hypot(x, z);
  if (inside <= 0) return Math.max(-3, inside * 1.5);
  let hills = 0;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + hash2(i, 1, seed) * 1.6;
    const d = 15 + hash2(i, 2, seed) * 14;
    const w = 9 + hash2(i, 3, seed) * 5;
    const dx = x - Math.cos(a) * d, dz = z - Math.sin(a) * d;
    hills += (1.6 + hash2(i, 4, seed) * 1.4) * Math.exp(-(dx * dx + dz * dz) / (w * w));
  }
  const edge = Math.min(1, inside / 5);
  return edge * edge * (3 - 2 * edge) * (0.8 + hills + noise(x * 0.12, z * 0.12, seed + 7) * 0.5);
}
/** Keeps a light position over the island without a hard stop. */
export function softClamp(x: number, z: number): V2 {
  const r = Math.hypot(x, z);
  if (r <= 34) return { x, z };
  const k = (34 + 8 * (1 - Math.exp(-(r - 34) / 8))) / r;
  return { x: x * k, z: z * k };
}
