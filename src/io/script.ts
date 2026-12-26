import type { InputDriver } from '../shared/contracts';
import { TICK_HZ } from '../shared/constants';

type Path = (s: number) => readonly [number, number];
const TAU = Math.PI * 2;

const NAMED: Record<string, Path> = {
  spiral: (s) => { const t = Math.min(s, 145), r = 5 + t * 0.21; return [Math.cos(t * 0.16) * r, Math.sin(t * 0.16) * r]; },
  scribble: (s) => [Math.sin(s * 0.31) * 24 + Math.sin(s * 0.83) * 8, Math.cos(s * 0.23) * 22 + Math.sin(s * 0.67) * 9],
  // 0.7 turns a second at radius 8: enough to start a dance (1.5 turns in 2.5s) and still under the panic speed.
  circle: (s) => [Math.cos(s * 0.7 * TAU) * 8 + 4, Math.sin(s * 0.7 * TAU) * 8 + 2],
  still: () => [6, 4],
};

/**
 * Plays a path by name, or as "x,z,sec;x,z,sec": the sun is at x,z exactly `sec` seconds
 * after the start, moving in straight lines between points and waiting at the last one.
 * The result depends only on the tick.
 */
export function createScript(spec: string): InputDriver {
  const path = Object.hasOwn(NAMED, spec) ? NAMED[spec] : parse(spec);
  if (!path) console.warn(`Unknown path "${spec}"; using "still".`);
  const at = path ?? NAMED.still;
  return {
    sample(tick) {
      const [x, z] = at(Math.max(0, tick) / TICK_HZ);
      return { x, z, on: true, source: 'script' };
    },
    dispose() {},
  };
}

function parse(spec: string): Path | null {
  const pts = spec.split(';').filter((p) => p.trim()).map((p) => p.split(',').map((v) => (v.trim() ? Number(v) : NaN)));
  if (!pts.length || pts.some((p) => p.length !== 3 || !p.every(Number.isFinite))) return null;
  pts.sort((a, b) => a[2] - b[2]);
  return (s) => {
    const i = pts.findIndex((p) => p[2] > s);
    if (i === 0) return [pts[0][0], pts[0][1]];
    if (i === -1) return [pts[pts.length - 1][0], pts[pts.length - 1][1]];
    const a = pts[i - 1], b = pts[i], k = (s - a[2]) / (b[2] - a[2]);
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  };
}
