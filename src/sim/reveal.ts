import type { LightInput, Phase, V2, WorldState } from '../shared/contracts';
import { PHASE_AT, TICK_HZ } from '../shared/constants';
import { isReal } from './light';

const P = PHASE_AT;
const NEXT: Partial<Record<Phase, [Phase, number]>> = {
  living: ['preparing', P.preparing - P.living], preparing: ['lanterns', P.lanterns - P.preparing],
  lanterns: ['rise', P.rise - P.lanterns], rise: ['drawing', P.drawing - P.rise], drawing: ['hold', P.hold - P.drawing],
};
export const isLocked = (p: Phase): boolean => p === 'lanterns' || p === 'rise' || p === 'drawing' || p === 'hold';

/** Moves the story along. Phases last a fixed time; `hold` ends when the visitor shines again. */
export class Story {
  private rest: V2 | null = null;
  private released = false;
  /** Returns true when the phase changed. */
  step(s: WorldState, input: LightInput): boolean {
    const age = s.tick - s.phaseTick;
    if (s.phase === 'hold') {
      if (age < 2 * TICK_HZ) { this.rest = null; this.released = false; return false; }
      const real = isReal(input);
      if (!real) { this.released = true; return false; }
      if (!this.rest) this.rest = { x: input.x, z: input.z };
      if (this.released || Math.hypot(input.x - this.rest.x, input.z - this.rest.z) > 1.5) return this.go(s, 'after');
      return false;
    }
    const next = NEXT[s.phase];
    return next !== undefined && age >= next[1] * TICK_HZ ? this.go(s, next[0]) : false;
  }
  go(s: WorldState, phase: Phase): boolean { s.phase = phase; s.phaseTick = s.tick; return true; }
}

const ramp = (a: number, b: number, t: number): number => { const u = Math.max(0, Math.min(1, (t - a) / (b - a))); return u * u * (3 - 2 * u); };
/** How dark the whole island should be. */
export function duskGoal(s: WorldState): number {
  if (s.phase === 'dawn') return 0.9;
  if (s.phase === 'after') return 0.45;
  return isLocked(s.phase) ? 1 : ramp(105, 143, s.tick / TICK_HZ);
}
/** The brightest the visitor's light may be. */
export const lightCap = (s: WorldState): number =>
  isLocked(s.phase) ? 0 : s.phase === 'after' ? 0.9 : 1 - 0.6 * ramp(105, 143, s.tick / TICK_HZ);
