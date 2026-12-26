import { expect, test, vi } from 'vitest';
import { createScript } from '../../src/io/script';
import { PANIC_SPEED } from '../../src/shared/constants';

test('named paths depend only on the tick and stay on the island', () => {
  for (const name of ['spiral', 'scribble', 'circle', 'still']) {
    const a = createScript(name), b = createScript(name);
    const forward = Array.from({ length: 3600 }, (_, t) => a.sample(t));
    for (let t = 3599; t >= 0; t -= 13) expect(b.sample(t)).toEqual(forward[t]);
    for (const p of forward) { expect(p.on).toBe(true); expect(Math.hypot(p.x, p.z)).toBeLessThan(46); }
  }
});
test('circle dances without panicking', () => {
  const c = createScript('circle'), a = c.sample(0), b = c.sample(1);
  const speed = Math.hypot(b.x - a.x, b.z - a.z) * 20;
  expect(speed).toBeLessThan(PANIC_SPEED);
  expect((speed / (Math.PI * 2 * 8)) * 2.5).toBeGreaterThan(1.5);
});
test('custom points interpolate, wait at the ends and may be unsorted', () => {
  const s = createScript('10,20,5;0,0,1;-4,-8,7;');
  const at = (t: number) => { const p = s.sample(t * 20); return [p.x, p.z]; };
  expect([at(0), at(1), at(3), at(5), at(6), at(99)]).toEqual([[0, 0], [0, 0], [5, 10], [10, 20], [3, 6], [-4, -8]]);
});
test('nonsense warns and stands still', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (const spec of ['', 'zigzag', '1,2', '1,2,x', '1,,3', 'toString']) expect(createScript(spec).sample(40)).toEqual(createScript('still').sample(40));
  expect(warn).toHaveBeenCalledTimes(6);
  warn.mockRestore();
});
