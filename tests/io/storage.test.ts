import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createStore, loadSoundOn, saveSoundOn, SAVE_KEY } from '../../src/io/storage';
import type { SaveV1 } from '../../src/shared/contracts';

const good = (): SaveV1 => ({
  v: 1, seed: 7, savedAt: 1.7e12, visit: 2, revealed: true,
  buildings: [[1, 10, -20, 314, 120, 1, 0], [3, 100, 50, 0, 100, 4, 60]],
  growth: btoa('\x05'.repeat(1024)),
  emblem: { kind: 'drawn', strokes: [[0, 0, 10, 10, 20, 5]] },
});
let data: Map<string, string>;
beforeEach(() => {
  data = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());
const loaded = (v: unknown) => { data.set(SAVE_KEY, typeof v === 'string' ? v : JSON.stringify(v)); return createStore().load(); };

test('round trip and clear', () => {
  const store = createStore();
  expect(store.load()).toBeNull();
  expect(store.save(good())).toBe(true);
  expect(store.load()).toEqual(good());
  store.clear();
  expect(store.load()).toBeNull();
});
test('sound choice survives clearing the island', () => {
  expect(loadSoundOn()).toBe(false);
  saveSoundOn(true); createStore().clear();
  expect(loadSoundOn()).toBe(true);
});
test('blocked storage: every method, and the property itself, may throw', () => {
  const boom = () => { throw new DOMException('no', 'SecurityError'); };
  vi.stubGlobal('localStorage', { getItem: boom, setItem: boom, removeItem: boom });
  const store = createStore();
  expect(store.load()).toBeNull(); expect(store.save(good())).toBe(false);
  expect(() => store.clear()).not.toThrow(); expect(saveSoundOn(true)).toBe(false);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: boom });
  expect(createStore().load()).toBeNull(); expect(createStore().save(good())).toBe(false); expect(loadSoundOn()).toBe(false);
});
test('full storage keeps the previous island', () => {
  createStore().save(good());
  localStorage.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
  expect(createStore().save({ ...good(), visit: 3 })).toBe(false);
  expect(createStore().load()?.visit).toBe(2);
});
test('truncation at any point never throws or returns half a save', () => {
  const text = JSON.stringify(good());
  for (let i = 0; i < text.length; i += 7) expect(loaded(text.slice(0, i))).toBeNull();
});
test('wrong types give null or safe parts', () => {
  for (const v of ['null', '[]', '3', '"x"', '{}', { ...good(), seed: 'a' }, { ...good(), seed: null }, { ...good(), savedAt: '1' }, { ...good(), savedAt: -5 }]) expect(loaded(v)).toBeNull();
  const s = loaded({ ...good(), visit: 'two', revealed: 1, buildings: [[9, 0, 0, 0, 100, 1, 0], 'x', null, good().buildings[0], [1, null, 0, 0, 100, 1, 0]], growth: '!!', emblem: { kind: 'drawn', strokes: [[1, 2, 3]] } });
  expect(s).toMatchObject({ visit: 1, revealed: false, buildings: [good().buildings[0]], emblem: null });
  expect(atob(s!.growth)).toHaveLength(1024);
  expect(loaded({ ...good(), buildings: {}, growth: 4, emblem: 'x' })).toMatchObject({ buildings: [], emblem: null });
  expect(loaded({ ...good(), buildings: Array(500).fill(good().buildings[0]) })!.buildings).toHaveLength(220);
});
test('a future version is not read and not overwritten', () => {
  const future = JSON.stringify({ ...good(), v: 2 });
  expect(loaded(future)).toBeNull();
  expect(createStore().save(good())).toBe(false);
  expect(data.get(SAVE_KEY)).toBe(future);
  createStore().clear();
  expect(createStore().save(good())).toBe(true);
});
