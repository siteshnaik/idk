import type { CreateSim, LightInput, SaveV1, Sim, SimEvent, Stroke, V2, WorldState } from '../shared/contracts';
import { CITIZENS_PER_BUILDING, FIELD_EVERY, MAX_BUILDINGS, PHASE_AT, TICK_HZ } from '../shared/constants';
import { mulberry32, type Rng } from '../shared/rng';
import { readSave, restore, toSave, yearsFor } from './absence';
import { planEmblem, resample } from './emblem';
import { Growth } from './growth';
import { isReal, Sun } from './light';
import { Feelings, newMood } from './mood';
import { newPath, newStroke, Surveyor, TRACE_CAPACITY } from './path';
import { duskGoal, isLocked, lightCap, Story } from './reveal';
import { FIRST_CLEAR, firstCamp, makeWay, settleOne } from './settle';

const PREPARE_TICKS = (PHASE_AT.lanterns - PHASE_AT.preparing) * TICK_HZ;

class Island implements Sim {
  readonly state: WorldState;
  private readonly rnd: Rng;
  private readonly growth: Growth;
  private readonly sun = new Sun();
  private readonly feelings = new Feelings();
  private readonly story = new Story();
  private readonly surveyor: Surveyor;
  private events: SimEvent[] = [];
  private pending: SimEvent[] = [];
  private planned: { stroke: Stroke; pts: Float32Array }[] | null = null; // ceremonial roads still to lay
  private plannedTotal = 0; private laid = 0;
  private emblemVersion = -1;
  private revealed = false;

  constructor(seedIn: number, raw: SaveV1 | null, absenceMs: number) {
    const save = readSave(raw), seed = save ? save.seed : Number.isFinite(seedIn) ? seedIn : 1;
    this.rnd = mulberry32(seed + (save ? save.visit * 7919 : 0));
    this.growth = new Growth(seed);
    this.state = {
      seed, tick: 0, phase: 'dawn', phaseTick: 0, light: { x: 0, z: 0, intensity: 0, speed: 0 },
      fields: this.growth.fields, buildings: [], path: newPath(), emblem: null, mood: newMood(), population: 0,
      visit: 1, years: 0, monument: null, oldRoads: [],
      stats: { litSeconds: 0, darkSeconds: 0, travelled: 0, circles: 0, panics: 0, longestLinger: 0 },
    };
    this.surveyor = new Surveyor(this.state.path, (x, z) => this.onRoad(x, z));
    if (save) {
      const years = yearsFor(absenceMs);
      restore(this.state, this.growth, save, years, this.rnd);
      if (years > 0) this.pending.push({ tick: 0, type: 'return', years, absenceMs });
    } else {
      this.state.buildings = firstCamp(this.rnd, seed);
      for (const b of this.state.buildings) this.growth.occupy(b.x, b.z);
    }
    this.count();
  }

  private emit = (e: SimEvent): void => { this.events.push(e); };
  private fold = (id: number): void => { this.events.push({ tick: this.state.tick, type: 'fold', id }); };
  private onRoad(x: number, z: number): void {
    this.growth.stamp(x, z);
    makeWay(this.state.buildings, x, z, this.state.tick, this.fold);
  }
  private count(): void {
    let n = 0;
    for (const b of this.state.buildings) if (b.foldTick < 0 && b.ruin === 0) n++;
    this.state.population = n * CITIZENS_PER_BUILDING;
  }
  private get dwell(): V2 { return this.feelings.favourite ?? { x: this.state.light.x, z: this.state.light.z }; }

  step(input: LightInput): readonly SimEvent[] {
    const s = this.state;
    this.events = this.pending; this.pending = [];
    if (s.phase === 'dawn') {
      if (!isReal(input)) return this.events; // the clock waits for the visitor
      this.emit({ tick: 0, type: 'firstLight' });
      this.story.go(s, 'living');
      this.emit({ tick: 0, type: 'phase', phase: 'living' });
    }
    s.tick++;
    if (this.story.step(s, input)) this.onPhase();

    const locked = isLocked(s.phase), lifted = this.sun.step(s.light, input, locked, lightCap(s)), lit = this.sun.on;
    const drawing = s.phase === 'living' || (s.phase === 'preparing' && !this.planned);
    if (drawing) {
      if (lit) {
        this.surveyor.observe(s.light.x, s.light.z, lifted);
        if (s.tick % 4 === 0 && s.path.traceN < TRACE_CAPACITY) {
          const n = s.path.traceN++; s.path.trace[n * 2] = s.light.x; s.path.trace[n * 2 + 1] = s.light.z;
        }
      }
      this.surveyor.step(s.tick);
    } else if (this.planned && s.phase === 'preparing') this.layPlanned((s.tick - s.phaseTick) / (PREPARE_TICKS - 2 * TICK_HZ));
    if (s.phase === 'preparing' && !this.planned && s.tick % TICK_HZ === 0) this.refreshEmblem();

    if (s.tick % FIELD_EVERY === 0) this.growth.step(s.light);
    if (!locked && s.tick % 12 === 0) this.settle();
    this.feelings.step(s, lit, !locked, duskGoal(s), this.emit);
    this.count();
    return this.events;
  }

  private get firstLantern(): V2 | null {
    const s = this.state, p = s.emblem?.strokes[0] ?? s.path.strokes[0]?.pts;
    return p && (s.emblem || s.path.strokes[0].n) ? { x: p[0], z: p[1] } : null;
  }

  private settle(): void {
    const s = this.state, t = s.tick / TICK_HZ;
    let standing = 0;
    for (const b of s.buildings) if (b.foldTick < 0 && b.ruin === 0) standing++;
    // Leave room for the town to keep growing after the reveal and on later visits.
    const room = s.phase === 'after' ? MAX_BUILDINGS : Math.min(s.visit > 1 ? 185 : 150, 14 + (s.visit > 1 ? 100 : 0) + t * 1.5);
    if (standing >= room || (s.phase !== 'after' && s.buildings.length >= MAX_BUILDINGS - 10)) return;
    const f = this.feelings.favourite;
    const b = settleOne(s.buildings, this.growth, this.rnd, {
      seed: s.seed, tick: s.tick, roads: this.surveyor, light: s.light, square: s.monument !== null, first: this.firstLantern,
      plaza: f && this.feelings.favouriteSeconds > 2 ? f : null,
    });
    if (b) this.emit({ tick: s.tick, type: 'building', id: b.id });
  }

  private onPhase(): void {
    const s = this.state;
    if (s.phase === 'preparing') {
      const plan = planEmblem(s.path, this.dwell);
      s.emblem = plan.emblem; this.emblemVersion = s.path.version;
      const at = this.firstLantern;
      if (at) for (const b of s.buildings) if (b.foldTick < 0 && Math.hypot(b.x - at.x, b.z - at.z) < FIRST_CLEAR) { b.foldTick = s.tick; this.fold(b.id); }
      if (plan.emblem.kind !== 'drawn') {
        this.planned = plan.emblem.strokes.slice(plan.own).map((p) => ({ stroke: newStroke(true), pts: resample(p, 1) }));
        this.plannedTotal = this.planned.reduce((n, p) => n + p.pts.length / 2, 0);
      }
    } else if (s.phase === 'lanterns') { if (this.planned) this.layPlanned(1); else this.refreshEmblem(); }
    else if (s.phase === 'hold') this.revealed = true;
    this.emit({ tick: s.tick, type: 'phase', phase: s.phase });
  }

  /** The visitor's drawing goes on growing until the lanterns come out. */
  private refreshEmblem(): void {
    const s = this.state;
    if (this.emblemVersion === s.path.version) return;
    this.emblemVersion = s.path.version;
    s.emblem = planEmblem(s.path, this.dwell).emblem;
  }

  private layPlanned(share: number): void {
    const goal = Math.ceil(Math.min(1, share) * this.plannedTotal);
    for (const p of this.planned!) {
      while (this.laid < goal && p.stroke.n < p.pts.length / 2) {
        if (p.stroke.n === 0) this.state.path.strokes.push(p.stroke);
        const i = p.stroke.n * 2;
        if (!this.surveyor.layCeremonial(p.stroke, p.pts[i], p.pts[i + 1], this.state.tick)) break;
        this.laid++;
      }
      if (this.laid >= goal) return;
    }
  }

  /** From the reveal, jump to the finished drawing; from the finished drawing, go back to playing. */
  skipReveal(): void {
    const s = this.state;
    if (!isLocked(s.phase)) return;
    this.story.go(s, s.phase === 'hold' ? 'after' : 'hold');
    this.revealed = true;
    this.pending.push({ tick: s.tick, type: 'phase', phase: s.phase });
  }

  toSave(nowMs: number): SaveV1 { return toSave(this.state, this.revealed, this.dwell, nowMs); }

  hash(): string {
    const s = this.state, f = new Float64Array(1), w = new Uint32Array(f.buffer);
    let a = 2166136261, b = 40389;
    const add = (v: number): void => {
      f[0] = v;
      a = Math.imul(a ^ w[0], 16777619); a = Math.imul(a ^ (a >>> 13) ^ w[1], 16777619);
      b = Math.imul(b ^ w[1], 2246822519); b = Math.imul(b ^ (b >>> 15) ^ w[0], 3266489917);
    };
    const all = (v: ArrayLike<number>, n = v.length): void => { add(n); for (let i = 0; i < n; i++) add(v[i]); };
    const text = (t: string): void => { for (let i = 0; i < t.length; i++) add(t.charCodeAt(i)); };
    add(s.seed); add(s.tick); text(s.phase); add(s.phaseTick); add(s.visit); add(s.years); add(s.population);
    all([s.light.x, s.light.z, s.light.intensity, s.light.speed]);
    all(Object.values(s.mood)); all(Object.values(s.stats));
    for (const k of ['exposure', 'growth', 'crop', 'avenueDist'] as const) all(s.fields[k]);
    for (const c of s.buildings) { text(c.kind); all([c.x, c.z, c.rot, c.size, c.floors, c.bornTick, c.foldTick, c.ruin, c.seed]); }
    for (const p of s.path.strokes) { all(p.pts, p.n * 2); all(p.ticks, p.n); }
    all([s.path.length, s.path.pen.x, s.path.pen.z]); all(s.path.trace, s.path.traceN * 2);
    for (const e of [s.emblem, s.monument]) { add(e ? 1 : 0); if (e) { text(e.kind); for (const p of e.strokes) all(p); } }
    return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
  }
}

export const createSim: CreateSim = ({ seed, save, absenceMs }) => new Island(seed, save, absenceMs);
