import { describe, expect, test } from 'vitest';
import { mockWorld } from '../../src/shared/fixtures';
import { createChronicle, placeAt } from '../../src/ui/chronicle';
import type { SimEvent, WorldState } from '../../src/shared/contracts';

/** A world at t seconds that did nothing remarkable. */
function calm(t: number, over: Partial<WorldState> = {}): WorldState {
  const w = mockWorld(t, 'spiral');
  w.path.strokes = []; w.stats.travelled = 0;
  return { ...w, ...over };
}
function drain(events: SimEvent[], s: WorldState, idle = 0): string[] {
  const c = createChronicle(s.seed), out: string[] = [];
  c.observe(s, idle);
  for (const e of events) c.event(e, s);
  for (let line = c.next(s); line; line = c.next(s)) out.push(line);
  return out;
}
const at = (s: WorldState, e: object) => ({ tick: s.tick, ...e }) as SimEvent;

describe('says nothing it did not see', () => {
  test('a quiet world has no lines', () => expect(drain([], calm(60))).toEqual([]));
  test('no input: one line, only after 20s', () => {
    expect(drain([], calm(-1), 19)).toEqual([]);
    expect(drain([], calm(-1), 21)).toEqual(['The horizon is empty. We dusted it.']);
  });
  test('panic lines need panic, and the hyperbole needs real speed', () => {
    const s = calm(50), slow = drain([at(s, { type: 'panic', speed: 46 })], s);
    expect(slow).toHaveLength(3);
    expect(slow.join()).not.toMatch(/Three days/);
    expect(drain([at(s, { type: 'panic', speed: 80 })], s).join()).toMatch(/Three days/);
  });
  test('old news is dropped', () => {
    const s = calm(50);
    expect(drain([{ tick: s.tick - 400, type: 'panic', speed: 90 }], s)).toEqual([]);
  });
  test('circles count real turns; a reversal needs both directions', () => {
    const s = calm(50), one = drain([at(s, { type: 'circle', turns: 3.7, dir: 1 })], s);
    expect(one).toContain('3 circles. The elders are dizzy and happy.');
    expect(one.join()).not.toMatch(/other way/);
    expect(drain([at(s, { type: 'circle', turns: 2, dir: 1 }), at(s, { type: 'circle', turns: 2, dir: -1 })], s).join()).toMatch(/other way/);
  });
  test('lingering names only a named place and the measured seconds', () => {
    const s = calm(50);
    s.light = { x: 0, z: 0, intensity: 1, speed: 0 };
    expect(drain([at(s, { type: 'linger', seconds: 9.8 })], s)).toContain('It stayed at the middle for 9 seconds. We built a calendar.');
    let p = { x: 0, z: 0 };
    for (let a = 0; a < 6.3; a += 0.1) { p = { x: Math.cos(a) * 18, z: Math.sin(a) * 18 }; if (!placeAt(p, s.seed)) break; }
    expect(placeAt(p, s.seed)).toBeNull();
    s.light = { ...p, intensity: 1, speed: 0 };
    expect(drain([at(s, { type: 'linger', seconds: 9.8 })], s).join()).not.toMatch(/stayed at|Warmth at|likes/);
  });
  test('a road made by the villagers is never called the visitor\u2019s', () => {
    const s = calm(60); s.path.strokes = mockWorld(60).path.strokes;
    expect(drain([], s)).toHaveLength(2);
    s.path.strokes = s.path.strokes.map((k) => ({ ...k, ceremonial: true }));
    expect(drain([], s)).toEqual([]);
  });
  test('return lines follow real absence, ruins and drawing', () => {
    const line = (years: number, over: Partial<WorldState>) => drain([], calm(5, { visit: 2, years, ...over })).join('|');
    expect(line(0, {})).toBe('It is back. Look casual.');
    expect(line(9000, {})).toMatch(/gone 9,000 of our years/);
    expect(line(9000, {})).not.toMatch(/fell down|carved/);
    const full = mockWorld(5, 'spiral', 30); full.path.strokes = []; full.stats.travelled = 0;
    expect(drain([], full)).toHaveLength(5);
    expect(line(3, { monument: { kind: 'still', strokes: [], length: 0 } })).not.toMatch(/carved|story/);
  });
  test('silent during the reveal; only lantern lines before it', () => {
    for (const t of [146, 155, 165, 176]) { const s = mockWorld(t); expect(drain([at(s, { type: 'panic', speed: 90 })], s)).toEqual([]); }
    expect(drain([], mockWorld(130))).toEqual(['It grows late. Bring the lanterns to the roads.', 'Start where it started.']);
    expect(drain([], mockWorld(130, 'still'))).toHaveLength(1);
  });
});

test('the light leaving a home place is what starts the dark lines', () => {
  const s = calm(40), c = createChronicle(s.seed);
  s.buildings = [{ ...s.buildings[0], x: 3, z: 1, foldTick: -1, ruin: 0 }];
  const go = (sec: number, light: WorldState['light']) => { for (let i = 0; i < sec * 20; i++) { s.tick++; s.light = light; c.observe(s, 0); } };
  go(4, { x: 0, z: 0, intensity: 1, speed: 0 });
  expect(c.next(s)).toBeNull();
  s.fields.exposure.fill(0);
  go(5, { x: 30, z: 0, intensity: 1, speed: 13 });
  expect(c.next(s)).toBe('It left the middle. We lit a window, just in case.');
  go(12, { x: 30, z: 0, intensity: 1, speed: 13 });
  const rest = [c.next(s), c.next(s), c.next(s), c.next(s)];
  expect(rest).toContain('The middle has waited 16 seconds. Nobody is counting.');
  expect(rest.join()).not.toMatch(/Night came/);
});

test('never repeats in a long, busy visit', () => {
  const c = createChronicle(7), s = mockWorld(100), seen: string[] = [];
  for (let i = 0; i < 4000; i++) {
    s.tick += 10; s.light.speed = i % 3 ? 0 : 50; s.mood.panic = s.mood.dance = i % 5 ? 0 : 1;
    c.observe(s, 0);
    c.event(at(s, { type: 'panic', speed: 70 }), s); c.event(at(s, { type: 'linger', seconds: 20 }), s);
    c.event(at(s, { type: 'circle', turns: 4, dir: i % 2 ? 1 : -1 }), s); c.event(at(s, { type: 'building', id: 12 }), s);
    const line = c.next(s); if (line) seen.push(line);
  }
  expect(seen.length).toBeGreaterThan(15);
  expect(new Set(seen).size).toBe(seen.length);
});
