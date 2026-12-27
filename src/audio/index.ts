import type { AudioEngine, Frame, SimEvent, WorldState } from '../shared/contracts';
import { GRID, HALF, PHASE_AT, TICK_HZ } from '../shared/constants';
import { mulberry32 } from '../shared/rng';
import { saveSoundOn } from '../io/storage';

/** -14dB, as in docs/DIRECTION.md section 6. */
const MASTER = 0.2;
const MAX_VOICES = 24;
/** Notes are booked this far ahead, so a slow frame does not smear the rhythm. */
const AHEAD = 0.12;
/** Seconds after the silence begins at which the closing chord swells. */
const PAD_AT = 16;
const D = 146.83, D4 = 293.66, D5 = 587.33;
const SCALE = [0, 2, 4, 7, 9];
const note = (i: number) => D4 * 2 ** (Math.floor(i / 5) + SCALE[((i % 5) + 5) % 5] / 12);
/** The dancers' tune, as steps of the scale; -1 rests. */
const TUNE = [0, -1, 2, 3, -1, 2, 4, -1, 5, -1, 4, 2, -1, 3, 1, -1];
const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** Seconds into the reveal's `lanterns` phase, or -1 outside it. */
export function revealTime(s: WorldState): number {
  if (s.phase !== 'lanterns' && s.phase !== 'rise' && s.phase !== 'drawing' && s.phase !== 'hold') return -1;
  return PHASE_AT[s.phase] - PHASE_AT.lanterns + (s.tick - s.phaseTick) / TICK_HZ;
}

// Same clock as igniteAt() in people/avenues.ts, turned round; the two must stay in step.
const RUN_FROM = 3.6, RUN_FOR = 17.2, RUN_POW = 0.54;
/** How much of the drawing is alight, 0..1. The first lantern burns alone from one second in. */
export function litShare(s: WorldState): number {
  if (s.phase === 'after') return 1;
  return clamp((revealTime(s) - RUN_FROM) / RUN_FOR) ** (1 / RUN_POW);
}

export interface AudioCore {
  readonly output: AudioNode;
  frame(f: Frame, now: number): void;
  event(e: SimEvent, now: number): void;
  /** Most sounds ever booked at once. */
  readonly peakVoices: number;
}

/** Every sound, on any context. `now` is passed in so an OfflineAudioContext can play the same score in tests. */
export function createAudioCore(ctx: BaseAudioContext, seed = 7): AudioCore {
  const rnd = mulberry32(seed ^ 0xa0d10);
  const link = (n: AudioNode, to: AudioNode | AudioParam) => { if (to instanceof AudioParam) n.connect(to); else n.connect(to); };
  const gain = (v: number, to: AudioNode | AudioParam) => { const g = ctx.createGain(); g.gain.value = v; link(g, to); return g; };
  const buffer = (sec: number, fill: (t: number, i: number) => number, channels = 1) => {
    const b = ctx.createBuffer(channels, Math.ceil(sec * ctx.sampleRate), ctx.sampleRate);
    for (let c = 0; c < channels; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = fill(i / ctx.sampleRate, i); }
    return b;
  };
  const filter = (type: BiquadFilterType, freq: number, q: number, to: AudioNode) => {
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; f.connect(to); return f;
  };

  // music and reveal -> mix -> squeeze -> soft ceiling -> master
  const output = ctx.createGain(); output.gain.value = MASTER;
  const ceiling = ctx.createWaveShaper();
  // Straight to 0.6, then bending towards 1. A shaper cuts its input flat at 1, so peaks are scaled down to fit the curve first.
  const SPAN = 4;
  ceiling.curve = Float32Array.from({ length: 2049 }, (_, i) => {
    const x = (i / 1024 - 1) * SPAN, a = Math.abs(x);
    return Math.sign(x) * (a < 0.6 ? a : 0.6 + 0.4 * Math.tanh((a - 0.6) / 0.4));
  });
  ceiling.connect(output);
  const fit = gain(1 / SPAN, ceiling);
  const squeeze = ctx.createDynamicsCompressor();
  squeeze.threshold.value = -12; squeeze.ratio.value = 6; squeeze.attack.value = 0.004; squeeze.release.value = 0.2;
  squeeze.connect(fit);
  const mix = ctx.createGain(); mix.gain.value = 1.6; mix.connect(squeeze);

  let low = 0;
  const hall = buffer(2.2, (t) => { low += (rnd() * 2 - 1 - low) * 0.35; return low * Math.exp(-t * 3.1) * Math.min(1, t / 0.008); }, 2);
  // Two buses with a hall each: silencing the music must also silence its echo.
  const bus = (wet: number) => {
    const all = gain(1, mix), room = ctx.createConvolver();
    room.buffer = hall; room.connect(all);
    const send = gain(wet, room), dry = gain(1, all);
    dry.connect(send);
    return { all, dry };
  };
  const music = bus(0.35), reveal = bus(0.7);

  const static1 = buffer(1, () => rnd() * 2 - 1);
  const loop = (b: AudioBuffer, to: AudioNode) => { const n = ctx.createBufferSource(); n.buffer = b; n.loop = true; n.connect(to); n.start(); };
  const tone = (type: OscillatorType, freq: number, to: AudioNode) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; o.connect(to); o.start(); return o; };

  const drone = gain(0, music.dry), droneTone = filter('lowpass', 300, 0.5, drone);
  tone('triangle', D / 2, droneTone); tone('triangle', D * 0.75, gain(0.6, droneTone));
  const night = gain(0, music.dry), nightTone = gain(0.08, night);
  tone('sine', D4, nightTone); tone('sine', 0.09, gain(0.03, nightTone.gain));
  // Four seconds of embers: a low rumble with a scatter of pops.
  let pop = 0;
  loop(buffer(4, () => { if (rnd() < 9 / ctx.sampleRate) pop = 0.5 + rnd() * 0.5; pop *= 0.9975; return (rnd() * 2 - 1) * (0.06 + pop); }),
    filter('bandpass', 180, 0.8, gain(0.9, night)));
  const pad = gain(0, reveal.dry), padTone = filter('lowpass', 1100, 0.4, pad);
  for (const [i, f] of [D, D * 1.5, D * 2.25, D * 2.52].entries()) {
    const g = gain([0.3, 0.22, 0.13, 0.13][i], padTone), o = tone('triangle', f, g);
    o.detune.value = i % 2 ? 4 : -4;
  }
  tone('sine', D / 4, gain(0.45, pad));

  const ends: number[] = [];
  let peakVoices = 0;
  /** Books a voice, or refuses when the room is full. */
  const room = (at: number, len: number) => {
    for (let i = ends.length - 1; i >= 0; i--) if (ends[i] <= at) ends.splice(i, 1);
    if (ends.length >= MAX_VOICES) return false;
    ends.push(at + len); peakVoices = Math.max(peakVoices, ends.length);
    return true;
  };
  const strike = (to: AudioNode, at: number, level: number, attack: number, len: number) => {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(level, at + attack);
    g.gain.exponentialRampToValueAtTime(level * 0.001, at + len); g.connect(to);
    return g;
  };
  const partial = (type: OscillatorType, at: number, from: number, to: number, len: number, g: AudioNode) => {
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(from, at);
    if (to !== from) o.frequency.exponentialRampToValueAtTime(to, at + len * 0.8);
    o.connect(g); o.start(at); o.stop(at + len + 0.02);
  };
  const kalimba = (at: number, f: number, level: number, to = music.dry, len = 0.9) => {
    if (!room(at, len)) return;
    partial('sine', at, f, f, len, strike(to, at, level, 0.002, len));
    partial('sine', at, f * 3, f * 3, len * 0.4, strike(to, at, level * 0.15, 0.002, len * 0.4));
  };
  const tap = (at: number) => {
    if (!room(at, 0.06)) return;
    const g = strike(music.dry, at, 0.8, 0.002, 0.06), n = ctx.createBufferSource();
    n.buffer = static1; n.connect(filter('bandpass', 700, 2, g)); n.start(at, rnd() * 0.9); n.stop(at + 0.07);
  };
  const villager = (at: number) => {
    if (!room(at, 0.1)) return;
    const f = 500 + rnd() * 180;
    partial('triangle', at, f, f * 1.45, 0.1, strike(music.dry, at, 0.13, 0.012, 0.1));
  };
  const woodblock = (at: number, i: number) => {
    if (!room(at, 0.07)) return;
    const f = i % 2 ? 900 : 860;
    partial('sine', at, f * 1.15, f, 0.07, strike(music.dry, at, 0.5, 0.001, 0.07));
  };
  const drum = (at: number, level: number) => { if (room(at, 0.32)) partial('sine', at, 110, 55, 0.32, strike(music.dry, at, level, 0.004, 0.32)); };
  const bell = (at: number) => {
    ends.push(at + 3); peakVoices = Math.max(peakVoices, ends.length); // never refused
    partial('sine', at, D5, D5, 3, strike(reveal.dry, at, 0.32, 0.003, 3));
    partial('sine', at, D5 * 2.76, D5 * 2.76, 1.6, strike(reveal.dry, at, 0.08, 0.002, 1.6));
  };

  let step = 0, next = 0, bpm = 72, taps = 0, chirps = 0, drift = 0;
  let paramAt = -1, silent = false, rung = false, panicAt = -9;

  const beat = (s: WorldState, at: number) => {
    const eighth = 30 / bpm;
    const rt = revealTime(s);
    if (rt >= 0) { if (rung && rt >= RUN_FROM && rt < RUN_FROM + RUN_FOR) lanternNote(s, at); return; }
    const dancing = s.mood.dance > 0.3, thin = s.phase === 'preparing' ? 0.45 : 1;
    if (taps > 0) { tap(at); taps--; if (taps > 0) { tap(at + eighth / 2); taps--; } }
    if (chirps > 0) { chirps--; villager(at + rnd() * 0.05); }
    if (dancing) {
      const n = TUNE[step % 16];
      if (n >= 0) kalimba(at, note(n), 0.3);
      if (step % 8 === 0) drum(at, 0.6); else if (step % 8 === 4) drum(at, 0.42);
      return;
    }
    if (s.light.intensity < 0.3 || s.mood.panic > 0.4) return;
    // Notes follow the grass: busiest where it is still coming up, higher where it is already tall.
    const [grown, rising] = around(s);
    if (rnd() < (0.08 + rising * 2.6) * thin && !(step % 2 && rnd() < 0.35)) {
      drift = Math.max(-2, Math.min(2, drift + Math.floor(rnd() * 3) - 1));
      kalimba(at, note(Math.round(grown * 8) + drift), 0.22 + rnd() * 0.14);
    }
    if (s.mood.awe > 0.3 && rnd() < 0.05 * thin) villager(at);
  };
  const lanternNote = (s: WorldState, at: number) => {
    const p = s.emblem && pointAlong(s.emblem.strokes, litShare(s));
    if (p) kalimba(at, note(Math.round(5 - p[1] / 7)), 0.2, reveal.dry, 1.4);
  };

  return {
    output,
    get peakVoices() { return peakVoices; },
    event(e, now) {
      if (silent) return;
      if (e.type === 'building') taps = Math.min(4, taps + 1);
      else if (e.type === 'firstLight') { villager(now + 0.5); chirps = 3; }
      else if (e.type === 'linger') chirps = Math.min(3, chirps + 1);
      else if (e.type === 'panic' && now - panicAt > 2) { panicAt = now; for (let i = 0; i < 6; i++) woodblock(now + 0.01 + i * 0.075, i); }
    },
    frame({ state: s }, now) {
      const rt = revealTime(s);
      if (rt >= 0 && !silent) {
        silent = true; rung = false; taps = chirps = 0;
        music.all.gain.cancelScheduledValues(now);
        music.all.gain.setTargetAtTime(0, now, 0.012);
        reveal.all.gain.cancelScheduledValues(now); reveal.all.gain.setValueAtTime(1, now);
        if (rt > 1.5) rung = true; // sound came on halfway through: no late bell
      } else if (rt < 0 && silent) {
        silent = false;
        music.all.gain.setTargetAtTime(1, now, 1.2);
        reveal.all.gain.setTargetAtTime(0, now, 1.2);
      }
      if (silent && !rung && rt >= 1 - AHEAD) { rung = true; bell(now + Math.max(0, 1 - rt)); }

      if (now - paramAt > 0.1 || now < paramAt) {
        paramAt = now;
        const to = (p: AudioParam, v: number, tau: number) => p.setTargetAtTime(v, now, tau);
        const bright = clamp(s.light.intensity) * (1 - s.mood.dark * 0.5), dancing = clamp((s.mood.dance - 0.3) / 0.4);
        to(drone.gain, (0.05 + 0.14 * bright) * (1 - 0.5 * clamp(s.mood.panic * 2)) * (s.phase === 'preparing' ? 0.6 : 1), 0.4);
        to(droneTone.frequency, 300 + 600 * bright, 0.5);
        to(night.gain, clamp(Math.max(s.mood.dark, 1 - s.light.intensity * 1.6)) * 0.8, 1);
        to(pad.gain, rt >= PAD_AT ? 0.3 : 0, rt >= 0 ? 1.6 : 0.8);
        bpm += (72 + 24 * dancing - bpm) * 0.06;
      }
      // After a stall or a sleeping tab, carry on from now instead of playing everything missed.
      if (next < now) next = now + 0.02;
      while (next < now + AHEAD) { beat(s, next); next += 30 / bpm; step++; }
    },
  };
}

/** Mean growth near the light, and how fast it is still rising (0..1). */
function around({ light, fields }: WorldState): [number, number] {
  let g = 0, up = 0, n = 0;
  for (let dz = -6; dz <= 6; dz += 3) for (let dx = -6; dx <= 6; dx += 3) {
    const ix = Math.floor(light.x + dx + HALF), iz = Math.floor(light.z + dz + HALF);
    if (ix < 0 || iz < 0 || ix >= GRID || iz >= GRID) continue;
    const i = iz * GRID + ix;
    g += fields.growth[i]; up += Math.max(0, fields.exposure[i] - 0.15) * (1 - fields.growth[i]); n++;
  }
  return n ? [clamp(g / n), clamp(up / n)] : [0, 0];
}
function pointAlong(strokes: Float32Array[], k: number): [number, number] | null {
  let i = Math.floor(k * (strokes.reduce((n, s) => n + s.length / 2, 0) - 1));
  for (const s of strokes) { const n = s.length / 2; if (i < n) return [s[i * 2], s[i * 2 + 1]]; i -= n; }
  return null;
}

/** Nothing touches Web Audio until `unlock`, which must be called from a tap or key press. It rejects if sound cannot start. */
export function createAudio(): AudioEngine {
  let ctx: AudioContext | null = null, core: AudioCore | null = null, fade: GainNode | null = null;
  let muted = true, disposed = false, sleep = 0;

  const wake = () => { if (ctx && !muted && !document.hidden && ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {}); };
  const visible = () => { if (document.hidden) ctx?.suspend().catch(() => {}); else wake(); };

  return {
    async unlock() {
      if (disposed) throw new Error('audio is disposed');
      if (!ctx || ctx.state === 'closed') {
        ctx = new AudioContext({ latencyHint: 'interactive' });
        core = createAudioCore(ctx);
        fade = ctx.createGain(); fade.gain.value = 0;
        core.output.connect(fade); fade.connect(ctx.destination);
        document.addEventListener('visibilitychange', visible);
        // Phones suspend audio after a call or a lock; the next touch or key brings it back.
        window.addEventListener('pointerdown', wake); window.addEventListener('keydown', wake);
      }
      clearTimeout(sleep);
      // resume() can wait for ever when the browser refuses, so do not wait with it.
      await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 1500))]);
      if (ctx.state !== 'running') throw new Error('audio could not start');
    },
    setMuted(m) {
      muted = m;
      clearTimeout(sleep);
      if (!ctx || !fade) return;
      fade.gain.cancelScheduledValues(ctx.currentTime);
      fade.gain.setTargetAtTime(m ? 0 : 1, ctx.currentTime, m ? 0.03 : 0.25);
      if (m) sleep = window.setTimeout(() => { ctx?.suspend().catch(() => {}); }, 400);
      else wake();
    },
    update(f) { if (!muted && ctx?.state === 'running') core!.frame(f, ctx.currentTime); },
    event(e) { if (!muted && ctx?.state === 'running') core!.event(e, ctx.currentTime); },
    dispose() {
      disposed = true; clearTimeout(sleep);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('pointerdown', wake); window.removeEventListener('keydown', wake);
      ctx?.close().catch(() => {}); ctx = core = fade = null;
    },
  };
}

/** The HUD's `toggleSound` action for an engine: call it only from a tap or key press. */
export function soundToggle(audio: AudioEngine): () => Promise<boolean> {
  let on = false;
  return async () => {
    if (!on) await audio.unlock();
    on = !on;
    audio.setMuted(!on); saveSoundOn(on);
    return on;
  };
}
