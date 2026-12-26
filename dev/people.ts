// Bench for the people and the reveal.
//   ?t=160&path=spiral|still|scribble&years=0&tier=low|medium|high&reduced=1&mood=panic|dance
//   ?play=1 runs from t in real time.  ?world=1 uses the real stage, ?sim=1 the real simulation, when they exist.
//   ?cam=x,z,distance,elevation looks closely at one place.
import { Color, DirectionalLight, HemisphereLight, Mesh, MeshLambertMaterial, PlaneGeometry, Scene, SpotLight, SRGBColorSpace, ACESFilmicToneMapping, Vector3, WebGLRenderer } from 'three';
import type { CreateSim, Frame, Layer, LayerContext, Quality, Sim, Stage, WorldState } from '../src/shared/contracts';
import { mockWorld, type MockPath } from '../src/shared/fixtures';
import { heightAt } from '../src/shared/terrain';
import { createAvenues, sinceLight, smooth } from '../src/people/avenues';
import { createCameraRig } from '../src/people/camera';
import { createCitizens } from '../src/people/citizens';
import { createLanterns } from '../src/people/lanterns';
import { createMonument } from '../src/people/monument';

const q = new URLSearchParams(location.search), num = (k: string, d: number) => Number(q.get(k) ?? d);
const QUALITY: Record<string, Quality> = {
  low: { tier: 'low', dpr: 1, shadow: 1024, grass: 6000, citizens: 400, post: false },
  medium: { tier: 'medium', dpr: 1.5, shadow: 1024, grass: 18000, citizens: 900, post: true },
  high: { tier: 'high', dpr: 2, shadow: 2048, grass: 40000, citizens: 1320, post: true },
};
const quality = { ...QUALITY[q.get('tier') ?? 'medium'], dpr: num('dpr', 1) }, seed = num('seed', 7), path = (q.get('path') ?? 'spiral') as MockPath;

/** Bare clay-coloured ground and simple light, standing in for the real world. */
function plainStage(context: LayerContext): Stage {
  const { renderer } = context, scene = new Scene(), layers: Layer[] = [];
  renderer.toneMapping = ACESFilmicToneMapping; renderer.outputColorSpace = SRGBColorSpace;
  const geo = new PlaneGeometry(140, 140, 200, 200).rotateX(-Math.PI / 2), p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i), seed));
  geo.computeVertexNormals();
  const land = new MeshLambertMaterial({ color: 0x8c8a58 }), sea = new MeshLambertMaterial({ color: 0x1d3346 });
  const sun = new SpotLight(0xffcf8c, 34, 0, 0.62, 0.7, 0), hemi = new HemisphereLight(0x6b83cf, 0x4a3a68, 1.4), moon = new DirectionalLight(0x9db8ff, 1.2);
  moon.position.set(-0.62, 0.62, -0.62);
  scene.add(new Mesh(geo, land), new Mesh(new PlaneGeometry(900, 900).rotateX(-Math.PI / 2).translate(0, -0.3, 0), sea), sun, sun.target, hemi, moon);
  scene.background = new Color(0x0d1530);
  return {
    scene, context, fieldTexture: null as never,
    add(l) { layers.push(l); scene.add(l.object); },
    render(f, c) {
      const t = sinceLight(f.state, f.time), dim = 1 - 0.62 * smooth(t, 143, 152) * (f.state.phase === 'after' ? 0 : 1) - 0.2 * f.state.mood.dark;
      hemi.intensity = 1.35 * dim; moon.intensity = 1.2 * dim; sun.intensity = 34 * f.light.intensity;
      sun.position.set(f.light.x - 24, 17.5, f.light.z - 5); sun.target.position.set(f.light.x, 1, f.light.z);
      for (const l of layers) l.update(f);
      renderer.render(scene, c);
    },
    resize(w, h) { renderer.setSize(w, h); }, setQuality(x) { for (const l of layers) l.setQuality(x); },
    dispose() { for (const l of layers) l.dispose(); geo.dispose(); land.dispose(); sea.dispose(); },
  };
}
const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(quality.dpr); renderer.info.autoReset = false; document.body.append(renderer.domElement);
const world = Object.values(import.meta.glob<{ createStage: (r: WebGLRenderer, q: Quality, s: number) => Stage }>('../src/render/stage.ts'));
const brain = Object.values(import.meta.glob<{ createSim: CreateSim }>('../src/sim/index.ts'));
const context = { renderer, quality, seed };
const stage = q.has('world') && world.length ? await (await world[0]()).createStage(renderer, quality, seed) : plainStage(context);
const layers = [createAvenues, createMonument, createCitizens, createLanterns].map((c) => c(context));
for (const l of layers) stage.add(l);
const rig = createCameraRig(seed);

let sim: Sim | null = null;
const where: Record<string, (s: number) => [number, number]> = {
  spiral: (s) => { const r = 5 + s * 0.21; return [Math.cos(s * 0.16) * r, Math.sin(s * 0.16) * r]; },
  still: () => [6, 4], circle: (s) => [Math.cos(s * 1.6) * 9, Math.sin(s * 1.6) * 9],
  scribble: (s) => [Math.sin(s * 0.31) * 24 + Math.sin(s * 0.83) * 8, Math.cos(s * 0.23) * 22 + Math.sin(s * 0.67) * 9],
  name: (s) => { const u = Math.min(1, s / 120); return [-30 + 60 * u, 16 * Math.sin(u * 14) * (1 - u * 0.4)]; },
};
if (q.has('sim')) {
  sim = (await brain[0]()).createSim({ seed, save: null, absenceMs: 0 });
  if (q.has('years')) {
    for (let i = 0; i < 176 * 20; i++) { const [x, z] = where[path](i / 20); sim.step({ x, z, on: true, source: 'script' }); }
    sim = (await brain[0]()).createSim({ seed, save: sim.toSave(0), absenceMs: num('years', 24) * 3600e3 });
  }
}
function state(t: number): WorldState {
  if (sim) {
    while (t >= 0 && (sim.state.phase === 'dawn' || sim.state.tick < t * 20)) { const [x, z] = where[path](sim.state.tick / 20); sim.step({ x, z, on: t < 178, source: 'script' }); }
    return sim.state;
  }
  const s = mockWorld(t, path, num('years', 0), seed), mood = q.get('mood');
  if (t > 0) s.light.intensity = Math.min(s.light.intensity, 1 - Math.exp(-t / 0.4));
  if (mood === 'panic') { s.mood.panic = num('level', 1); s.light.speed = 60; }
  if (mood === 'dance') Object.assign(s.mood, { dance: 1, danceX: s.light.x, danceZ: s.light.z, danceR: 6, dancePhase: t * 1.3 });
  return s;
}
let last = NaN;
function show(t: number, dt = 0, hands = false) {
  const s = state(t), f: Frame = { state: s, time: s.tick / 20, dt, light: s.light, reduced: q.has('reduced') };
  rig.update(f);
  if (q.has('cam') && !hands) {
    const [x, z, d, e] = q.get('cam')!.split(',').map(Number), y = heightAt(x, z, seed) + 0.6, r = (e * Math.PI) / 180;
    rig.camera.position.set(x, y + Math.sin(r) * d, z + Math.cos(r) * d); rig.camera.lookAt(x, y, z);
    rig.camera.near = 0.5; rig.camera.updateProjectionMatrix(); rig.camera.updateMatrixWorld();
  }
  renderer.info.reset(); stage.render(f, rig.camera); last = t;
  return { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, phase: s.phase, buildings: s.buildings.length, emblem: s.emblem?.length ?? 0, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures };
}
const fit = () => { stage.resize(innerWidth, innerHeight); rig.resize(innerWidth, innerHeight); };
addEventListener('resize', () => { fit(); show(last); }); fit();
/** Largest error, in units, of projecting ground points and picking them again. */
function pick(t: number) {
  show(t, 0, true); let worst = 0;
  for (let i = 0; i < 40; i++) {
    const a = i * 2.4, r = (i / 40) * 38, x = Math.cos(a) * r, z = Math.sin(a) * r, v = new Vector3(x, heightAt(x, z, seed), z).project(rig.camera);
    if (Math.abs(v.x) > 1 || Math.abs(v.y) > 1) continue;
    const w = rig.toWorld(v.x, v.y); worst = Math.max(worst, Math.hypot(w.x - x, w.z - z));
  }
  return worst;
}
Object.assign(window, { __P__: { show, pick, rig, layers, stage, renderer, QUALITY, sim: () => sim, first: show(num('t', -1)) } });
if (q.has('play')) {
  const t0 = performance.now(), from = num('t', 0); let prev = t0;
  const loop = (now: number) => { requestAnimationFrame(loop); show(from + (now - t0) / 1000, (now - prev) / 1000); prev = now; };
  requestAnimationFrame(loop);
}
