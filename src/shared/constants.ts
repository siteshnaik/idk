export const TICK_HZ = 20;
export const TICK_DT = 1 / TICK_HZ;
export const FIELD_EVERY = 4;
export const GRID = 128;
export const HALF = GRID / 2;
export const ISLAND_R = 48;
export const BUILD_R = 42;
export const MAX_BUILDINGS = 220;
export const CITIZENS_PER_BUILDING = 6;
export const VILLAGER_H = 1.05;
export const LIGHT_FALLOFF = 98;
export const PANIC_SPEED = 45;
/** Seconds since first light at which each phase starts. */
export const PHASE_AT = { living: 0, preparing: 120, lanterns: 145, rise: 153, drawing: 163, hold: 175 } as const;
/** Clay and paper accents; full palette in docs/DIRECTION.md. */
export const COLORS = {
  clay: 0xc9704a, cream: 0xf3e6cf, roof: 0xb5483a, straw: 0xe2b65a, leaf: 0x5e8552,
  window: 0xffb347, lantern: 0xfff0c2, sun: 0xffe2a6,
  day: { sky: 0x8fc7c9, horizon: 0xf7e3bf, sea: 0x4e9a9b, ground: 0xa9b665, shadow: 0x6c6a8e, light: 0xffe2a6 },
  dusk: { sky: 0x5b4b7a, horizon: 0xf0916a, sea: 0x3d5a78, ground: 0x8c7f5e, shadow: 0x43375f, light: 0xff9e5e },
  night: { sky: 0x101a33, horizon: 0x27375c, sea: 0x12243d, ground: 0x36465a, shadow: 0x0c1226, light: 0x7f9bd1 },
  reveal: { sky: 0x070b1a, horizon: 0x16203d, sea: 0x081226, ground: 0x1c2438, shadow: 0x050816, light: 0xffc466 },
} as const;
