import type { Building, Emblem, Phase, Stroke, WorldState } from './contracts';
import { BUILD_R, CITIZENS_PER_BUILDING, GRID, HALF, LIGHT_FALLOFF, PHASE_AT, TICK_HZ } from './constants';
import { mulberry32 } from './rng';
import { isLand } from './terrain';

export type MockPath = 'spiral' | 'still' | 'scribble';
const at = (kind: MockPath, s: number): [number, number] => {
  if (kind === 'still') return [6, 4];
  if (kind === 'spiral') { const r = 5 + s * 0.21; return [Math.cos(s * 0.16) * r, Math.sin(s * 0.16) * r]; }
  return [Math.sin(s * 0.31) * 24 + Math.sin(s * 0.83) * 8, Math.cos(s * 0.23) * 22 + Math.sin(s * 0.67) * 9];
};
const phaseAt = (t: number): Phase =>
  t < 0 ? 'dawn' : t < PHASE_AT.preparing ? 'living' : t < PHASE_AT.lanterns ? 'preparing'
    : t < PHASE_AT.rise ? 'lanterns' : t < PHASE_AT.drawing ? 'rise' : t < PHASE_AT.hold ? 'drawing' : 'hold';

/** A plausible world for building modules alone. Not the simulation. t = seconds since first light; negative = dawn. */
export function mockWorld(t: number, kind: MockPath = 'spiral', years = 0, seed = 7): WorldState {
  const rnd = mulberry32(seed), tick = Math.max(0, Math.round(t * TICK_HZ));
  const pts = new Float32Array(2048), ticks = new Int32Array(1024), raw: number[] = [];
  const end = Math.min(Math.max(t, 0), PHASE_AT.lanterns);
  let n = 0, len = 0, px = NaN, pz = NaN;
  for (let s = 0; s <= end; s += 0.05) {
    const [x, z] = at(kind, s);
    if (Math.round(s * 20) % 4 === 0) raw.push(x, z);
    const d = Number.isNaN(px) ? 1 : Math.hypot(x - px, z - pz);
    if (d >= 1 && n < 1024) { pts[n * 2] = x; pts[n * 2 + 1] = z; ticks[n++] = Math.round(s * TICK_HZ); len += d; px = x; pz = z; }
  }
  const stroke: Stroke = { pts, n, ticks, ceremonial: false };
  const mk = () => new Float32Array(GRID * GRID);
  const exposure = mk(), growth = mk(), crop = mk(), avenueDist = mk();
  const [lx, lz] = at(kind, end);
  for (let i = 0; i < GRID * GRID; i++) {
    const x = (i % GRID) - HALF + 0.5, z = Math.floor(i / GRID) - HALF + 0.5;
    let d = 99;
    for (let k = 0; k < n; k++) d = Math.min(d, Math.hypot(pts[k * 2] - x, pts[k * 2 + 1] - z));
    avenueDist[i] = d;
    if (!isLand(x, z, seed) || t < 0) continue;
    exposure[i] = Math.exp(-((x - lx) ** 2 + (z - lz) ** 2) / LIGHT_FALLOFF);
    growth[i] = Math.min(1, Math.exp(-d / 7) * Math.min(1, t / 40));
    crop[i] = growth[i] > 0.3 && d > 3 && d < 9 ? growth[i] : 0;
  }
  const buildings: Building[] = [];
  const want = t < 0 ? 8 : Math.min(160, 8 + Math.floor(t * 1.1));
  for (let tries = 0; tries < 6000 && buildings.length < want; tries++) {
    const x = (rnd() * 2 - 1) * BUILD_R, z = (rnd() * 2 - 1) * BUILD_R, id = buildings.length;
    const d = avenueDist[Math.floor(z + HALF) * GRID + Math.floor(x + HALF)];
    if (Math.hypot(x, z) > BUILD_R || (id >= 8 && (d < 2 || d > 9))) continue;
    if (buildings.some((b) => Math.hypot(b.x - x, b.z - z) < 2.6)) continue;
    const ruin = years > 0 && rnd() < 0.35 ? 0.4 + rnd() * 0.6 : 0, tower = years > 0 && !ruin && rnd() < 0.2;
    buildings.push({ id, x, z, kind: id < 8 ? 'tent' : tower ? 'tower' : rnd() < 0.1 ? 'granary' : 'house',
      rot: rnd() * Math.PI * 2, size: 0.8 + rnd() * 0.8, floors: tower ? 4 : 1,
      bornTick: years > 0 || id < 8 ? 0 : Math.round((id - 8) / 1.1 * TICK_HZ), foldTick: -1, ruin, seed: rnd() });
  }
  const line: number[] = [];
  if (kind === 'still') for (let a = 0; a <= 64; a++) line.push(6 + Math.cos(a / 64 * Math.PI * 2) * 12, 4 + Math.sin(a / 64 * Math.PI * 2) * 12);
  else for (let s = 0; s <= PHASE_AT.lanterns; s += 0.15) line.push(...at(kind, s));
  const drawing: Emblem = { kind: kind === 'still' ? 'still' : 'drawn', strokes: [new Float32Array(line)], length: line.length * 0.375 };
  const phase = phaseAt(t), start = phase === 'dawn' ? 0 : PHASE_AT[phase as keyof typeof PHASE_AT];
  const night = t < 0 ? 0.9 : Math.min(1, Math.max(0, (t - 105) / 40));
  return {
    seed, tick, phase, phaseTick: start * TICK_HZ,
    light: { x: lx, z: lz, intensity: t < 0 || t >= PHASE_AT.rise ? 0 : 1 - night * 0.8, speed: 5 },
    fields: { exposure, growth, crop, avenueDist, version: 1 }, buildings,
    path: { strokes: n ? [stroke] : [], length: len, pen: { x: lx, z: lz }, trace: new Float32Array(raw), traceN: raw.length / 2, version: 1 },
    emblem: t >= PHASE_AT.preparing ? drawing : null,
    mood: { awe: 0.4, panic: 0, dance: 0, dark: night, danceX: 0, danceZ: 0, danceR: 8, danceDir: 1, walkPhase: tick * 0.02, dancePhase: 0 },
    population: buildings.length * CITIZENS_PER_BUILDING, visit: years > 0 ? 2 : 1, years,
    monument: years > 0 ? drawing : null, oldRoads: years > 0 ? drawing.strokes : [],
    stats: { litSeconds: Math.max(0, t), darkSeconds: 0, travelled: len, circles: 0, panics: 0, longestLinger: 4 },
  };
}
