import type { PathState, Stroke } from '../shared/contracts';
import { TICK_DT, TICK_HZ } from '../shared/constants';

export const CAPACITY = 1024;
export const TRACE_CAPACITY = 1024;
/** Tuning for how much of the visitor's movement becomes road. */
export const PEN = {
  start: 150, perSecond: 3.6, max: 580,       // new-road allowance, units
  string: 2.2, stringMax: 4.5, tightenAt: 0.75, // lazy-brush radius
  speed: 14, catchUp: 0.35, skim: 70,        // u/s; extra u/s per unit behind; u/s when not laying
  maxBehind: 90, resume: 48,                 // units
  join: 3,                                   // reuse an existing parallel road
  fineExtent: 16, fineString: 1.2, fineJoin: 1.2, // while the whole drawing is still small, keep its detail
};

export function newStroke(ceremonial: boolean): Stroke {
  return { pts: new Float32Array(CAPACITY * 2), n: 0, ticks: new Int32Array(CAPACITY), ceremonial };
}
export const newPath = (): PathState => ({
  strokes: [], length: 0, pen: { x: 0, z: 0 }, trace: new Float32Array(TRACE_CAPACITY * 2), traceN: 0, version: 0,
});

type Mode = 'lay' | 'reuse' | 'up';

/**
 * Follows the trail the light actually took, on a short string that swallows
 * jitter, and lays a road point every unit. It never edits a laid point and
 * never invents a line: when the road allowance runs out it lifts and later
 * sets down again on the real trail.
 */
export class Surveyor {
  // The light's trail, waiting to be surveyed.
  private tx: number[] = []; private tz: number[] = []; private jump: boolean[] = [];
  private head = 0; private behind = 0;
  private gx = 0; private gz = 0;                  // where on the trail the string is held
  private started = false;
  private mode: Mode = 'lay';
  private cur: Stroke | null = null;
  private dx = 0; private dz = 0;                  // smoothed pen heading
  private recent: number[] = [];                   // pen positions since leaving a road
  // Every laid point, flat, with its heading.
  private ax: number[] = []; private az: number[] = []; private ahx: number[] = []; private ahz: number[] = [];
  private x0 = 0; private x1 = 0; private z0 = 0; private z1 = 0; // extent of the light's trail
  private join = PEN.fineJoin; private leave = PEN.fineJoin + 0.8;
  private hit = -1; private hitD = Infinity;

  constructor(private readonly path: PathState, private readonly onPoint: (x: number, z: number) => void) {}

  /** Points laid by the visitor so far (x,z), for the settlers. */
  get count(): number { return this.ax.length; }
  pointX(i: number): number { return this.ax[i]; }
  pointZ(i: number): number { return this.az[i]; }

  /** Record where the light is now. */
  observe(x: number, z: number, lifted: boolean): void {
    const n = this.tx.length;
    if (!this.started) {
      this.started = true; this.gx = x; this.gz = z; this.path.pen.x = x; this.path.pen.z = z;
      this.recent = [x, z]; this.x0 = this.x1 = x; this.z0 = this.z1 = z;
      return;
    }
    const lx = n > this.head ? this.tx[n - 1] : this.gx, lz = n > this.head ? this.tz[n - 1] : this.gz;
    const d = Math.hypot(x - lx, z - lz);
    if (d < 0.2) return;
    this.x0 = Math.min(this.x0, x); this.x1 = Math.max(this.x1, x);
    this.z0 = Math.min(this.z0, z); this.z1 = Math.max(this.z1, z);
    this.tx.push(x); this.tz.push(z); this.jump.push(lifted);
    if (!lifted) this.behind += d;
  }

  step(tick: number): void {
    if (!this.started) return;
    const allow = Math.min(PEN.max, PEN.start + PEN.perSecond * tick / TICK_HZ);
    if (this.mode === 'lay' && this.path.length >= allow) { this.close(); this.mode = 'up'; }
    else if (this.mode === 'up' && allow - this.path.length >= PEN.resume) this.reopen();
    const use = Math.max(0, Math.min(1, (this.path.length / allow - PEN.tightenAt) / (1 - PEN.tightenAt)));
    const wide = Math.max(this.x1 - this.x0, this.z1 - this.z0) / PEN.fineExtent;
    const big = Math.max(0, Math.min(1, (wide - 0.75) * 2)), base = PEN.fineString + (PEN.string - PEN.fineString) * big;
    this.join = PEN.fineJoin + (PEN.join - PEN.fineJoin) * big; this.leave = this.join + 1;
    const string = base + (PEN.stringMax - base) * use;
    if (this.behind > PEN.maxBehind) this.skipAhead();
    let go = (this.mode === 'lay' ? PEN.speed + PEN.catchUp * this.behind : PEN.skim) * TICK_DT;
    while (go > 0 && this.head < this.tx.length) {
      const x = this.tx[this.head], z = this.tz[this.head];
      if (this.jump[this.head]) {
        this.close(); this.head++;
        this.gx = x; this.gz = z; this.path.pen.x = x; this.path.pen.z = z; this.dx = this.dz = 0;
        this.recent = [x, z];
        if (this.mode === 'reuse') this.mode = 'lay';
        continue;
      }
      const d = Math.hypot(x - this.gx, z - this.gz), s = Math.min(0.5, go, d);
      if (d <= s + 1e-9) { this.gx = x; this.gz = z; this.head++; }
      else { this.gx += (x - this.gx) / d * s; this.gz += (z - this.gz) / d * s; }
      go -= Math.max(s, 1e-3); this.behind = Math.max(0, this.behind - s);
      this.pull(string, tick, allow);
    }
    if (this.head > 512) {
      this.tx.splice(0, this.head); this.tz.splice(0, this.head); this.jump.splice(0, this.head); this.head = 0;
    }
  }

  private pull(string: number, tick: number, allow: number): void {
    const pen = this.path.pen, ex = this.gx - pen.x, ez = this.gz - pen.z, d = Math.hypot(ex, ez);
    if (d <= string) return;
    const m = d - string, ux = ex / d, uz = ez / d;
    pen.x += ux * m; pen.z += uz * m;
    const k = Math.min(1, m / 1.5);
    this.dx += (ux - this.dx) * k; this.dz += (uz - this.dz) * k;
    this.near(pen.x, pen.z);
    if (this.mode === 'lay') {
      if (this.cur ? this.hitD < this.join : this.hitD < this.join && this.recent.length >= 4) this.joinRoad(tick);
      else this.lay(tick, allow);
    } else {
      this.remember();
      if (this.mode === 'reuse' && this.hitD > this.leave) {
        if (this.path.length < allow) this.branch(tick, allow); else this.mode = 'up';
      }
    }
  }

  /** Nearest road running our way, ignoring what was laid a moment ago. */
  private near(x: number, z: number): void {
    const n = this.ax.length, h = Math.hypot(this.dx, this.dz) || 1, hx = this.dx / h, hz = this.dz / h;
    this.hit = -1; let best = (this.leave + 0.01) ** 2;
    for (let i = 0; i < n; i++) {
      const ex = this.ax[i] - x, ez = this.az[i] - z, d2 = ex * ex + ez * ez;
      if (d2 >= best) continue;
      const dot = this.ahx[i] * hx + this.ahz[i] * hz;
      if (Math.abs(dot) < 0.8) continue;
      if (this.cur && (n - i < 5 || (n - i < 12 && dot > 0))) continue;
      best = d2; this.hit = i;
    }
    this.hitD = this.hit < 0 ? Infinity : Math.sqrt(best);
  }

  private remember(): void {
    const r = this.recent, n = r.length, p = this.path.pen;
    if (n && Math.hypot(p.x - r[n - 2], p.z - r[n - 1]) < 1) return;
    r.push(p.x, p.z);
    if (r.length > 28) r.splice(0, 2);
  }

  private lay(tick: number, allow: number): void {
    const p = this.path.pen;
    if (!this.cur) {
      // Wait for a few units of intent, so there are no crumbs of road.
      this.remember();
      const r = this.recent;
      if (Math.hypot(p.x - r[0], p.z - r[1]) < 3) return;
      this.branch(tick, allow);
      return;
    }
    this.lineTo(p.x, p.z, tick, allow, false);
  }

  /** Lay whole units towards (x,z); with `all`, finish exactly there. */
  private lineTo(x: number, z: number, tick: number, allow: number, all: boolean): void {
    const s = this.cur;
    if (!s) return;
    for (;;) {
      const lx = s.pts[s.n * 2 - 2], lz = s.pts[s.n * 2 - 1], d = Math.hypot(x - lx, z - lz);
      if (d < 1) { if (all && d > 0.4) this.put(x, z, tick); return; }
      if (this.path.length >= allow + 4 || s.n >= CAPACITY) return;
      this.put(lx + (x - lx) / d, lz + (z - lz) / d, tick);
    }
  }

  private put(x: number, z: number, tick: number): void {
    const s = this.cur!;
    if (s.n >= CAPACITY) return;
    let hx = this.dx, hz = this.dz;
    if (s.n > 0) {
      hx = x - s.pts[s.n * 2 - 2]; hz = z - s.pts[s.n * 2 - 1];
      this.path.length += Math.hypot(hx, hz);
    }
    const h = Math.hypot(hx, hz) || 1;
    s.pts[s.n * 2] = x; s.pts[s.n * 2 + 1] = z; s.ticks[s.n] = tick; s.n++;
    this.ax.push(x); this.az.push(z); this.ahx.push(hx / h); this.ahz.push(hz / h);
    this.path.version++;
    this.onPoint(x, z);
  }

  /** Start a road from the remembered positions, growing out of a nearby road if there is one. */
  private branch(tick: number, allow: number): void {
    const r = this.recent;
    let from = 0, root = -1, bestD = this.leave * 1.3;
    for (let k = r.length - 2; k >= 0; k -= 2) {
      let d = Infinity, at = -1;
      for (let i = 0; i < this.ax.length; i++) {
        const e = Math.hypot(this.ax[i] - r[k], this.az[i] - r[k + 1]);
        if (e < d) { d = e; at = i; }
      }
      if (d < bestD) { bestD = d; root = at; from = k; }
      if (d < 0.8) break;
    }
    this.cur = newStroke(false);
    this.path.strokes.push(this.cur);
    this.mode = 'lay';
    if (root >= 0) this.put(this.ax[root], this.az[root], tick); else this.put(r[0], r[1], tick);
    for (let k = from; k < r.length; k += 2) this.lineTo(r[k], r[k + 1], tick, allow, false);
    this.lineTo(this.path.pen.x, this.path.pen.z, tick, allow, false);
    this.recent = [];
  }

  private joinRoad(tick: number): void {
    if (this.cur) {
      // Ease into the road a few units further on, rather than butting into its side.
      const i = this.hit, along = this.ahx[i] * this.dx + this.ahz[i] * this.dz > 0 ? 1 : -1;
      let j = i;
      for (let k = 1; k <= 4; k++) {
        const q = i + along * k;
        if (q < 0 || q >= this.ax.length || Math.hypot(this.ax[q] - this.ax[i], this.az[q] - this.az[i]) > k * 1.6) break;
        j = q;
      }
      this.lineTo(this.ax[j], this.az[j], tick, Infinity, true);
    }
    this.close();
    this.mode = 'reuse';
    this.recent = [this.path.pen.x, this.path.pen.z];
  }

  private reopen(): void {
    this.mode = this.hitD < this.leave ? 'reuse' : 'lay';
    this.recent = this.recent.slice(-6);
    if (!this.recent.length) this.recent = [this.path.pen.x, this.path.pen.z];
  }

  private close(): void {
    this.cur = null;
    this.recent = [this.path.pen.x, this.path.pen.z];
  }

  /** Far behind a very fast light: leave a gap and pick the trail up again nearer to it. */
  private skipAhead(): void {
    let left = 12, i = this.tx.length - 1;
    while (i > this.head && left > 0 && !this.jump[i]) {
      left -= Math.hypot(this.tx[i] - this.tx[i - 1], this.tz[i] - this.tz[i - 1]); i--;
    }
    this.head = i; this.jump[i] = true; this.behind = 12;
  }

  /** Lay a road planned by the citizens. Returns false when the stroke is full. */
  layCeremonial(s: Stroke, x: number, z: number, tick: number): boolean {
    if (s.n >= CAPACITY) return false;
    const hx = s.n ? x - s.pts[s.n * 2 - 2] : 1, hz = s.n ? z - s.pts[s.n * 2 - 1] : 0, h = Math.hypot(hx, hz) || 1;
    s.pts[s.n * 2] = x; s.pts[s.n * 2 + 1] = z; s.ticks[s.n] = tick; s.n++;
    this.ax.push(x); this.az.push(z); this.ahx.push(hx / h); this.ahz.push(hz / h);
    this.path.version++;
    this.onPoint(x, z);
    return true;
  }
}
