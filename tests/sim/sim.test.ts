import { describe, expect, test } from 'vitest';
import { createSim } from '../../src/sim';
import type { Phase, SaveV1, Sim, WorldState } from '../../src/shared/contracts';
import { ISLAND_R, MAX_BUILDINGS } from '../../src/shared/constants';
import { isLand } from '../../src/shared/terrain';
import { inputAt, PATHS, play } from './paths';

const NAMES = Object.keys(PATHS), HOUR = 3600000, NOW = 1.7e12;
const fresh = (seed = 7): Sim => createSim({ seed, save: null, absenceMs: 0 });
const back = (save: unknown, absenceMs: number): Sim => createSim({ seed: 7, save: save as SaveV1, absenceMs });
const visit = (name: string, sec = 177): Sim => { const s = fresh(); play(s, name, sec); return s; };
const OFF = { x: 0, z: 0, on: false, source: 'none' } as const;

function finite(s: WorldState): boolean {
  const ok = (a: ArrayLike<number>, n = a.length): boolean => { for (let i = 0; i < n; i++) if (!Number.isFinite(a[i])) return false; return true; };
  const f = s.fields;
  return [f.exposure, f.growth, f.crop, f.avenueDist].every((a) => ok(a)) && ok(Object.values(s.mood)) && ok(Object.values(s.stats))
    && ok([s.light.x, s.light.z, s.light.intensity, s.light.speed, s.path.length, s.path.pen.x, s.path.pen.z, s.population, s.years])
    && s.path.strokes.every((p) => ok(p.pts, p.n * 2)) && ok(s.path.trace, s.path.traceN * 2)
    && [s.emblem, s.monument].every((e) => !e || e.strokes.every((p) => ok(p)))
    && s.buildings.every((b) => ok([b.x, b.z, b.rot, b.size, b.floors, b.ruin, b.seed]));
}
function roadGap(s: WorldState): number {
  let least = Infinity;
  for (const b of s.buildings) if (b.foldTick < 0) for (const p of s.path.strokes)
    for (let i = 0; i < p.n; i++) least = Math.min(least, Math.hypot(p.pts[i * 2] - b.x, p.pts[i * 2 + 1] - b.z));
  return least;
}

describe.each(NAMES)('path %s', (name) => {
  test('runs past the reveal soundly and repeatably', () => {
    const sim = fresh(), twin = fresh(), s = sim.state, seen: Phase[] = [];
    let laid: { n: number; pts: Float32Array }[] = [], strokesOk = true, last = performance.now(), spent = 0;
    for (let sec = 0; sec < 200; sec += 5) {
      last = performance.now();
      for (const e of play(sim, name, 5, sec)) if (e.type === 'phase') seen.push(e.phase);
      spent += performance.now() - last;
      play(twin, name, 5, sec);
      strokesOk &&= laid.every((o, i) => s.path.strokes[i].n >= o.n && o.pts.every((v, k) => s.path.strokes[i].pts[k] === v));
      laid = s.path.strokes.map((p) => ({ n: p.n, pts: p.pts.slice(0, p.n * 2) }));
      if (!finite(s)) throw new Error(`not finite at ${sec + 5}s`);
      expect(roadGap(s)).toBeGreaterThan(1.5);
    }
    expect(strokesOk).toBe(true);
    expect(sim.hash()).toBe(twin.hash());
    expect(s.tick).toBe(4000);
    expect(seen.slice(0, 6)).toEqual(['living', 'preparing', 'lanterns', 'rise', 'drawing', 'hold']);
    expect(s.phase).toBe(['still', 'heart', 'star'].includes(name) ? 'hold' : 'after');
    expect(s.buildings.length).toBeLessThanOrEqual(MAX_BUILDINGS);
    expect(s.buildings.every((b, i) => b.id === i && isLand(b.x, b.z, s.seed))).toBe(true);
    for (const p of s.path.strokes) for (let i = 1; i < p.n; i++) expect(p.ticks[i]).toBeGreaterThanOrEqual(p.ticks[i - 1]);
    const e = s.emblem!;
    expect(e.length).toBeGreaterThan(60);
    for (const p of e.strokes) for (let i = 0; i < p.length; i += 2) expect(Math.hypot(p[i], p[i + 1])).toBeLessThan(ISLAND_R - 5);
    expect(spent / 4000).toBeLessThan(1);
  }, 30000);

  test('the drawing lies on the visitor\'s own trail', () => {
    const s = visit(name, 150).state, e = s.emblem!;
    const own = e.kind === 'drawn' ? e.strokes : e.strokes.slice(0, e.kind === 'still' ? 0 : 1);
    let sum = 0, n = 0;
    for (const p of own) for (let i = 0; i < p.length; i += 2) {
      let d = Infinity;
      for (let k = 1; k < s.path.traceN; k++) { // distance to the traced polyline
        const ax = s.path.trace[k * 2 - 2], az = s.path.trace[k * 2 - 1], dx = s.path.trace[k * 2] - ax, dz = s.path.trace[k * 2 + 1] - az;
        const u = Math.max(0, Math.min(1, ((p[i] - ax) * dx + (p[i + 1] - az) * dz) / (dx * dx + dz * dz || 1)));
        d = Math.min(d, Math.hypot(ax + dx * u - p[i], az + dz * u - p[i + 1]));
      }
      sum += d; n++;
    }
    if (n) expect(sum / n).toBeLessThan(1.6);
  });
});

describe('story', () => {
  test('dawn waits for real light, then the clock starts', () => {
    const sim = fresh(), h = sim.hash();
    for (let i = 0; i < 200; i++) expect(sim.step(OFF)).toHaveLength(0);
    sim.step({ x: NaN, z: 0, on: true, source: 'mouse' });
    expect(sim.state.phase).toBe('dawn'); expect(sim.hash()).toBe(h);
    const ev = sim.step({ x: 5, z: 5, on: true, source: 'mouse' }).map((e) => e.type);
    expect(ev).toContain('firstLight'); expect(sim.state.phase).toBe('living'); expect(sim.state.tick).toBe(1);
  });
  test('growth and building show within seconds', () => {
    const sim = visit('still', 2);
    expect(sim.state.fields.growth.filter((g) => g > 0.05).length).toBeGreaterThan(100);
    play(sim, 'still', 3, 2);
    expect(sim.state.buildings.length).toBeGreaterThan(8);
  });
  test('input is locked from lanterns through hold', () => {
    const sim = visit('spiral', 146), { x, z } = sim.state.light;
    play(sim, 'quickHand', 29, 146);
    expect([sim.state.light.x, sim.state.light.z]).toEqual([x, z]);
    expect(sim.state.phase).toBe('hold'); expect(sim.state.light.intensity).toBeLessThan(0.01);
    play(sim, 'quickHand', 5, 175);
    expect(sim.state.phase).toBe('after'); expect(sim.state.light.intensity).toBeGreaterThan(0.5);
  });
  test('skip goes to the drawing, then back to play', () => {
    const sim = visit('spiral', 20); sim.skipReveal(); expect(sim.state.phase).toBe('living');
    play(sim, 'spiral', 128, 20); sim.skipReveal(); expect(sim.state.phase).toBe('hold');
    expect(sim.step(OFF).some((e) => e.type === 'phase')).toBe(true);
    sim.skipReveal(); expect(sim.state.phase).toBe('after');
  });
  test('circling makes a dance, haste makes panic', () => {
    const c = visit('circle', 6).state; expect(c.mood.dance).toBeGreaterThan(0.8); expect(c.mood.panic).toBe(0); expect(c.stats.circles).toBeGreaterThan(2);
    expect(visit('frantic', 20).state.stats.panics).toBeGreaterThan(0);
    expect(visit('spiral', 60).state.stats.panics).toBe(0);
  });
  test('lifting a finger lifts the pen', () => {
    const sim = fresh(), put = (x: number, z: number, on: boolean, n: number, dx = 0): void => { for (let i = 0; i < n; i++) sim.step({ x: x + dx * i, z, on, source: 'touch' }); };
    put(-25, -10, true, 100, 0.3); put(0, 0, false, 40); put(-10, 20, true, 100, 0.3); put(0, 0, false, 40);
    const p = sim.state.path.strokes; expect(p.length).toBe(2);
    for (const s of p) for (let i = 1; i < s.n; i++) expect(Math.hypot(s.pts[i * 2] - s.pts[i * 2 - 2], s.pts[i * 2 + 1] - s.pts[i * 2 - 1])).toBeLessThan(1.6);
  });
  test('barely any light still gives an emblem', () => {
    const sim = fresh(); sim.step({ x: 40, z: 0, on: true, source: 'touch' });
    for (let i = 0; i < 3600; i++) sim.step(OFF);
    expect(sim.state.emblem!.kind).toBe('still'); expect(finite(sim.state)).toBe(true);
  });
});

describe('absence', () => {
  const first = visit('spiral'), save = first.toSave(NOW), standing = first.state.buildings.filter((b) => b.foldTick < 0);
  const ruins = (s: WorldState): number => s.buildings.filter((b) => b.ruin > 0).length;
  test('save round trip', () => {
    const json = JSON.stringify(save); expect(json.length).toBeLessThan(60000);
    const s = back(JSON.parse(json), 0).state;
    expect(s.visit).toBe(2); expect(s.years).toBe(0); expect(s.phase).toBe('dawn'); expect(ruins(s)).toBe(0);
    expect(s.monument!.kind).toBe(first.state.emblem!.kind); expect(s.monument!.length).toBeCloseTo(first.state.emblem!.length, -1);
    // The square around the monument and the view to it are cleared, so a few houses go.
    expect(s.buildings.length).toBeGreaterThan(standing.length * 0.85);
    for (const b of s.buildings) expect(standing.some((o) => o.kind === b.kind && Math.hypot(o.x - b.x, o.z - b.z) < 0.1)).toBe(true);
    const G = first.state.fields.growth;
    let sum = 0; for (let i = 0; i < G.length; i++) sum += Math.abs(G[i] - s.fields.growth[i]); 
    expect(sum / G.length).toBeLessThan(0.05);
  });
  test('0h, 1h, 24h, 1 year', () => {
    const at = [0, HOUR, 24 * HOUR, 8766 * HOUR].map((ms) => back(save, ms)), s = at.map((a) => a.state);
    expect(s.map((w) => w.years)).toEqual([0, 1, 24, 8766]);
    expect(ruins(s[1])).toBeLessThan(ruins(s[2])); expect(ruins(s[2])).toBeGreaterThan(10); expect(ruins(s[3])).toBeGreaterThan(20);
    expect(s[2].buildings.filter((b) => b.kind === 'tower').length).toBeGreaterThan(s[0].buildings.filter((b) => b.kind === 'tower').length);
    expect(s[1].buildings.length).toBeGreaterThan(s[0].buildings.length);
    at.forEach((sim, i) => {
      const ev = sim.step(OFF); expect(ev.some((e) => e.type === 'return')).toBe(i > 0);
      const events = play(sim, 'scribble', 177);
      expect(finite(sim.state)).toBe(true); expect(events.some((e) => e.type === 'building')).toBe(true);
      expect(sim.state.buildings.length).toBeLessThanOrEqual(MAX_BUILDINGS); expect(sim.state.emblem!.kind).toBe('drawn');
      expect(roadGap(sim.state)).toBeGreaterThan(1.5);
    });
    expect(back(save, 24 * HOUR).hash()).toBe(back(save, 24 * HOUR).hash());
  });
  test('odd absences mean none', () => { for (const ms of [-1e9, NaN, Infinity, 299000]) expect(back(save, ms).state.years).toBe(0); });
  test('leaving early still leaves a drawing; a brief return keeps the old one', () => {
    expect(visit('spiral', 40).toSave(NOW).emblem).not.toBeNull();
    expect(fresh().toSave(NOW).emblem).toBeNull();
    const sim = back(save, HOUR); play(sim, 'small', 10);
    expect(sim.toSave(NOW).emblem).toEqual(save.emblem);
  });
  test('corrupt saves never throw', () => {
    const j = JSON.parse(JSON.stringify(save)) as Record<string, unknown>;
    const bad: unknown[] = [undefined, null, 0, 'x', [], {}, { v: 2 }, { v: 1 }, { ...j, seed: 'a' }, { ...j, buildings: 'no' },
      { ...j, buildings: [null, 1, [], [9, 9], [1, NaN, 2, 3, 4, 5, 6], [1.5, 1e99, -1e99, 1e99, 1e9, 1e9, -4]] },
      { ...j, buildings: Array(5000).fill([1, 10, 10, 0, 100, 1, 0]) }, { ...j, growth: '!!!' }, { ...j, growth: 7 }, { ...j, growth: String(j.growth).slice(9) },
      { ...j, emblem: 5 }, { ...j, emblem: { kind: 'x', strokes: [] } }, { ...j, emblem: { kind: 'drawn', strokes: [[1], null, ['a', 'b', 'c', 'd'], [1, 2, null, 4]] } },
      { ...j, visit: 'q' }];
    for (const b of bad) {
      const sim = back(b, 5 * HOUR); for (let i = 0; i < 100; i++) sim.step(inputAt(PATHS.spiral, i));
      expect(finite(sim.state)).toBe(true); expect(sim.state.buildings.length).toBeGreaterThan(3); sim.toSave(NOW);
    }
  });
});
