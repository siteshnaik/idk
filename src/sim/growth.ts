import type { Fields, Light } from '../shared/contracts';
import { FIELD_EVERY, GRID, HALF, LIGHT_FALLOFF, TICK_DT } from '../shared/constants';
import { hash2 } from '../shared/rng';
import { isLand } from '../shared/terrain';

export const FAR = 99;
export const cellOf = (x: number, z: number): number => {
  const ix = Math.max(0, Math.min(GRID - 1, Math.floor(x + HALF)));
  const iz = Math.max(0, Math.min(GRID - 1, Math.floor(z + HALF)));
  return iz * GRID + ix;
};
export const lightAt = (l: Light, x: number, z: number): number =>
  l.intensity * Math.exp(-((x - l.x) ** 2 + (z - l.z) ** 2) / LIGHT_FALLOFF);

const smooth = (t: number): number => t * t * (3 - 2 * t);
/** 0..1 value noise with 7-unit features: where a farmer would bother to plough. */
function patch(x: number, z: number, seed: number): number {
  const u = x / 7 + 40, v = z / 7 + 40, i = Math.floor(u), j = Math.floor(v);
  const a = smooth(u - i), b = smooth(v - j);
  const top = hash2(i, j, seed) * (1 - a) + hash2(i + 1, j, seed) * a;
  return top * (1 - b) + (hash2(i, j + 1, seed) * (1 - a) + hash2(i + 1, j + 1, seed) * a) * b;
}

export class Growth {
  readonly fields: Fields;
  private readonly land: Int32Array;
  private readonly fertile: Uint8Array;
  private readonly built = new Uint8Array(GRID * GRID);
  private roads = false;
  private readonly ex = new Float32Array(GRID);
  private readonly ez = new Float32Array(GRID);

  constructor(seed: number) {
    const mk = (): Float32Array => new Float32Array(GRID * GRID);
    this.fields = { exposure: mk(), growth: mk(), crop: mk(), avenueDist: mk().fill(FAR), version: 0 };
    this.fertile = new Uint8Array(GRID * GRID);
    const land: number[] = [];
    for (let i = 0; i < GRID * GRID; i++) {
      const x = (i % GRID) - HALF + 0.5, z = Math.floor(i / GRID) - HALF + 0.5;
      if (!isLand(x, z, seed)) continue;
      land.push(i);
      if (Math.hypot(x, z) < 42 && patch(x, z, seed + 31) > 0.46) this.fertile[i] = 1;
    }
    this.land = Int32Array.from(land);
  }

  step(l: Light): void {
    const dt = TICK_DT * FIELD_EVERY, { exposure: E, growth: G, crop: C, avenueDist: D } = this.fields;
    for (let i = 0; i < GRID; i++) {
      const p = i - HALF + 0.5;
      this.ex[i] = l.intensity * Math.exp(-((p - l.x) ** 2) / LIGHT_FALLOFF);
      this.ez[i] = Math.exp(-((p - l.z) ** 2) / LIGHT_FALLOFF);
    }
    for (let k = 0; k < this.land.length; k++) {
      const i = this.land[k], L = this.ex[i & (GRID - 1)] * this.ez[i >> 7];
      let e = E[i], g = G[i];
      e += dt * (0.5 * L * (1 - e) - 0.012 * e);
      g += dt * (0.4 * Math.max(0, e - 0.12) * (1 - g) - 0.002 * (1 - L) * g);
      E[i] = e; G[i] = g;
      const want = this.fertile[i] && !this.built[i] && e > 0.4 && g > 0.3 && D[i] > 2.6 && (D[i] < 10 || !this.roads) ? g : 0;
      const c = C[i];
      // Crops come up slowly, and stand for a while after the sun moves on.
      if (want > c) C[i] = c + dt * 0.3 * (want - c);
      else if (c > 0) C[i] = this.built[i] || D[i] <= 2.6 ? c * 0.6 : Math.max(0, c - dt * 0.006);
    }
    this.fields.version++;
  }

  /** An avenue point was laid here. */
  stamp(x: number, z: number): void {
    this.roads = true;
    const D = this.fields.avenueDist, r = 14;
    const x0 = Math.max(0, Math.floor(x + HALF - r)), x1 = Math.min(GRID - 1, Math.floor(x + HALF + r));
    const z0 = Math.max(0, Math.floor(z + HALF - r)), z1 = Math.min(GRID - 1, Math.floor(z + HALF + r));
    for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) {
      const d = Math.hypot(ix - HALF + 0.5 - x, iz - HALF + 0.5 - z), i = iz * GRID + ix;
      if (d < r && d < D[i]) D[i] = d;
    }
  }

  /** Forget the roads, so a returning visitor starts a new drawing. */
  clearRoads(): void { this.roads = false; this.fields.avenueDist.fill(FAR); }

  occupy(x: number, z: number): void {
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) this.built[cellOf(x + dx, z + dz)] = 1;
  }
}
