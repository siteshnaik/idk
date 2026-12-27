import type { Building, CreateSim, SaveStore, Sim, SimEvent, V2, WorldState } from '../shared/contracts';
import { COLORS, GRID, HALF, TICK_DT, TICK_HZ } from '../shared/constants';
import { hash2 } from '../shared/rng';
import { shoreRadius } from '../shared/terrain';
import { createAudio, litShare, revealTime, soundToggle } from '../audio';
import { createInput } from '../io/input';
import { createHud, revealLine } from './hud';

const css = (hex: number, a = 1) => `rgb(${hex >> 16} ${(hex >> 8) & 255} ${hex & 255} / ${a})`;
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (v: number) => { const k = clamp(v); return k * k * (3 - 2 * k); };
/** Moonlight over daylight colours, from early evening to full night. */
const NIGHTS = Array.from({ length: 9 }, (_, i) => ((0x48 - i * 2) << 16) | ((0x5a - i * 2) << 8) | (0x90 - i * 2));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

/** The whole island on a 2D canvas, for browsers without WebGL2. Same simulation, saves, words and sound. Returns its disposer. */
export function runFallback(root: HTMLElement, createSim: CreateSim, store: SaveStore): () => void {
  const canvas = document.createElement('canvas');
  canvas.className = 'sun-fallback';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'A small island of villagers seen from above. Move the light with a pointer or the arrow keys.');
  root.append(canvas);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const save = store.load();
  const sim: Sim = createSim({
    seed: save?.seed ?? Math.floor(Math.random() * 2 ** 31), save,
    absenceMs: save ? Math.max(0, Date.now() - save.savedAt) : 0,
  });
  const view = createIslandView(canvas, sim.state.seed);
  const input = createInput(canvas, view.toWorld);
  const audio = createAudio();
  const persist = () => { if (sim.state.phase !== 'dawn') store.save(sim.toSave(Date.now())); };
  const hud = createHud(root, {
    toggleSound: soundToggle(audio),
    skip: () => sim.skipReveal(),
    restart: () => { stop(); store.clear(); runFallback(root, createSim, store); },
    saveDrawing: () => saveDrawing(sim.state),
    keep: () => { if (sim.state.phase === 'hold') sim.skipReveal(); },
  });
  const note = document.createElement('p');
  note.className = 'sun-note sun-text'; note.textContent = 'This island needs WebGL to wake up.';
  root.querySelector('.sun-hud')?.append(note);

  let raf = 0, last = performance.now(), owed = 0, savedTick = 0;
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    if (now - last < 24) return; // about 30 frames a second is plenty for paper
    const dt = Math.min(0.25, (now - last) / 1000);
    last = now; owed = Math.min(owed + dt, 5 * TICK_DT);
    const s = sim.state;
    const events: SimEvent[] = [];
    while (owed >= TICK_DT) { 
      const i = input.sample(s.tick);
      // Reaching for a button must not end the drawing, so in `hold` only "Keep shining" does.
      events.push(...sim.step(s.phase === 'hold' ? { ...i, on: false, source: 'none' } : i)); owed -= TICK_DT; }
    hud.update(s);
    audio.update({ state: s, time: s.tick * TICK_DT, dt, light: s.light, reduced: reduced.matches });
    for (const e of events) { hud.event(e); audio.event(e); }
    if (s.tick - savedTick > 10 * TICK_HZ || events.some((e) => e.type === 'phase')) { savedTick = s.tick; persist(); }
    view.draw(s, reduced.matches);
  };
  const hidden = () => { if (document.hidden) persist(); };
  document.addEventListener('visibilitychange', hidden);
  window.addEventListener('pagehide', persist);
  raf = requestAnimationFrame(loop);

  function stop() {
    cancelAnimationFrame(raf);
    document.removeEventListener('visibilitychange', hidden); window.removeEventListener('pagehide', persist);
    input.dispose(); hud.dispose(); audio.dispose(); canvas.remove();
  }
  return stop;
}

export interface IslandView { draw(s: WorldState, reduced: boolean): void; toWorld(ndcX: number, ndcY: number): V2 }

export function createIslandView(canvas: HTMLCanvasElement, seed: number): IslandView {
  const g = canvas.getContext('2d')!;
  const layer = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')!] as const; };
  const [ground, gg] = layer(GRID, GRID), [shade, sg] = layer(1, 1);
  const pixels = gg.createImageData(GRID, GRID);
  const shore = Array.from({ length: 150 }, (_, i) => {
    const a = (i / 150) * Math.PI * 2, r = shoreRadius(Math.cos(a), Math.sin(a), seed);
    return [Math.cos(a) * r, Math.sin(a) * r] as const;
  });
  let w = 1, h = 1, dpr = 1, version = -1;
  let scale = 1, tilt = 0.66, cx = 0, cz = 0;

  const X = (x: number) => w / 2 + (x - cx) * scale;
  const Y = (z: number, up = 0) => h * 0.47 + (z - cz) * scale * tilt - up * scale * (1.15 - tilt);

  function frameView(s: WorldState, reduced: boolean) {
    dpr = Math.min(1.5, devicePixelRatio || 1);
    const cw = Math.round(canvas.clientWidth * dpr), ch = Math.round(canvas.clientHeight * dpr);
    if (cw && ch && (canvas.width !== cw || canvas.height !== ch)) { canvas.width = cw; canvas.height = ch; shade.width = Math.ceil(cw / 6); shade.height = Math.ceil(ch / 6); }
    w = canvas.width; h = canvas.height;
    const rt = revealTime(s);
    const k = rt < 0 ? 0 : reduced ? (rt > 8 ? 1 : 0) : smooth((rt - 8) / 10);
    let ex = 0, ez = 0, half = 52, halfZ = 52;
    if (s.emblem && k > 0) {
      let x0 = 99, x1 = -99, z0 = 99, z1 = -99;
      for (const p of s.emblem.strokes) for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]); }
      ex = (x0 + x1) / 2; ez = (z0 + z1) / 2; half = Math.max(14, (x1 - x0) / 2 + 2); halfZ = Math.max(14, (z1 - z0) / 2 + 2);
    }
    const portrait = w < h;
    // A phone shows the whole width of buildable land; the outer beach may run off the sides.
    const play = Math.min(w / (portrait ? 92 : 108), h / (108 * 0.72)), over = Math.min((w * 0.43) / half, (h * 0.36) / halfZ);
    scale = mix(play, over, k); tilt = mix(portrait ? 0.86 : 0.66, 1, k); cx = ex * k; cz = ez * k;
  }

  function paintGround(s: WorldState) {
    const { growth, crop } = s.fields, d = pixels.data;
    for (let i = 0; i < GRID * GRID; i++) {
      const v = (hash2(i % GRID, i >> 7, seed) - 0.5) * 14, k = clamp(growth[i] * 1.3), c = clamp(crop[i] * 0.8);
      d[i * 4] = mix(mix(205, 128, k), 226, c) + v; d[i * 4 + 1] = mix(mix(178, 158, k), 182, c) + v;
      d[i * 4 + 2] = mix(mix(136, 84, k), 90, c) + v; d[i * 4 + 3] = 255;
    }
    gg.putImageData(pixels, 0, 0);
  }
  const outline = (drop: number, grow = 1) => {
    g.beginPath();
    for (const [x, z] of shore) g.lineTo(X(x * grow), Y(z * grow) + drop * scale * (1.1 - tilt));
    g.closePath();
  };
  const road = (p: ArrayLike<number>, n: number) => {
    g.beginPath();
    for (let i = 0; i < n; i++) g.lineTo(X(p[i * 2]), Y(p[i * 2 + 1]));
    g.stroke();
  };

  function house(b: Building, tick: number) {
    const age = b.bornTick <= 0 ? 1 : clamp((tick - b.bornTick) / 12), gone = b.foldTick < 0 ? 0 : clamp((tick - b.foldTick) / 12);
    const pop = age * (1 + 0.25 * Math.sin(age * Math.PI)) * (1 - gone);
    if (pop <= 0.02) return;
    const u = scale * b.size * pop, x = X(b.x), y = Y(b.z), lean = (b.seed - 0.5) * 0.14;
    const wide = u * 0.85, tall = u * (b.kind === 'tent' ? 0 : 0.8 + (b.floors - 1) * 0.75) * (1.5 - tilt);
    const roof = b.kind === 'tent' ? COLORS.straw : b.kind === 'granary' ? COLORS.leaf : COLORS.roof;
    g.save(); g.translate(x, y); g.rotate(lean);
    g.fillStyle = css(COLORS.day.shadow, 0.35); g.beginPath(); g.ellipse(u * 0.3, 0, wide * 1.35, wide * 0.6, 0, 0, 7); g.fill();
    g.fillStyle = css(b.ruin > 0.2 ? 0xa39a86 : b.seed > 0.5 ? COLORS.cream : 0xe6cda6);
    g.fillRect(-wide, -tall, wide * 2, tall + wide * 0.2);
    if (b.ruin > 0.2) { g.fillStyle = css(COLORS.leaf); g.beginPath(); g.ellipse(-wide * 0.3, 0, wide * 0.7, wide * 0.35, 0, 0, 7); g.fill(); g.restore(); return; }
    g.fillStyle = css(COLORS.day.shadow, 0.28); g.fillRect(wide * 0.25, -tall, wide * 0.75, tall + wide * 0.2);
    g.fillStyle = css(0x5a3a30); g.fillRect(-wide * 0.62, -Math.min(tall, u * 0.7) + wide * 0.2, wide * 0.42, Math.min(tall, u * 0.7));
    const peak = -tall - u * 1.05;
    g.fillStyle = css(roof); g.beginPath(); g.moveTo(-wide * 1.3, -tall + u * 0.18); g.lineTo(0, peak); g.lineTo(wide * 0.25, -tall + u * 0.18); g.fill();
    g.fillStyle = css(roof, 0.72); g.beginPath(); g.moveTo(wide * 0.25, -tall + u * 0.18); g.lineTo(0, peak); g.lineTo(wide * 1.3, -tall + u * 0.18); g.fill();
    g.restore();
  }

  function people(s: WorldState, reduced: boolean) {
    const m = s.mood, max = Math.min(2, Math.ceil(260 / Math.max(1, s.buildings.length)));
    let slot = 0;
    for (const b of s.buildings) {
      if (b.foldTick >= 0 || b.ruin > 0.2 || b.bornTick > s.tick) continue;
      for (let i = 0; i < max; i++, slot++) {
        const r = hash2(b.id, i, seed), a = r * 6.28 + Math.sin(m.walkPhase * (reduced ? 0.1 : 0.4) + r * 40) * 0.8;
        let x = b.x + Math.cos(a) * (1.6 + r), z = b.z + Math.sin(a) * (1.6 + r) * 0.9 + 0.6;
        const lx = x - s.light.x, lz = z - s.light.z, d = Math.hypot(lx, lz) || 1;
        if (m.panic > 0.1 && d < 24) { x += (lx / d) * m.panic * 3; z += (lz / d) * m.panic * 3; }
        const join = m.dance * clamp((34 - Math.hypot(x - m.danceX, z - m.danceZ)) / 10);
        if (join > 0) { const o = slot * 2.4 + m.dancePhase * m.danceDir; x = mix(x, m.danceX + Math.cos(o) * (m.danceR + (slot % 3) * 1.3), join); z = mix(z, m.danceZ + Math.sin(o) * (m.danceR + (slot % 3) * 1.3), join); }
        const lit = clamp(1.2 - d / 14) * s.light.intensity, hop = reduced ? 0 : Math.abs(Math.sin(s.tick * 0.28 + r * 9)) * (lit * 0.7 + m.panic * 0.5 + join * 0.6);
        const px = X(x), py = Y(z) - hop * scale * 0.7, u = scale * 0.34;
        g.fillStyle = css([COLORS.clay, 0x6c6a8e, COLORS.straw][slot % 3]); g.beginPath(); g.ellipse(px, py - u, u * 0.85, u * 1.25, 0, 0, 7); g.fill();
        g.fillStyle = css(COLORS.cream); g.beginPath(); g.arc(px, py - u * 2.5, u * 0.75, 0, 7); g.fill();
      }
    }
  }
  const glow = (x: number, y: number, r: number, color: number, a: number) => {
    const p = g.createRadialGradient(x, y, 0, x, y, r);
    p.addColorStop(0, css(color, a)); p.addColorStop(0.35, css(color, a * 0.35)); p.addColorStop(1, css(color, 0));
    g.fillStyle = p; g.fillRect(x - r, y - r, r * 2, r * 2);
  };

  return {
    toWorld: (nx, ny) => ({ x: cx + ((nx * w) / 2) / scale, z: cz + (((1 - ny) / 2) * h - h * 0.47) / (scale * tilt) }),
    draw(s, reduced) {
      frameView(s, reduced);
      if (s.fields.version !== version) { version = s.fields.version; paintGround(s); }
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = css(COLORS.day.sea); g.fillRect(0, 0, w, h);
      g.lineJoin = g.lineCap = 'round';
      outline(4, 1.07); g.fillStyle = css(COLORS.cream, 0.16); g.fill();
      outline(4, 1.03); g.fillStyle = css(COLORS.cream, 0.28); g.fill();
      for (let i = 4; i > 0; i--) { outline(i); g.fillStyle = css(i % 2 ? 0xb8885f : 0x9c6c4c); g.fill(); g.strokeStyle = css(COLORS.cream, 0.6); g.lineWidth = scale * 0.14; g.stroke(); }
      outline(0); g.save(); g.clip();
      g.imageSmoothingEnabled = true;
      g.drawImage(ground, X(-HALF), Y(-HALF), GRID * scale, GRID * scale * tilt);
      g.strokeStyle = css(0x8f7a5e, 0.5); g.lineWidth = scale * 0.9;
      for (const r of s.oldRoads) road(r, r.length / 2);
      g.strokeStyle = css(0x9a7550, 0.8); g.lineWidth = scale * 1.7;
      for (const k of s.path.strokes) road(k.pts, k.n);
      g.strokeStyle = css(0xf0dcb8); g.lineWidth = scale * 1.2;
      for (const k of s.path.strokes) road(k.pts, k.n);
      g.restore();
      if (s.monument) {
        const u = scale * 0.075;
        g.fillStyle = css(COLORS.clay); g.fillRect(X(0) - scale * 4.2, Y(0) - scale * 8.4, scale * 8.4, scale * 8.4);
        g.strokeStyle = css(COLORS.window); g.lineWidth = scale * 0.28;
        for (const p of s.monument.strokes) { g.beginPath(); for (let i = 0; i < p.length; i += 2) g.lineTo(X(0) + p[i] * u, Y(0) - scale * 4.2 + p[i + 1] * u); g.stroke(); }
      }
      for (const b of [...s.buildings].sort((a, b) => a.z - b.z)) if (b.bornTick <= s.tick) house(b, s.tick);
      const rt = revealTime(s);
      if (rt < 8) people(s, reduced);

      // Night is a sheet of indigo with a hole where the sun is.
      const l = s.light, deep = mix(0.9, 0.97, s.mood.dark), lx = X(l.x), ly = Y(l.z), reach = 19 * scale;
      const sw = shade.width, sh = shade.height;
      sg.globalCompositeOperation = 'source-over'; sg.clearRect(0, 0, sw, sh);
      sg.fillStyle = css(rt >= 0 ? 0x1c2650 : NIGHTS[Math.round(clamp(s.mood.dark) * 8)], deep); sg.fillRect(0, 0, sw, sh);
      if (l.intensity > 0.01) {
        sg.globalCompositeOperation = 'destination-out'; sg.save(); sg.scale(sw / w, sh / h); sg.translate(lx, ly); sg.scale(1, tilt);
        const p = sg.createRadialGradient(0, 0, 0, 0, 0, reach);
        for (let i = 0; i <= 8; i++) p.addColorStop(i / 8, `rgb(0 0 0 / ${l.intensity * smooth(1.15 - i / 7)})`);
        sg.fillStyle = p; sg.fillRect(-reach, -reach, reach * 2, reach * 2); sg.restore();
      }
      g.globalCompositeOperation = 'multiply';
      g.drawImage(shade, -6, -6, w + 12, h + 12);
      g.globalCompositeOperation = 'lighter';
      if (l.intensity > 0.01) glow(lx, ly, reach * 0.8, COLORS.sun, 0.16 * l.intensity);
      for (const b of s.buildings) {
        if (b.foldTick >= 0 || b.ruin > 0.2 || b.bornTick > s.tick) continue;
        const dark = 1 - clamp(Math.exp(-((b.x - l.x) ** 2 + (b.z - l.z) ** 2) / 98) * 2.2 * l.intensity);
        if (dark < 0.1 || (b.kind === 'tent' && b.id % 3)) continue;
        const x = X(b.x) + scale * 0.35, y = Y(b.z) - scale * 0.5 * (1.5 - tilt), a = dark * (rt >= 0 ? 0.35 : 0.9);
        glow(x, y, scale * 2.6, COLORS.window, a * 0.4);
        g.fillStyle = css(COLORS.window, a); g.fillRect(x - scale * 0.2, y - scale * 0.25, scale * 0.42, scale * 0.45);
      }
      if (s.emblem && rt >= 0) lanterns(g, s, litShare(s), X, Y, scale, glow);
      g.globalCompositeOperation = 'source-over';
    },
  };
}

function lanterns(g: CanvasRenderingContext2D, s: WorldState, share: number, X: (x: number) => number, Y: (z: number) => number, scale: number, glow: (x: number, y: number, r: number, color: number, a: number) => void) {
  const all = s.emblem!.strokes, total = all.reduce((n, p) => n + p.length / 2, 0);
  let left = revealTime(s) < 1 ? 0 : 1 + share * total;
  for (const p of all) {
    const n = Math.min(p.length / 2, Math.floor(left));
    if (n <= 0) return;
    g.strokeStyle = css(COLORS.reveal.light, 0.5); g.lineWidth = Math.max(1.5, scale * 0.5);
    g.beginPath(); for (let i = 0; i < n; i++) g.lineTo(X(p[i * 2]), Y(p[i * 2 + 1])); g.stroke();
    for (let i = 0; i < n; i += 2) {
      const x = X(p[i * 2]), y = Y(p[i * 2 + 1]);
      glow(x, y, scale * 2.2, COLORS.reveal.light, 0.42);
      g.fillStyle = css(COLORS.lantern); g.beginPath(); g.arc(x, y, Math.max(1.4, scale * 0.3), 0, 7); g.fill();
    }
    left -= p.length / 2;
  }
}

/** The finished drawing as a square picture: lanterns on night paper. */
export function drawingCanvas(s: WorldState, size = 1600): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d')!;
  const sky = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size * 0.72);
  sky.addColorStop(0, css(COLORS.reveal.horizon)); sky.addColorStop(1, css(COLORS.reveal.sky));
  g.fillStyle = sky; g.fillRect(0, 0, size, size);
  const strokes = s.emblem?.strokes ?? [];
  let x0 = 99, x1 = -99, z0 = 99, z1 = -99;
  for (const p of strokes) for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]); }
  const span = Math.max(24, x1 - x0, z1 - z0), scale = (size * 0.74) / span;
  const X = (x: number) => size / 2 + (x - (x0 + x1) / 2) * scale, Y = (z: number) => size * 0.47 + (z - (z0 + z1) / 2) * scale;
  g.lineJoin = g.lineCap = 'round'; g.globalCompositeOperation = 'lighter';
  for (const [wide, a] of [[size * 0.03, 0.06], [size * 0.014, 0.12], [size * 0.005, 0.55]]) {
    g.lineWidth = wide; g.strokeStyle = css(COLORS.reveal.light, a);
    for (const p of strokes) { g.beginPath(); for (let i = 0; i < p.length; i += 2) g.lineTo(X(p[i]), Y(p[i + 1])); g.stroke(); }
  }
  g.fillStyle = css(COLORS.lantern);
  for (const p of strokes) for (let i = 0; i < p.length; i += 4) { g.beginPath(); g.arc(X(p[i]), Y(p[i + 1]), size * 0.0035, 0, 7); g.fill(); }
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = css(COLORS.cream, 0.8); g.textAlign = 'center';
  g.font = `italic ${Math.round(size * 0.024)}px "Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif`;
  g.fillText(revealLine(s), size / 2, size * 0.945);
  return c;
}

interface Saver { save(file: { filename: string; data: Blob }): Promise<unknown> }
interface Host { claude?: { use?(name: 'downloads'): Promise<Saver | null> } }

/** Downloads the drawing as a PNG. A claude.ai preview blocks plain downloads, so there its own save dialog is used. */
export function saveDrawing(s: WorldState): void {
  drawingCanvas(s).toBlob((data) => { if (data) void deliver(data, 'my-island.png'); }, 'image/png');
}
async function deliver(data: Blob, filename: string): Promise<void> {
  const host = (window as Window & Host).claude;
  if (host?.use) {
    try {
      const saver = await host.use('downloads');
      if (saver) { await saver.save({ filename, data }); return; }
    } catch { return; } // declined
  }
  const url = URL.createObjectURL(data), a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
