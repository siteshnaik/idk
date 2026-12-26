// One camera, three places to be: with them, beside the first lantern, and straight above everything.
import { PerspectiveCamera, Vector3 } from 'three';
import type { CameraRig, Emblem, Frame, V2 } from '../shared/contracts';
import { PHASE_AT } from '../shared/constants';
import { secondsInPhase, sinceLight, smooth, ground } from './avenues';

interface Pose { x: number; y: number; z: number; dist: number; elev: number; yaw: number }
const RAD = Math.PI / 180, mix = (a: number, b: number, t: number) => a + (b - a) * t;
const blend = (a: Pose, b: Pose, t: number): Pose => t <= 0 ? a : t >= 1 ? b : ({
  x: mix(a.x, b.x, t), y: mix(a.y, b.y, t), z: mix(a.z, b.z, t), elev: mix(a.elev, b.elev, t), yaw: mix(a.yaw, b.yaw, t),
  dist: Math.exp(mix(Math.log(a.dist), Math.log(b.dist), t)) });
/** Slow away, slow to arrive, no visible corner at either end. */
const swell = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * t * (t * (6 * t - 15) + 10); };

export const RISE_SECONDS = 13;
const RETURN_HOLD = 3;
/** Reduced motion swaps cameras behind a short dip to night; this is its darkness, 0..1. */
export function veilAt(f: Frame): number {
  if (!f.reduced) return 0;
  const s = f.state, t = sinceLight(s, f.time), dip = (c: number, now: number) => Math.max(0, 1 - Math.abs(now - c) / 0.75);
  let v = Math.max(dip(PHASE_AT.lanterns - 1, t), dip(PHASE_AT.rise + 0.75, t));
  if (s.phase === 'after') v = Math.max(v, dip(0.75, secondsInPhase(s, f.time)));
  if (s.monument && s.visit > 1) v = Math.max(v, dip(RETURN_HOLD, t));
  return smooth(v);
}

export function createCameraRig(seed: number): CameraRig {
  const camera = new PerspectiveCamera(28, 1.6, 4, 900), g = ground(seed);
  let aspect = 1.6, tall = 0, lastTime = NaN, fx = 0, fz = 0, bounds: number[] = [0, 0, 30, 30], fitted: Emblem | null = null;
  let rose = 0, afterFrom = 1, wasAfter = false, shown: Pose | null = null, skipFrom: Pose | null = null;
  const near = new Vector3(), dir = new Vector3();

  function fit(e: Emblem) {
    if (e === fitted) return;
    fitted = e;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const s of e.strokes) for (let i = 0; i < s.length; i += 2) {
      x0 = Math.min(x0, s[i]); x1 = Math.max(x1, s[i]); z0 = Math.min(z0, s[i + 1]); z1 = Math.max(z1, s[i + 1]);
    }
    if (x1 >= x0) bounds = [(x0 + x1) / 2, (z0 + z1) / 2, (x1 - x0) / 2 + 1.5, (z1 - z0) / 2 + 1.5];
  }
  function play(f: Frame, t: number): Pose {
    const s = f.state, w = 2 * Math.PI / 40 * f.time;
    // Stay close while they are few and the visitor is still; step back as the light travels.
    const z = Math.min(smooth(s.stats.travelled, 4, 130), smooth(t, 5, 34));
    const follow = mix(mix(0.42, 0.45, tall), mix(0.12, 0.36, tall), z);
    return {
      x: fx * follow, y: 1.5, z: fz * follow + mix(0, 1.5, z),
      dist: mix(mix(54, 68, tall), mix(152, 204, tall), z), elev: mix(mix(34, 40, tall), mix(42, 50, tall), z) * RAD,
      yaw: (-4 + (f.reduced ? 0 : 1.5 * Math.sin(w))) * RAD,
    };
  }
  function pose(f: Frame): Pose {
    const s = f.state, t = sinceLight(s, f.time);
    let p = play(f, t);
    if (s.monument && s.visit > 1 && s.phase !== 'after') {
      // Dawn waits for the visitor, so the stone holds the frame until they arrive and a little longer.
      const k = f.reduced ? (t < RETURN_HOLD ? 0 : 1) : swell((t - RETURN_HOLD) / 7);
      const drift = f.reduced ? 0 : Math.max(0, t) * 0.5;
      p = blend({ x: 0, y: g.at(0, 0) + 5.4, z: 0, dist: mix(54, 82, tall), elev: 17 * RAD, yaw: (-9 + drift) * RAD }, p, k);
    }
    const e = s.emblem;
    if (!e || t < PHASE_AT.lanterns - 6) { rose = 0; wasAfter = false; return p; }
    fit(e);
    const first = e.strokes[0], ax = first ? first[0] : 0, az = first ? first[1] : 0;
    const beside: Pose = { x: ax, y: g.at(ax, az) + 1.1, z: az, dist: mix(29, 34, tall), elev: 34 * RAD, yaw: -4 * RAD };
    const [cx, cz, hw, hd] = bounds, tan = Math.tan(camera.fov * RAD / 2);
    const dist = Math.max(hw / (tan * aspect * 0.86), hd / (tan * 0.78), 74) + 3;
    const above: Pose = { x: cx, y: 1, z: cz + dist * tan * 0.035, dist, elev: 88 * RAD, yaw: 4 * RAD };
    if (s.phase === 'after') {
      const q = secondsInPhase(s, f.time);
      if (!wasAfter) { wasAfter = true; afterFrom = q < 0.2 && !Number.isNaN(lastTime) ? rose : 1; }
      const back = f.reduced ? (q < 0.75 ? 1 : 0) : 1 - swell(q / 7);
      return blend(p, above, afterFrom * back);
    }
    wasAfter = false;
    if (f.reduced) {
      rose = t < PHASE_AT.rise + 0.75 ? 0 : 1;
      return t < PHASE_AT.lanterns - 1 ? p : rose ? above : beside;
    }
    if (s.phase === 'hold') {
      // Skipped here from below: glide up rather than cut.
      const q = secondsInPhase(s, f.time);
      if (rose < 0.98 && shown && q < 0.3) skipFrom = shown;
      rose = 1;
      return skipFrom ? blend(skipFrom, above, swell(q / 3)) : above;
    }
    skipFrom = null;
    p = blend(p, beside, swell((t - PHASE_AT.lanterns + 6) / 9));
    rose = swell((t - PHASE_AT.rise) / RISE_SECONDS);
    const q = blend(p, above, rose);
    // Turn finishes before the climb does, so the drawing never spins once it can be read.
    q.yaw = mix(p.yaw, above.yaw, swell((t - PHASE_AT.rise) / 8));
    return q;
  }
  return {
    camera,
    resize(w, h) {
      aspect = Math.max(0.2, w / Math.max(1, h));
      tall = smooth(1.25 - aspect, 0, 0.65);
      camera.aspect = aspect; camera.fov = mix(28, 36, tall); camera.updateProjectionMatrix();
    },
    update(f) {
      // The light can leap; the camera should not. A jump in time (or the first frame) lands exactly.
      const gap = f.time - lastTime, k = gap >= 0 && gap < 0.5 ? 1 - Math.exp(-gap / 0.8) : 1;
      fx += (f.light.x - fx) * k; fz += (f.light.z - fz) * k;
      if (k === 1) { shown = skipFrom = null; wasAfter = false; }
      const p = pose(f), c = Math.cos(p.elev) * p.dist;
      lastTime = f.time; shown = p;
      camera.position.set(p.x + Math.sin(p.yaw) * c, p.y + Math.sin(p.elev) * p.dist, p.z + Math.cos(p.yaw) * c);
      camera.up.set(0, 1, 0); camera.lookAt(p.x, p.y, p.z);
      camera.near = Math.max(1, p.dist * 0.25); camera.far = p.dist + 400;
      camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
    },
    toWorld(nx, ny): V2 {
      near.setFromMatrixPosition(camera.matrixWorld);
      dir.set(nx, ny, 0.5).unproject(camera).sub(near);
      if (dir.y > -1e-4 * dir.length()) dir.y = -1e-4 * dir.length();
      // Meet the hills, not only the sea, so the light sits under the pointer.
      let y = 0, x = 0, z = 0;
      for (let i = 0; i < 6; i++) {
        const m = (y - near.y) / dir.y;
        x = near.x + dir.x * m; z = near.z + dir.z * m;
        y = mix(y, Math.max(0, Math.abs(x) < 60 && Math.abs(z) < 60 ? g.at(x, z) : 0), 0.8);
      }
      return { x, z };
    },
  };
}
