import type { Light, LightInput } from '../shared/contracts';
import { TICK_DT } from '../shared/constants';
import { softClamp } from '../shared/terrain';

const kPos = 1 - Math.exp(-TICK_DT / 0.12);
const kUp = 1 - Math.exp(-TICK_DT / 0.4);
const kDown = 1 - Math.exp(-TICK_DT / 0.9);
const kSpeed = 1 - Math.exp(-TICK_DT / 0.4);
/** Reappearing further away than this lifts the sun instead of sweeping it across the island. */
const LIFT = 6;

export const isReal = (i: LightInput): boolean =>
  i.on && i.source !== 'none' && Number.isFinite(i.x) && Number.isFinite(i.z);

export class Sun {
  private wasOn = false;
  /** Eases the light towards the input. Returns true if the light was lifted and set down elsewhere. */
  step(l: Light, input: LightInput, locked: boolean, cap: number): boolean {
    const on = !locked && isReal(input);
    let lifted = false, moved = 0;
    if (on) {
      const p = softClamp(input.x, input.z);
      if (!this.wasOn && Math.hypot(p.x - l.x, p.z - l.z) > LIFT) {
        l.x = p.x; l.z = p.z; l.intensity *= 0.2; l.speed = 0; lifted = true;
      } else {
        const dx = (p.x - l.x) * kPos, dz = (p.z - l.z) * kPos;
        l.x += dx; l.z += dz; moved = Math.hypot(dx, dz);
      }
    }
    const goal = on ? cap : 0;
    l.intensity += (goal - l.intensity) * (goal > l.intensity ? kUp : kDown);
    if (l.intensity < 1e-4) l.intensity = 0;
    l.speed += (moved / TICK_DT - l.speed) * kSpeed;
    if (l.speed < 1e-4) l.speed = 0;
    this.wasOn = on;
    return lifted;
  }
  get on(): boolean { return this.wasOn; }
}
