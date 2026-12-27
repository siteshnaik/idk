import type { SimEvent, V2, WorldState } from '../shared/contracts';
import { GRID, HALF, TICK_HZ } from '../shared/constants';
import { hash2, mulberry32 } from '../shared/rng';

/**
 * The villagers' one-line diary (docs/DIRECTION.md section 5). Every line has a condition measured
 * from the world, checked at the moment it is offered. Two lines from the brief are left out because
 * nothing in the world backs them yet: 16 (the temple) and 37 (the empty chair).
 */
export interface Chronicle {
  event(e: SimEvent, s: WorldState): void;
  /** Call often; it watches how the light is used. `idle` is seconds spent waiting for a first input. */
  observe(s: WorldState, idle: number): void;
  /** The best true line not yet used this visit, or null. A returned line counts as used. */
  next(s: WorldState): string | null;
}
type Topic = 'idle' | 'return' | 'first' | 'linger' | 'growth' | 'dark' | 'fast' | 'circle' | 'still' | 'lanterns';
type Line = readonly [id: number, topic: Topic, when: (s: WorldState) => string | false | null];

const PRIORITY: Record<Topic, number> = { lanterns: 12, fast: 9, circle: 8, return: 7, first: 6.5, linger: 5, growth: 4.5, dark: 4.5, still: 3, idle: 1 };
const HILLS = ['Kettle Hill', 'Button Hill', 'Thumb Hill'];
const near = (a: V2, b: V2, r: number) => Math.hypot(a.x - b.x, a.z - b.z) < r;
const field = (f: Float32Array, p: V2) => f[Math.floor(p.z + HALF) * GRID + Math.floor(p.x + HALF)] ?? 0;
const count = (n: number) => Math.floor(n).toLocaleString('en');

/** A name for real ground: one of the three hills in terrain.ts, or a shore by compass. Null where nothing is named. */
export function placeAt(p: V2, seed: number): string | null {
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + hash2(i, 1, seed) * 1.6, d = 15 + hash2(i, 2, seed) * 14;
    if (near(p, { x: Math.cos(a) * d, z: Math.sin(a) * d }, 9)) return HILLS[i];
  }
  const r = Math.hypot(p.x, p.z);
  if (r < 8) return 'the middle';
  if (r < 26) return null;
  return Math.abs(p.x) > Math.abs(p.z) ? (p.x > 0 ? 'the east shore' : 'the west shore') : (p.z > 0 ? 'the south shore' : 'the north shore');
}

export function createChronicle(seed: number): Chronicle {
  const rnd = mulberry32(seed ^ 0x5eed), used = new Set<number>();
  let last: Topic | null = null, t = 0, idle = 0, firsts = 0;
  let firstAt = -99, lastTick = -1;
  let linger = { at: -99, seconds: 0, place: null as string | null };
  let house = { at: -99, n: 0, second: null as string | null };
  let panic = { at: -99, speed: 0 }, panicking = false, calmAt = -99;
  let circle = { at: -99, turns: 0, dir: 0, flipped: false }, dancing = false, danceEnd = -99;
  let home: (V2 & { place: string }) | null = null, dwell = 0, leftAt = -1, stillFor = 0;

  const since = (at: number, max: number) => t - at < max;
  const neighbours = (s: WorldState, p: V2) => s.buildings.some((b) => b.foldTick < 0 && b.ruin === 0 && near(b, p, 12));
  /** Seconds since the light left a place where somebody lives, or -1. */
  const away = (s: WorldState) => (home && leftAt >= 0 && field(s.fields.exposure, home) < 0.35 && neighbours(s, home) ? t - leftAt : -1);
  const walked = (s: WorldState, bend: boolean) => s.path.strokes.some((k) => {
    if (k.ceremonial || k.n < 14) return false;
    if (!bend) return true;
    let turn = 0;
    for (let i = 6; i + 3 < k.n; i += 3) {
      const h = (j: number) => Math.atan2(k.pts[j * 2 + 1] - k.pts[j * 2 - 5], k.pts[j * 2] - k.pts[j * 2 - 6]);
      const d = h(i + 3) - h(i);
      turn += Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
    }
    return turn > 1;
  });
  const lingering = () => since(linger.at, 9);
  const first = (s: WorldState) => s.visit === 1 && since(firstAt, 16) && firsts < 2;
  const back = (s: WorldState) => s.visit > 1 && s.phase !== 'dawn' && t < 100;
  const spinning = () => since(circle.at, 8);
  const still = (s: WorldState, sec: number) => stillFor > sec && s.stats.travelled > 12 && s.light.intensity > 0.5;

  const lines: readonly Line[] = [
    [1, 'first', (s) => first(s) && 'The sun arrived. We were not dressed.'],
    [2, 'first', (s) => first(s) && s.stats.travelled > 4 && 'It moved. We have agreed it is alive.'],
    [3, 'first', (s) => first(s) && neighbours(s, s.light) && 'Someone waved. It is too early to say who started it.'],
    [4, 'first', (s) => first(s) && 'Day one. Bright, with opinions.'],
    [5, 'first', (s) => first(s) && 'We had a speech prepared. We squinted instead.'],
    [6, 'linger', () => lingering() && linger.place && linger.seconds >= 2 && `It stayed at ${linger.place} for ${count(linger.seconds)} seconds. We built a calendar.`],
    [7, 'linger', (s) => lingering() && linger.place && neighbours(s, s.light) && `It likes ${linger.place}. Rents have risen.`],
    [8, 'linger', (s) => lingering() && field(s.fields.growth, s.light) > 0.15 && 'The grass took this personally.'],
    [9, 'linger', () => lingering() && 'It rested here. So did we.'],
    [10, 'linger', () => lingering() && linger.place && `Warmth at ${linger.place}. A committee is enjoying it.`],
    [11, 'linger', (s) => lingering() && field(s.fields.crop, s.light) > 0.2 && 'It looked at the wheat. The wheat stood straighter.'],
    [12, 'linger', () => lingering() && linger.seconds >= 8 && `${count(linger.seconds)} seconds of light. A child called it summer.`],
    [13, 'growth', () => since(house.at, 9) && house.n > 0 && `House number ${count(house.n)}. The door is nearly a rectangle.`],
    [14, 'growth', (s) => walked(s, false) && 'We paved where it walked. It seemed polite.'],
    [15, 'growth', (s) => walked(s, true) && 'The road bends because the sun did.'],
    [17, 'growth', () => since(house.at, 9) && house.second && `${cap(house.second)} has a second house. It is now a city.`],
    [18, 'dark', (s) => between(away(s), 4, 25) && `It left ${home!.place}. We lit a window, just in case.`],
    [19, 'dark', (s) => away(s) > 8 && `Dark at ${home!.place}. We told stories about noon.`],
    [20, 'dark', (s) => away(s) > 8 && 'The fire is a small sun. We haven\u2019t told the big one.'],
    [21, 'dark', (s) => away(s) > 15 && `${cap(home!.place)} has waited ${count(away(s))} seconds. Nobody is counting.`],
    [22, 'dark', (s) => away(s) > 6 && s.light.intensity > 0.5 && 'It is elsewhere. Elsewhere must be lovely.'],
    [23, 'dark', (s) => away(s) > 6 && s.light.intensity < 0.2 && s.buildings.some((b) => b.kind === 'house' && b.foldTick < 0) && 'Night came. We left the door open.'],
    [24, 'fast', () => since(panic.at, 8) && 'It ran. We ran. Nobody knows from what.'],
    [25, 'fast', () => since(panic.at, 8) && panic.speed > 60 && 'Three days passed in one second. Bread is confused.'],
    [26, 'fast', () => since(panic.at, 8) && 'Hats were lost.'],
    [27, 'fast', () => since(panic.at, 8) && 'We have invented the word \u201cwhoosh\u201d. And hiding.'],
    [28, 'fast', (s) => since(calmAt, 10) && s.light.speed < 15 && s.light.intensity > 0.3 && 'It slowed down. We forgave it immediately.'],
    [29, 'circle', () => spinning() && 'It went round. We went round. This is religion now.'],
    [30, 'circle', () => spinning() && circle.turns >= 2 && `${count(circle.turns)} circles. The elders are dizzy and happy.`],
    [31, 'circle', () => spinning() && circle.flipped && 'It turned the other way. So did the dance.'],
    [32, 'circle', (s) => spinning() && s.mood.dance > 0.5 && 'Nobody taught us this. You were there.'],
    [33, 'circle', () => since(danceEnd, 10) && 'The dance ended. Someone is still spinning.'],
    [34, 'still', (s) => still(s, 4) && 'It has stopped. We are being very normal.'],
    [35, 'still', (s) => still(s, 6) && 'The sun is thinking. We lowered our voices.'],
    [36, 'still', (s) => still(s, 12) && 'Still there. Still warm. Still ours.'],
    [38, 'idle', (s) => s.phase === 'dawn' && idle > 20 && 'The horizon is empty. We dusted it.'],
    [39, 'lanterns', (s) => s.phase === 'preparing' && 'It grows late. Bring the lanterns to the roads.'],
    [40, 'lanterns', (s) => s.phase === 'preparing' && used.has(39) && s.emblem?.kind === 'drawn' && 'Start where it started.'],
    [41, 'return', (s) => back(s) && s.years >= 2 && `You were gone ${count(s.years)} of our years. We kept your place.`],
    [42, 'return', (s) => back(s) && s.oldRoads.length > 0 && s.buildings.some((b) => b.ruin > 0.3) && 'The old houses fell down. The road did not.'],
    [43, 'return', (s) => back(s) && s.years >= 24 && 'Some said you were a story. They owe us bread.'],
    [44, 'return', (s) => back(s) && s.monument?.kind === 'drawn' && 'We carved your path. The corners were difficult.'],
    [45, 'return', (s) => back(s) && 'It is back. Look casual.'],
  ];

  return {
    event(e, s) {
      const now = e.tick / TICK_HZ;
      if (e.type === 'firstLight') firstAt = now;
      else if (e.type === 'linger') linger = { at: now, seconds: e.seconds, place: placeAt(s.light, seed) };
      else if (e.type === 'panic') panic = { at: now, speed: e.speed };
      else if (e.type === 'circle') circle = { at: now, turns: e.turns, dir: e.dir, flipped: circle.dir !== 0 && circle.dir !== e.dir && now - circle.at < 20 };
      else if (e.type === 'building') {
        const b = s.buildings[e.id];
        if (b?.kind !== 'house') return;
        const place = placeAt(b, seed), houses = s.buildings.filter((o) => o.kind === 'house' && o.id <= b.id);
        const here = place && houses.filter((o) => o.foldTick < 0 && placeAt(o, seed) === place).length;
        house = { at: now, n: houses.length, second: here === 2 ? place : null };
      }
    },
    observe(s, waited) {
      idle = waited;
      if (s.tick === lastTick) return;
      const dt = lastTick < 0 ? 0 : Math.min(1, (s.tick - lastTick) / TICK_HZ), up = s.light.intensity > 0.5;
      lastTick = s.tick; t = s.tick / TICK_HZ;
      stillFor = up && s.light.speed < 0.6 ? stillFor + dt : 0;
      if (s.mood.panic > 0.5) panicking = true;
      else if (panicking && s.mood.panic < 0.1) { panicking = false; calmAt = t; }
      if (s.mood.dance > 0.6) dancing = true;
      else if (dancing && s.mood.dance < 0.1) { dancing = false; danceEnd = t; }
      const place = up && s.light.speed < 12 ? placeAt(s.light, seed) : null;
      dwell = place ? dwell + dt : 0;
      if (place && dwell > 2.5) { home = { x: s.light.x, z: s.light.z, place }; leftAt = -1; }
      else if (home && leftAt < 0 && (s.light.intensity < 0.2 || !near(home, s.light, 20))) leftAt = t;
      else if (home && leftAt >= 0 && up && near(home, s.light, 14)) leftAt = -1;
    },
    next(s) {
      if (s.phase === 'lanterns' || s.phase === 'rise' || s.phase === 'drawing' || s.phase === 'hold') return null;
      let best: { line: Line; text: string; score: number } | null = null;
      for (const line of lines) {
        const [id, topic, when] = line;
        if (used.has(id) || (s.phase === 'preparing' && topic !== 'lanterns')) continue;
        const text = when(s);
        if (!text) continue;
        const score = PRIORITY[topic] + rnd() * 1.5 - (topic === last && topic !== 'lanterns' ? 4 : 0);
        if (!best || score > best.score) best = { line, text, score };
      }
      if (!best) return null;
      used.add(best.line[0]); last = best.line[1];
      if (last === 'first') firsts++;
      return best.text;
    },
  };
}
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const between = (v: number, lo: number, hi: number) => v > lo && v < hi;
