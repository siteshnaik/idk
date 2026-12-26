import { expect, test } from 'vitest';
import { mockWorld } from '../src/shared/fixtures';
import { heightAt, softClamp } from '../src/shared/terrain';
test('fixtures are finite and on land', () => {
  for (const t of [-1, 5, 60, 130, 165]) for (const k of ['spiral', 'still', 'scribble'] as const) {
    const w = mockWorld(t, k, t > 100 ? 30 : 0);
    expect(w.fields.growth.every(Number.isFinite)).toBe(true);
    for (const b of w.buildings) expect(heightAt(b.x, b.z, w.seed)).toBeGreaterThan(0);
  }
  expect(Math.hypot(softClamp(500, 0).x)).toBeLessThanOrEqual(42);
});
