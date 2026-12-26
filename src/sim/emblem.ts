import type { Emblem, PathState, V2 } from '../shared/contracts';

type Line = number[]; // x,z pairs
export const STEP = 0.75;
/** Below either of these the visitor barely moved, and the citizens add to the drawing. */
export const SMALL = { length: 60, extent: 18 };

export function lineLength(p: ArrayLike<number>): number {
  let s = 0;
  for (let i = 2; i < p.length; i += 2) s += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  return s;
}
/** Removes hand tremor only: a small binomial blur that keeps both ends. */
function settle(p: Line, passes: number): Line {
  let a = p;
  for (let k = 0; k < passes; k++) {
    const b = a.slice();
    for (let i = 2; i < a.length - 2; i++) b[i] = (a[i - 2] + 2 * a[i] + a[i + 2]) / 4;
    a = b;
  }
  return a;
}
function chaikin(p: Line): Line {
  if (p.length < 6) return p;
  const o: Line = [p[0], p[1]];
  for (let i = 0; i + 3 < p.length; i += 2) {
    const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3];
    o.push(ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25, ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75);
  }
  o.push(p[p.length - 2], p[p.length - 1]);
  return o;
}
export function resample(p: ArrayLike<number>, step = STEP): Float32Array {
  const total = lineLength(p);
  if (p.length < 4 || total < 1e-6) return Float32Array.from(p);
  const n = Math.max(1, Math.round(total / step)), s = total / n, o = new Float32Array((n + 1) * 2);
  let at = 0, i = 2, segStart = 0;
  for (let k = 0; k <= n; k++) {
    at = Math.min(total, k * s);
    let seg = Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
    while (segStart + seg < at - 1e-9 && i + 2 < p.length) {
      segStart += seg; i += 2; seg = Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
    }
    const f = seg > 0 ? Math.min(1, (at - segStart) / seg) : 0;
    o[k * 2] = p[i - 2] + (p[i] - p[i - 2]) * f; o[k * 2 + 1] = p[i - 1] + (p[i + 1] - p[i - 1]) * f;
  }
  return o;
}
/** When a road runs into itself soon after it starts, or just before it ends, drop the loose end so loops close. */
function tuckEnd(p: Line): Line {
  const n = p.length / 2;
  let arc = 0;
  for (let i = 0; i < n && arc < 6; i++) {
    let far = 0, best = 1.3, at = -1;
    for (let j = i + 1; j < n; j++) {
      far += Math.hypot(p[j * 2] - p[j * 2 - 2], p[j * 2 + 1] - p[j * 2 - 1]);
      const d = Math.hypot(p[j * 2] - p[i * 2], p[j * 2 + 1] - p[i * 2 + 1]);
      if (far > 14 && d < best) { best = d; at = j; }
    }
    if (at >= 0) return i === 0 ? p : [p[at * 2], p[at * 2 + 1], ...p.slice(i * 2 + 2)];
    if (i + 1 < n) arc += Math.hypot(p[i * 2 + 2] - p[i * 2], p[i * 2 + 3] - p[i * 2 + 1]);
  }
  return p;
}
/** If the last few units run alongside the first few, cut the overlap so exactly one lap remains. */
function oneLap(p: Line): Line {
  const n = p.length / 2;
  let best = 2.4, a = -1, b = -1;
  for (let i = 0; i < Math.min(9, n); i++) for (let j = n - 1; j >= Math.max(i + 15, n - 9); j--) {
    const d = Math.hypot(p[i * 2] - p[j * 2], p[i * 2 + 1] - p[j * 2 + 1]);
    if (d < best) { best = d; a = i; b = j; }
  }
  return a < 0 ? p : p.slice(a * 2, b * 2 + 2);
}
const flip = (p: Line): Line => { const o: Line = []; for (let i = p.length - 2; i >= 0; i -= 2) o.push(p[i], p[i + 1]); return o; };
/** The visitor's road as it was laid, minus tremor. Loops that meet themselves are closed. */
function finish(raw: Line): Float32Array {
  const lapped = oneLap(raw), loop = lapped !== raw;
  let p = loop ? lapped : flip(tuckEnd(flip(tuckEnd(raw))));
  const n = p.length, closed = loop && n > 40;
  if (!closed) return resample(chaikin(chaikin(settle(p, 6))));
  // Smooth across the seam by running a little past it both ways, then cut back to one lap.
  const mx = (p[0] + p[n - 2]) / 2, mz = (p[1] + p[n - 1]) / 2, body = p.slice(2, n - 2), pad = 16;
  const lap = [mx, mz, ...body];
  p = settle([...lap.slice(-pad), ...lap, ...lap.slice(0, pad + 2)], 6).slice(pad, pad + lap.length + 2);
  return resample(chaikin(chaikin(p)));
}

const ring = (c: V2, r: number, a0 = -Math.PI / 2): Line => {
  const o: Line = [], n = Math.max(24, Math.ceil(r * 5));
  for (let i = 0; i <= n; i++) o.push(c.x + Math.cos(a0 + i / n * Math.PI * 2) * r, c.z + Math.sin(a0 + i / n * Math.PI * 2) * r);
  return o;
};
const ray = (c: V2, a: number, r0: number, r1: number): Line =>
  [c.x + Math.cos(a) * r0, c.z + Math.sin(a) * r0, c.x + Math.cos(a) * r1, c.z + Math.sin(a) * r1];

export interface Plan { emblem: Emblem; own: number } // the first `own` strokes are the visitor's
const make = (kind: Emblem['kind'], own: Float32Array[], added: Line[]): Plan => {
  const strokes = own.concat(added.map((p) => resample(p)));
  return { own: own.length, emblem: { kind, strokes, length: strokes.reduce((s, p) => s + lineLength(p), 0) } };
};

/** A sun drawn around the place the visitor stayed. */
function still(dwell: V2): Plan {
  const r = Math.hypot(dwell.x, dwell.z), k = r > 25 ? 25 / r : 1, c = { x: dwell.x * k, z: dwell.z * k };
  const lines: Line[] = [ring(c, 7)];
  for (let i = 0; i < 8; i++) lines.push(ray(c, -Math.PI / 2 + i * Math.PI / 4, 9.5, i % 2 ? 13.5 : 16.5));
  return make('still', [], lines);
}

/** The visitor's small mark, untouched, answered five or six times around the island. */
function rosette(own: Float32Array[], c: V2, extent: number): Plan {
  const cr = Math.hypot(c.x, c.z), added: Line[] = [], O = { x: 0, z: 0 };
  const turned = (a: number, move: V2): void => {
    const ca = Math.cos(a), sa = Math.sin(a);
    for (const s of own) {
      const o: Line = [];
      for (let i = 0; i < s.length; i += 2) {
        const x = s[i] - c.x, z = s[i + 1] - c.z;
        o.push(c.x + move.x + x * ca - z * sa, c.z + move.z + x * sa + z * ca);
      }
      added.push(o);
    }
  };
  const room = 41 - cr;
  if (room < extent * 1.5 + 5) {
    // Too near the shore for a flower: a wheel around the island centre.
    const a0 = Math.atan2(c.z, c.x);
    for (let i = 1; i < 6; i++) {
      const a = i * Math.PI / 3;
      turned(a, { x: Math.cos(a0 + a) * cr - c.x, z: Math.sin(a0 + a) * cr - c.z });
    }
    const hub = Math.max(3, Math.min(7, cr - extent / 2 - 4));
    added.push(ring(O, hub, a0));
    for (let i = 0; i < 6; i++) added.push(ray(O, a0 + Math.PI / 6 + i * Math.PI / 3, hub + 1.5, Math.min(40, cr + extent / 2)));
  } else {
    // Near the middle: the mark is the heart of a flower.
    const d = Math.min(extent + 4, room - extent / 2 - 2.5);
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 3;
      turned(a + Math.PI / 2, { x: Math.cos(a) * d, z: Math.sin(a) * d });
    }
    const R = Math.min(room, d + extent / 2 + 3);
    for (let i = 0; i < 6; i++) added.push(ray(c, -Math.PI / 3 + i * Math.PI / 3, extent / 2 + 3, R - 2));
    added.push(ring(c, R));
  }
  return make('rosette', own, added);
}

export function planEmblem(path: PathState, dwell: V2): Plan {
  const mine = path.strokes.filter((s) => !s.ceremonial && s.n > 1);
  if (path.length < 4 || !mine.length) return still(dwell);
  const long = mine.reduce((m, s) => Math.max(m, s.n), 0);
  const lines = (list: typeof mine): Float32Array[] => list.map((s) => finish(Array.from(s.pts.subarray(0, s.n * 2))));
  let own = lines(mine.filter((s) => s.n >= 6 || s.n === long));
  // A very small mark reads best as its one longest line.
  if (span(own).extent < 12) own = lines([mine.find((s) => s.n === long)!]);
  const { extent, centre } = span(own);
  if (path.length < SMALL.length || extent < SMALL.extent) return rosette(own, centre, extent);
  return make('drawn', own, []);
}

function span(lines: Float32Array[]): { extent: number; centre: V2 } {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const s of lines) for (let i = 0; i < s.length; i += 2) {
    x0 = Math.min(x0, s[i]); x1 = Math.max(x1, s[i]); z0 = Math.min(z0, s[i + 1]); z1 = Math.max(z1, s[i + 1]);
  }
  return { extent: Math.max(x1 - x0, z1 - z0), centre: { x: (x0 + x1) / 2, z: (z0 + z1) / 2 } };
}
