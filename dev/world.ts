// Bench for src/render alone: ?t=60&path=spiral&years=0&tier=low&view=play|over|close&sun=x,z,i&live=1&fold=1&seed=7
import { PerspectiveCamera, WebGLRenderer } from 'three';
import type { Frame, Quality } from '../src/shared/contracts';
import { mockWorld, type MockPath } from '../src/shared/fixtures';
import { TICK_HZ } from '../src/shared/constants';
import { pickQuality, QUALITIES } from '../src/render/quality';
import { createStage } from '../src/render/stage';

const q = new URLSearchParams(location.search), num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.info.autoReset = false;
const quality: Quality = q.has('tier') ? QUALITIES[q.get('tier') as Quality['tier']] : pickQuality(renderer);
const seed = num('seed', 7), t = num('t', 60);
const world = mockWorld(t, (q.get('path') ?? 'spiral') as MockPath, num('years', 0), seed);
if (q.has('sun')) { const [x, z, i] = q.get('sun')!.split(',').map(Number); Object.assign(world.light, { x, z, intensity: i ?? 1 }); }
if (q.has('fold')) for (const b of world.buildings) if (b.id % 3 === 0) b.foldTick = world.tick - (b.id % 5) * 7;
if (q.has('born')) for (const b of world.buildings) if (b.id > 8) b.bornTick = Math.max(1, world.tick - (b.id % 12) * 5);

let stage = createStage(renderer, quality, seed);
const camera = new PerspectiveCamera(28, 1, 5, 1500), view = q.get('view') ?? (t >= 163 ? 'over' : 'play');
function frameCamera() {
  const w = innerWidth, h = innerHeight, tall = w < h, el = ((view === 'over' ? 88 : tall ? 50 : 38) * Math.PI) / 180;
  camera.aspect = w / h; camera.fov = tall ? 36 : 28;
  let d = (tall ? 44 : 34) * 4.8, x = 0, z = 0;
  if (view === 'over') d = Math.max(48 * 4.8 * (tall ? 0 : 1), 57 / (Math.tan((camera.fov * Math.PI) / 360) * Math.min(1, camera.aspect)));
  if (view === 'close') { d = num('d', 55); x = num('cx', world.light.x); z = num('cz', world.light.z); }
  camera.position.set(x, 1 + Math.sin(el) * d, z + Math.cos(el) * d); camera.lookAt(x, 1, z); camera.updateProjectionMatrix();
  stage.resize(w, h);
}
const frame: Frame = { state: world, time: world.tick / TICK_HZ, dt: 1 / 60, light: world.light, reduced: q.has('reduced') };
function draw() { renderer.info.reset(); stage.render(frame, camera); }
frameCamera(); addEventListener('resize', () => { frameCamera(); draw(); });
draw(); draw();
Object.assign(window, { __WORLD__: {
  ready: true, world, info: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, memory: { ...renderer.info.memory }, programs: renderer.info.programs?.length, tier: stage.context.quality.tier }),
  draw, setTier(n: Quality['tier']) { stage.setQuality(QUALITIES[n]); draw(); },
  /** Jump to another moment on the same stage, to prove nothing depends on what was shown before. */
  jump(t: number, years = 0) { frame.state = mockWorld(t, 'spiral', years, seed); frame.light = frame.state.light; frame.time = frame.state.tick / TICK_HZ; draw(); },
  pixels() { draw(); const g = renderer.getContext(), a = new Uint8Array(canvas.width * canvas.height * 4); g.readPixels(0, 0, canvas.width, canvas.height, g.RGBA, g.UNSIGNED_BYTE, a); return a; },
  dispose() { stage.dispose(); }, recreate() { stage = createStage(renderer, quality, seed); frameCamera(); draw(); },
} });
if (q.has('live')) {
  addEventListener('pointermove', (e) => {
    const p = camera.position.clone().set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2, 0.5).unproject(camera).sub(camera.position), k = -camera.position.y / p.y;
    world.light.x = camera.position.x + p.x * k; world.light.z = camera.position.z + p.z * k; world.light.intensity = 1;
  });
  const start = performance.now(), loop = () => { frame.time = world.tick / TICK_HZ + (performance.now() - start) / 1000; draw(); requestAnimationFrame(loop); };
  loop();
}
