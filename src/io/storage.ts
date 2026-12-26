import type { Emblem, SaveStore, SaveV1 } from '../shared/contracts';
import { MAX_BUILDINGS } from '../shared/constants';

export const SAVE_KEY = 'sun.island';
export const SOUND_KEY = 'sun.sound';
const GROWTH_BYTES = 32 * 32;
const MAX_EMBLEM_NUMBERS = 40_000;

// Even reading `localStorage` throws when a browser blocks site data.
function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string): boolean {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}
const parse = (raw: string | null): unknown => {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
};

export function createStore(): SaveStore {
  return {
    load: () => parseSave(parse(read(SAVE_KEY))),
    save(s) {
      // A tab running an older build must not flatten an island saved by a newer one.
      const old = parse(read(SAVE_KEY)) as { v?: unknown } | null;
      if (typeof old?.v === 'number' && old.v > 1) return false;
      return write(SAVE_KEY, JSON.stringify(s));
    },
    clear() { try { localStorage.removeItem(SAVE_KEY); } catch { /* nothing was kept */ } },
  };
}

/** The visitor's last sound choice. It never starts sound by itself: that needs a new tap. */
export const loadSoundOn = (): boolean => read(SOUND_KEY) === 'on';
export const saveSoundOn = (on: boolean): boolean => write(SOUND_KEY, on ? 'on' : 'off');

const num = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && v >= lo && v <= hi;

/** Returns a save that is safe to use, or null. Damaged buildings, growth or drawing are dropped; the rest of the island is kept. */
export function parseSave(raw: unknown): SaveV1 | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const s = raw as Record<string, unknown>;
  if (s.v !== 1 || !num(s.seed, -(2 ** 32), 2 ** 32) || !num(s.savedAt, 0, 8.64e15)) return null;
  return {
    v: 1, seed: Math.trunc(s.seed), savedAt: s.savedAt,
    visit: num(s.visit, 1, 1e9) ? Math.floor(s.visit) : 1,
    revealed: s.revealed === true,
    buildings: Array.isArray(s.buildings) ? s.buildings.filter(isBuilding).slice(0, MAX_BUILDINGS) : [],
    growth: isGrowth(s.growth) ? s.growth : btoa('\0'.repeat(GROWTH_BYTES)),
    emblem: parseEmblem(s.emblem),
  };
}

function isBuilding(b: unknown): b is SaveV1['buildings'][number] {
  if (!Array.isArray(b) || b.length !== 7) return false;
  const [kind, x, z, rot, size, floors, ruin] = b;
  return num(kind, 0, 3) && Number.isInteger(kind) && num(x, -640, 640) && num(z, -640, 640)
    && num(rot, -1e5, 1e5) && num(size, 1, 1000) && num(floors, 1, 20) && num(ruin, 0, 100);
}

function isGrowth(g: unknown): g is string {
  if (typeof g !== 'string') return false;
  try { return atob(g).length === GROWTH_BYTES; } catch { return false; }
}

function parseEmblem(e: unknown): SaveV1['emblem'] {
  if (typeof e !== 'object' || e === null) return null;
  const { kind, strokes } = e as { kind?: unknown; strokes?: unknown };
  if (kind !== 'drawn' && kind !== 'rosette' && kind !== 'still') return null;
  if (!Array.isArray(strokes)) return null;
  const good = strokes.filter((s): s is number[] =>
    Array.isArray(s) && s.length >= 4 && s.length % 2 === 0 && s.every((v) => num(v, -640, 640)));
  const size = good.reduce((n, s) => n + s.length, 0);
  // Half a drawing would be a false memory, so a damaged one is dropped whole.
  if (!good.length || good.length !== strokes.length || size > MAX_EMBLEM_NUMBERS) return null;
  return { kind: kind as Emblem['kind'], strokes: good };
}
