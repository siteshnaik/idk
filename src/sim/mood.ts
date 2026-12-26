import type { Light, Mood, SimEvent, V2, WorldState } from '../shared/contracts';
import { PANIC_SPEED, TICK_DT, TICK_HZ } from '../shared/constants';

const N = 60;                       // six seconds of light positions at 10Hz
const WINDOWS = [25, 40, 60];
const ease = (dt: number, tau: number): number => 1 - Math.exp(-dt / tau);

export const newMood = (): Mood => ({ awe: 0, panic: 0, dance: 0, dark: 0.9, danceX: 0, danceZ: 0, danceR: 8, danceDir: 1, walkPhase: 0, dancePhase: 0 });

interface Turn { turns: number; dir: 1 | -1; x: number; z: number; r: number }

export class Feelings {
  private hx = new Float64Array(N); private hz = new Float64Array(N); private hn = 0;
  private circling: Turn | null = null;
  private calm = true;
  private turned = 0; private saidTurns = 0; private lastA = NaN;
  private anchor: V2 = { x: 0, z: 0 }; private linger = 0; private lingerNext = 4;
  private away = 0; private awayNext = 12;
  // Time spent per 4-unit cell, to find where the light likes to be.
  private dwell = new Float64Array(1024); private dwx = new Float64Array(1024); private dwz = new Float64Array(1024);
  private top = -1;

  get favourite(): V2 | null {
    const t = this.top;
    return t < 0 ? null : { x: this.dwx[t] / this.dwell[t], z: this.dwz[t] / this.dwell[t] };
  }
  get favouriteSeconds(): number { return this.top < 0 ? 0 : this.dwell[this.top]; }

  /** `lit` = the visitor is shining; `free` = not in the locked reveal. */
  step(s: WorldState, lit: boolean, free: boolean, darkGoal: number, emit: (e: SimEvent) => void): void {
    const m = s.mood, l = s.light, tick = s.tick, dt = TICK_DT;
    m.dark += (darkGoal - m.dark) * ease(dt, darkGoal < m.dark ? 4 : 1.2);
    if (lit) { s.stats.litSeconds += dt; s.stats.travelled += l.speed * dt; } else if (free) s.stats.darkSeconds += dt;
    if (tick % 2 === 0) { this.watch(l, lit); this.circling = this.findCircle(m.dance > 0.1 ? 1 : 1.5); }

    const c = lit ? this.circling : null;
    if (c) {
      m.dance = Math.min(1, m.dance + dt * 1.2);
      const k = ease(dt, 0.6), first = m.dance < 0.1;
      if (first) { m.danceX = c.x; m.danceZ = c.z; m.danceR = c.r; }
      m.danceX += (c.x - m.danceX) * k; m.danceZ += (c.z - m.danceZ) * k; m.danceR += (c.r - m.danceR) * k;
      const a = Math.atan2(l.z - m.danceZ, l.x - m.danceX);
      const reversed = c.dir !== m.danceDir;
      if (Number.isNaN(this.lastA) || reversed) { this.turned = this.saidTurns = 0; if (Number.isNaN(this.lastA)) this.turned = c.turns; }
      else { let d = a - this.lastA; d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2; this.turned += Math.max(-0.05, d * c.dir / (Math.PI * 2)); }
      m.danceDir = c.dir; this.lastA = a;
      const whole = Math.floor(this.turned);
      if (whole > this.saidTurns) {
        s.stats.circles += whole - this.saidTurns;
        if (this.saidTurns === 0 || whole % 5 === 0) emit({ tick, type: 'circle', turns: whole, dir: c.dir });
        this.saidTurns = whole;
      }
    } else {
      m.dance = Math.max(0, m.dance - dt * 0.3);
      this.lastA = NaN;
    }

    if (l.speed > PANIC_SPEED && !c && m.dance < 0.3) m.panic = Math.min(1, m.panic + dt * 2);
    else m.panic = Math.max(0, m.panic - dt * (0.5 + m.dance));
    if (this.calm && m.panic > 0.5) { this.calm = false; s.stats.panics++; emit({ tick, type: 'panic', speed: l.speed }); }
    else if (m.panic < 0.15) this.calm = true;

    const gentle = Math.max(0, 1 - l.speed / 30);
    m.awe += (l.intensity * gentle * (1 - m.panic) - m.awe) * ease(dt, 1.4);
    m.walkPhase += dt * 0.4 * (1 + 1.5 * m.panic) * (1 - 0.4 * m.dark);
    m.dancePhase += dt * 1.3 * m.dance;

    if (!free) { this.linger = this.away = 0; return; }
    // Lingering: the light keeps within three units of one spot.
    if (lit && Math.hypot(l.x - this.anchor.x, l.z - this.anchor.z) < 3) {
      this.linger += dt;
      s.stats.longestLinger = Math.max(s.stats.longestLinger, this.linger);
      if (this.linger >= this.lingerNext) { emit({ tick, type: 'linger', seconds: Math.round(this.linger) }); this.lingerNext *= 2.5; }
    } else { this.anchor = { x: l.x, z: l.z }; this.linger = 0; this.lingerNext = 4; }
    // Darkness: the favourite place has not been lit for a while.
    const f = this.favourite;
    if (f && (!lit || Math.hypot(l.x - f.x, l.z - f.z) > 16)) {
      this.away += dt;
      if (this.away >= this.awayNext) { emit({ tick, type: 'dark', seconds: Math.round(this.away) }); this.awayNext *= 2.5; }
    } else { this.away = 0; this.awayNext = 12; }
  }

  private watch(l: Light, lit: boolean): void {
    if (!lit) { this.hn = 0; return; }
    const i = this.hn++ % N; this.hx[i] = l.x; this.hz[i] = l.z;
    const c = (Math.floor(l.z / 4) + 16) * 32 + Math.floor(l.x / 4) + 16, dt = 2 / TICK_HZ;
    this.dwell[c] += dt; this.dwx[c] += l.x * dt; this.dwz[c] += l.z * dt;
    if (this.top < 0 || this.dwell[c] > this.dwell[this.top]) this.top = c;
  }

  private findCircle(need: number): Turn | null {
    for (const w of WINDOWS) {
      if (this.hn < w) return null;
      const at = (k: number): number => (this.hn - w + k) % N;
      let cx = 0, cz = 0;
      for (let k = 0; k < w; k++) { cx += this.hx[at(k)]; cz += this.hz[at(k)]; }
      cx /= w; cz /= w;
      let sum = 0, abs = 0, r = 0, r2 = 0, prev = 0;
      for (let k = 0; k < w; k++) {
        const x = this.hx[at(k)] - cx, z = this.hz[at(k)] - cz, a = Math.atan2(z, x), q = Math.hypot(x, z);
        r += q; r2 += q * q;
        if (k) { let d = a - prev; d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2; sum += d; abs += Math.abs(d); }
        prev = a;
      }
      r /= w;
      const spread = Math.sqrt(Math.max(0, r2 / w - r * r));
      const turns = Math.abs(sum) / (Math.PI * 2);
      if (turns >= need && Math.abs(sum) > 0.85 * abs && r > 3 && r < 16 && spread < 0.4 * r) return { turns, dir: sum > 0 ? 1 : -1, x: cx, z: cz, r };
    }
    return null;
  }
}
