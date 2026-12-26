// Bench for input, sound and interface.
//   ?run=1            plays the Canvas2D version (real simulation when src/sim exists, else a mock)
//   ?t=60&path=spiral&years=0&bg=day   one mock moment with the HUD over it (bg: day | sand | view)
import '../src/style.css';
import type { CreateSim, LightInput, SimEvent, WorldState } from '../src/shared/contracts';
import { mockWorld, type MockPath } from '../src/shared/fixtures';
import { createAudio, createAudioCore, soundToggle } from '../src/audio';
import { createInput } from '../src/io/input';
import { createStore } from '../src/io/storage';
import { createHud } from '../src/ui/hud';
import { createIslandView, drawingCanvas, runFallback, saveDrawing } from '../src/ui/fallback';

const q = new URLSearchParams(location.search), root = document.getElementById('app')!;
const path = (q.get('path') ?? 'spiral') as MockPath, years = Number(q.get('years') ?? 0);
const bench: Record<string, unknown> = { calls: [] as string[], renderAudio, drawing: (t: number) => drawingCanvas(mockWorld(t, path), 800).toDataURL() };
Object.assign(window, { __IO__: bench });

/** Moves along the mock's own path in real time. Ignores where the light is. */
const mockSim: CreateSim = () => {
  let state = mockWorld(-1, path, years);
  return { get state() { return state; },
    step(i: LightInput) {
      const events: SimEvent[] = [];
      if (state.phase === 'dawn' && !i.on) return events;
      if (state.phase === 'dawn') events.push({ tick: 0, type: 'firstLight' });
      const tick = state.tick + 1;
      if (tick % 20 === 0) state = mockWorld(tick / 20, path, years); else state.tick = tick;
      Object.assign(state.light, { x: i.x, z: i.z, intensity: i.on ? 1 : 0 });
      return events;
    },
    skipReveal() {}, toSave: () => ({ v: 1, seed: 7, savedAt: Date.now(), visit: 1, revealed: false, buildings: [], growth: '', emblem: null }), hash: () => '' };
};

if (q.has('run')) {
  const real = Object.values(import.meta.glob<{ createSim?: CreateSim }>('../src/sim/index.ts'));
  const mod = real.length && !q.has('mock') ? await real[0]() : null;
  bench.real = !!mod?.createSim;
  const create = mod?.createSim ?? mockSim;
  bench.stop = runFallback(root, (o) => (bench.sim = create(o)), createStore());
} else {
  const canvas = document.createElement('canvas'); canvas.className = 'sun-fallback'; root.append(canvas);
  const s = mockWorld(Number(q.get('t') ?? -1), path, years);
  const view = createIslandView(canvas, s.seed), bg = q.get('bg') ?? 'view';
  if (bg !== 'view') canvas.style.background = bg === 'day' ? 'linear-gradient(#F7E3BF 30%, #A9B665)' : '#f7e3bf';
  const audio = createAudio();
  const call = (name: string) => () => void (bench.calls as string[]).push(name);
  const hud = createHud(root, { toggleSound: soundToggle(audio), skip: call('skip'), restart: call('restart'), saveDrawing: () => { call('save')(); saveDrawing(s); }, keep: call('keep') });
  const input = createInput(canvas, view.toWorld);
  Object.assign(bench, { state: s, hud, audio, samples: [] as LightInput[], record: false });
  if (q.has('light')) s.light.intensity = 1;
  let last = 0;
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    if (bg === 'view') view.draw(s, false);
    if (now - last >= 50) { last = now; if (s.phase !== 'dawn' && !q.has('freeze')) s.tick++; if (bench.record) (bench.samples as LightInput[]).push(input.sample(s.tick)); }
    hud.update(s); audio.update({ state: s, time: s.tick / 20, dt: 0.016, light: s.light, reduced: false });
  };
  requestAnimationFrame(loop);
}
bench.ready = true;

interface Stats { peak: number; rms: number; nan: number; silentSecond: number; windows: number[]; voices: number; wav: string }
/** Plays a 20s score faster than real time: growth, building, dance, panic, night, then the start of the reveal. */
async function renderAudio(stress = false): Promise<Stats> {
  const rate = 44100, sec = 24, ctx = new OfflineAudioContext(2, rate * sec, rate), core = createAudioCore(ctx);
  core.output.connect(ctx.destination);
  const base = mockWorld(60, 'spiral'), end = mockWorld(146, 'spiral');
  end.phase = 'lanterns';
  for (let t = 0; t < sec; t += 1 / 60) {
    const s: WorldState = t < 14 ? base : end;
    const ev = (e: object) => core.event({ tick: 0, ...e } as SimEvent, t);
    if (t < 14) {
      s.light.intensity = t < 11 ? 1 : 0; s.mood.dark = t < 11 ? 0 : 1;
      s.mood.dance = t > 4 && t < 8 || stress ? 1 : 0; s.mood.panic = t > 8.5 && t < 10 || stress ? 1 : 0; s.mood.awe = 1;
      if (Math.abs(t - 0.5) < 0.005) ev({ type: 'firstLight' });
      if (stress ? true : Math.floor(t * 60) % 50 === 0 && t < 4) ev({ type: 'building', id: 9 });
      if (stress ? Math.floor(t * 60) % 6 === 0 : Math.abs(t - 8.6) < 0.009) ev({ type: 'panic', speed: 60 });
      if (stress) { ev({ type: 'firstLight' }); ev({ type: 'linger', seconds: 3 }); }
    } else {
      // Fourteen seconds in, the reveal starts; later the clock jumps ahead to hear the closing chord.
      const rt = t - 14 + (t > 19 ? 12 : 0);
      s.phase = rt < 8 ? 'lanterns' : 'rise'; s.phaseTick = 0; s.tick = (rt < 8 ? rt : rt - 8) * 20;
    }
    core.frame({ state: s, time: t, dt: 1 / 60, light: s.light, reduced: false }, t);
  }
  const out = await ctx.startRendering(), l = out.getChannelData(0), r = out.getChannelData(1);
  let peak = 0, sum = 0, nan = 0;
  for (const c of [l, r]) for (const v of c) { if (!Number.isFinite(v)) nan++; peak = Math.max(peak, Math.abs(v)); sum += v * v; }
  const rms = (a: number, b: number) => { let e = 0; for (let i = Math.floor(a * rate); i < b * rate; i++) e += l[i] * l[i]; return Math.sqrt(e / ((b - a) * rate)); };
  const pcm = new Int16Array(l.length * 2); for (let i = 0; i < l.length; i++) { pcm[i * 2] = l[i] * 32767; pcm[i * 2 + 1] = r[i] * 32767; }
  let bin = ''; const bytes = new Uint8Array(pcm.buffer); for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return { peak, rms: Math.sqrt(sum / (l.length * 2)), nan, silentSecond: rms(14.15, 14.98), windows: Array.from({ length: sec }, (_, i) => rms(i, i + 1)), voices: core.peakVoices, wav: btoa(bin) };
}
