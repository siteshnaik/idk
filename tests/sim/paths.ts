import type { LightInput, Sim, SimEvent } from '../../src/shared/contracts';
import { mulberry32 } from '../../src/shared/rng';

type Path = (s: number) => [number, number];
const TAU = Math.PI * 2;
const smooth = (u: number): number => u * u * u * (u * (6 * u - 15) + 10);

/** A hand on a mouse: eased hops between random places, pauses, and tremor. */
function hand(seed: number, reach: number, minT: number, maxT: number): Path {
  const r = mulberry32(seed), stops: { x: number; z: number; t: number; go: number }[] = [{ x: 0, z: 0, t: 0, go: 0 }];
  for (let t = 0; t < 400;) {
    const p = stops[stops.length - 1], go = minT + r() * (maxT - minT), a = r() * TAU, d = (0.3 + 0.7 * r()) * reach;
    let x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
    const q = Math.hypot(x, z); if (q > 38) { x *= 38 / q; z *= 38 / q; }
    t += go + (r() < 0.35 ? r() * 2.5 : 0); stops.push({ x, z, t, go });
  }
  return (s) => {
    let i = 1; while (i < stops.length - 1 && stops[i].t < s) i++;
    const a = stops[i - 1], b = stops[i], u = smooth(Math.max(0, Math.min(1, (s - a.t) / b.go)));
    const bow = Math.sin(u * Math.PI) * 0.18 * (i % 2 ? 1 : -1);
    return [a.x + (b.x - a.x) * u - (b.z - a.z) * bow + Math.sin(s * 9) * 0.15, a.z + (b.z - a.z) * u + (b.x - a.x) * bow + Math.cos(s * 11) * 0.15];
  };
}
const poly = (pts: [number, number][], sec: number): Path => (s) => {
  const u = Math.min(pts.length - 1.0001, s / sec * (pts.length - 1)), i = Math.floor(u), f = u - i;
  return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f];
};
const heart: Path = (s) => {
  const a = Math.min(1, s / 40) * TAU;
  return [16 * Math.sin(a) ** 3 * 1.6, -(13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) * 1.6];
};

export const PATHS: Record<string, Path> = {
  spiral: (s) => { const r = 5 + s * 0.21; return [Math.cos(s * 0.16) * r, Math.sin(s * 0.16) * r]; },
  scribble: (s) => [Math.sin(s * 0.31) * 24 + Math.sin(s * 0.83) * 8, Math.cos(s * 0.23) * 22 + Math.sin(s * 0.67) * 9],
  circle: (s) => [Math.cos(s * 0.7 * TAU) * 8 + 4, Math.sin(s * 0.7 * TAU) * 8 + 2],
  still: () => [6, 4],
  jitter: (s) => [-9 + Math.sin(s * 7), 12 + Math.cos(s * 5.3)],
  small: (s) => [20 + Math.sin(s * 0.5) * 4, -14 + Math.sin(s * 0.8 + 1) * 3],
  smallMid: (s) => [2 + Math.sin(s * 0.5) * 5, 3 + Math.sin(s) * 3],
  heart,
  star: poly([[0, -34], [20, 28], [-32, -10], [32, -10], [-20, 28], [0, -34]], 60),
  calmHand: hand(3, 34, 2, 5),
  quickHand: hand(5, 50, 0.4, 1.1),
  frantic: hand(9, 70, 0.15, 0.35),
};
export const inputAt = (p: Path, tick: number, on = true): LightInput => {
  const [x, z] = p(tick / 20); return { x, z, on, source: 'script' };
};
export function play(sim: Sim, name: string, seconds: number, from = 0): SimEvent[] {
  const out: SimEvent[] = [];
  for (let k = Math.round(from * 20); k < Math.round((from + seconds) * 20); k++) out.push(...sim.step(inputAt(PATHS[name], k)));
  return out;
}
