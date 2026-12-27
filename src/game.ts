import { WebGLRenderer } from 'three';
import type { Frame, InputDriver, Light, Quality, SaveV1, Sim, SimEvent } from './shared/contracts';
import { TICK_DT, TICK_HZ } from './shared/constants';
import { createSim } from './sim';
import { createStage } from './render/stage';
import { pickQuality, QUALITIES } from './render/quality';
import { createAvenues } from './people/avenues';
import { createCameraRig, veilAt } from './people/camera';
import { createCitizens } from './people/citizens';
import { createLanterns } from './people/lanterns';
import { createMonument } from './people/monument';
import { createInput } from './io/input';
import { createScript } from './io/script';
import { createStore, loadSoundOn } from './io/storage';
import { createAudio, soundToggle } from './audio';
import { createHud } from './ui/hud';
import { runFallback, saveDrawing } from './ui/fallback';

const SAVE_TICKS = 10 * TICK_HZ;
const FIRST_VISIT_TICKS = 178 * TICK_HZ;
const SLOW_MS = 20, SAMPLE_FRAMES = 90;

/** Repeatable moments for screenshots: ?test=1&seed=7&t=165&path=spiral&absence=86400&tier=low&reduced=1 */
interface TestMode { seed: number; ticks: number; path: string; absence: number }
function testMode(q: URLSearchParams): TestMode | null {
  if (q.get('test') !== '1') return null;
  const num = (k: string, d: number) => { const v = Number(q.get(k) ?? d); return Number.isFinite(v) ? v : d; };
  return { seed: num('seed', 7), ticks: Math.round(Math.min(1200, num('t', 0)) * TICK_HZ), path: q.get('path') ?? 'spiral', absence: Math.max(0, num('absence', 0)) };
}
/** In `hold`, reaching for a button must not end the drawing; only "Keep shining" does. */
const stepWith = (sim: Sim, input: InputDriver): readonly SimEvent[] => {
  const i = input.sample(sim.state.tick);
  return sim.step(sim.state.phase === 'hold' ? { ...i, on: false, source: 'none' } : i);
};
const run = (sim: Sim, input: InputDriver, ticks: number) => { for (let i = 0; i < ticks; i++) stepWith(sim, input); };

function openRenderer(canvas: HTMLCanvasElement, test: boolean): WebGLRenderer | null {
  try { return new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: test }); }
  catch { return null; }
}

/** Starts the island in `root`. */
export function startGame(root: HTMLElement): void {
  const q = new URLSearchParams(location.search), test = testMode(q), store = createStore();
  const canvas = document.createElement('canvas');
  canvas.className = 'sun-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'A small island of villagers. Move the light with a pointer, a finger or the arrow keys.');
  root.append(canvas);
  const renderer = openRenderer(canvas, !!test);
  if (!renderer) { canvas.remove(); runFallback(root, createSim, store); return; }

  let sim: Sim;
  let input: InputDriver;
  if (test) {
    input = createScript(test.path);
    sim = createSim({ seed: test.seed, save: null, absenceMs: 0 });
    if (test.absence > 0) {
      run(sim, input, FIRST_VISIT_TICKS);
      sim = createSim({ seed: test.seed, save: sim.toSave(0), absenceMs: test.absence * 1000 });
    }
    run(sim, input, test.ticks);
  } else {
    const save: SaveV1 | null = store.load();
    sim = createSim({
      seed: save?.seed ?? Math.floor(Math.random() * 2 ** 31), save,
      absenceMs: save ? Math.max(0, Date.now() - save.savedAt) : 0,
    });
    input = null as never; // set below, once the camera can place the pointer
  }

  const tier = q.get('tier') as Quality['tier'] | null;
  let quality = tier && Object.hasOwn(QUALITIES, tier) ? { ...QUALITIES[tier] } : pickQuality(renderer);
  const seed = sim.state.seed;
  const stage = createStage(renderer, quality, seed), rig = createCameraRig(seed);
  for (const create of [createAvenues, createMonument, createCitizens, createLanterns]) stage.add(create(stage.context));
  if (!test) input = createInput(canvas, rig.toWorld);

  const veil = document.createElement('div');
  veil.className = 'sun-veil';
  root.append(veil);
  const audio = createAudio();
  const persist = () => { if (!test && sim.state.phase !== 'dawn') store.save(sim.toSave(Date.now())); };
  const hud = createHud(root, {
    toggleSound: soundToggle(audio),
    soundWanted: !test && loadSoundOn(),
    skip: () => sim.skipReveal(),
    restart: () => { stop(); store.clear(); startGame(root); },
    saveDrawing: () => saveDrawing(sim.state),
    keep: () => { if (sim.state.phase === 'hold') sim.skipReveal(); },
  });

  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => q.get('reduced') === '1' || motion.matches;
  const abort = new AbortController(), on = { signal: abort.signal };
  const before: Light = { ...sim.state.light }, light: Light = { ...sim.state.light };
  let raf = 0, last = 0, owed = 0, dawn = 0, savedTick = sim.state.tick, wasDawn = sim.state.phase === 'dawn';
  let slow = 0, counted = -SAMPLE_FRAMES;

  const fit = () => {
    const w = root.clientWidth || innerWidth, h = innerHeight;
    stage.resize(w, h); rig.resize(w, h);
  };
  const draw = (dt: number, share: number) => {
    const s = sim.state, l = s.light;
    for (const k of ['x', 'z', 'intensity', 'speed'] as const) light[k] = before[k] + (l[k] - before[k]) * share;
    // Before first light the simulation's clock stands still, so the sleepers breathe on ours.
    const time = s.phase === 'dawn' ? (dawn += dt) : Math.max(0, s.tick - 1 + share) * TICK_DT;
    const f: Frame = { state: s, time, dt, light, reduced: reduced() };
    if (wasDawn && s.phase !== 'dawn') {
      wasDawn = false;
      rig.update({ ...f, time: Math.max(0, time - 0.01), light: { x: 0, z: 0, intensity: 0, speed: 0 } });
    }
    rig.update(f);
    const v = veilAt(f);
    veil.style.opacity = v.toFixed(3); veil.style.visibility = v > 0 ? 'visible' : 'hidden';
    stage.render(f, rig.camera);
    return f;
  };
  /** Falls to a lighter tier when frames are slow. It never climbs back, so it cannot flicker between two. */
  const watch = (ms: number) => {
    if (tier || quality.tier === 'low' || ms > 250) return;
    if (++counted <= 0) return;
    slow += ms;
    if (counted < SAMPLE_FRAMES) return;
    if (slow / counted > SLOW_MS) {
      quality = { ...QUALITIES[quality.tier === 'high' ? 'medium' : 'low'] };
      stage.setQuality(quality);
      counted = -SAMPLE_FRAMES;
    } else counted = 0;
    slow = 0;
  };
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    // The story waits while the graphics chip is away, so the one reveal is never played to a blank page.
    if (renderer.getContext().isContextLost()) { last = 0; return; }
    const ms = last ? now - last : 0, dt = Math.min(0.25, ms / 1000);
    last = now;
    owed = Math.min(owed + dt, 5 * TICK_DT);
    const events: SimEvent[] = [];
    while (owed >= TICK_DT) {
      Object.assign(before, sim.state.light);
      events.push(...stepWith(sim, input));
      owed -= TICK_DT;
    }
    const f = draw(dt, owed / TICK_DT);
    hud.update(sim.state); audio.update(f);
    for (const e of events) { hud.event(e); audio.event(e); }
    if (sim.state.tick - savedTick > SAVE_TICKS || events.some((e) => e.type === 'phase')) { savedTick = sim.state.tick; persist(); }
    watch(ms);
  };

  function stop(): void {
    cancelAnimationFrame(raf); abort.abort();
    input.dispose(); hud.dispose(); audio.dispose(); stage.dispose(); renderer!.dispose();
    canvas.remove(); veil.remove();
  }

  addEventListener('resize', () => { fit(); if (test) draw(0, 1); }, on);
  fit();
  if (test) {
    const info = renderer.info;
    info.autoReset = false;
    const show = () => { info.reset(); Object.assign(before, sim.state.light); draw(0, 1); hud.update(sim.state); return { calls: info.render.calls, triangles: info.render.triangles }; };
    // The words fade in real time, so keep the interface running over the frozen island.
    const words = setInterval(() => hud.update(sim.state), 100);
    abort.signal.addEventListener('abort', () => clearInterval(words));
    Object.assign(window, { __SUN__: {
      ready: true, cost: show(), rig,
      get state() { return sim.state; },
      hash: () => sim.hash(),
      advance(seconds: number) { run(sim, input, Math.round(seconds * TICK_HZ)); return show(); },
    } });
    return;
  }
  Object.assign(window, { __SUN__: { ready: true, rig, get state() { return sim.state; }, get tier() { return quality.tier; }, hash: () => sim.hash() } });
  addEventListener('pagehide', persist, on);
  document.addEventListener('visibilitychange', () => { if (document.hidden) persist(); last = 0; }, on);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); persist(); }, on);
  raf = requestAnimationFrame(loop);
}
