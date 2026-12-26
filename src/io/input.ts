import type { InputDriver, LightInput, V2 } from '../shared/contracts';
import { TICK_DT, TICK_HZ } from '../shared/constants';

/** The sun sits this far above a finger so the hand never hides it. */
export const TOUCH_LIFT_PX = 48;
export const KEY_SPEED = 22;
/** Holding Shift outruns the villagers, so panic is reachable without a pointer. */
export const KEY_RUN = 2.4;
/** Seconds a sun stays up after the finger lifts, before the simulation fades it. */
const TOUCH_SET = 3;
const MOUSE_SET = 0.5;
const REACH = 46;
/** Moving the sun further than this in one go is a new sunrise, not a sprint. */
const JUMP = 6;
const JUMP_TICKS = 5;
/** Pointer travel needed to take the sun back from the keyboard. */
const TAKEOVER_PX = 4;

const KEYS: Record<string, readonly [number, number]> = {
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
};

/** Mouse, finger or keys as one sun. World positions are resolved per tick, so the sun stays under a still cursor while the camera moves. */
export function createInput(canvas: HTMLCanvasElement, toWorld: (ndcX: number, ndcY: number) => V2): InputDriver {
  const abort = new AbortController();
  const on = { signal: abort.signal }, active = { signal: abort.signal, passive: false };
  let mode: LightInput['source'] = 'none';
  let px = 0, py = 0, lit = false, setTicks = 0, gap = 0;
  let finger = -1, ax = 0, ay = 0, shift = false;
  const pos: V2 = { x: 0, z: 0 }, vel: V2 = { x: 0, z: 0 };
  const down = new Set<string>();

  const reach = (x: number, z: number) => {
    const k = Math.min(1, REACH / (Math.hypot(x, z) || 1));
    pos.x = x * k; pos.z = z * k;
  };
  const resolve = (lift: number): boolean => {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const p = toWorld(((px - r.left) / r.width) * 2 - 1, 1 - ((py - lift - r.top) / r.height) * 2);
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) return false;
    reach(p.x, p.z);
    return true;
  };
  /** Moves a lit sun to a new hand. A long way off, it dips for a moment instead of racing across the sky. */
  const take = (next: 'mouse' | 'touch', lift: number) => {
    const ox = pos.x, oz = pos.z, was = lit;
    mode = next; lit = true; setTicks = 0;
    if (resolve(lift) && was && Math.hypot(pos.x - ox, pos.z - oz) > JUMP) gap = JUMP_TICKS;
  };
  const release = (seconds: number) => { if (lit && setTicks === 0) setTicks = Math.round(seconds * TICK_HZ); };

  const hover = (e: PointerEvent) => {
    if (e.pointerType === 'touch') {
      if (e.pointerId === finger) { px = e.clientX; py = e.clientY; }
      return;
    }
    if (mode === 'keys') {
      if (down.size || Math.hypot(e.clientX - ax, e.clientY - ay) < TAKEOVER_PX) return;
    }
    ax = px = e.clientX; ay = py = e.clientY;
    if (mode !== 'mouse' || !lit || setTicks) take('mouse', 0);
  };
  window.addEventListener('pointermove', hover, on);
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return hover(e);
    if (finger !== -1) return;
    finger = e.pointerId; px = e.clientX; py = e.clientY;
    try { canvas.setPointerCapture(finger); } catch { /* the pointer has already gone */ }
    take('touch', TOUCH_LIFT_PX);
  }, on);
  const lift = (e: PointerEvent) => {
    if (e.pointerId !== finger) return;
    finger = -1;
    if (mode === 'touch') release(TOUCH_SET);
  };
  window.addEventListener('pointerup', lift, on);
  window.addEventListener('pointercancel', lift, on);
  document.documentElement.addEventListener('pointerleave', (e) => {
    if (e.pointerType !== 'touch' && mode === 'mouse') release(MOUSE_SET);
  }, on);

  // touch-action covers most browsers; iOS Safari still needs these to keep the page still.
  const hold = (e: Event) => { if (e.cancelable) e.preventDefault(); };
  canvas.style.touchAction = 'none';
  for (const type of ['touchstart', 'touchmove', 'contextmenu', 'gesturestart', 'wheel']) canvas.addEventListener(type, hold, active);
  document.addEventListener('gesturestart', hold, active);

  window.addEventListener('keydown', (e) => {
    shift = e.shiftKey;
    if (!KEYS[e.code] || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    const t = e.target;
    if (t instanceof Element && t.closest('input,textarea,select,[contenteditable]')) return;
    if (document.querySelector('dialog[open]')) return;
    e.preventDefault();
    down.add(e.code);
    mode = 'keys'; lit = true; setTicks = 0;
  }, active);
  window.addEventListener('keyup', (e) => { shift = e.shiftKey; down.delete(e.code); }, on);
  const letGo = () => {
    down.clear(); shift = false; finger = -1;
    if (mode === 'touch') release(TOUCH_SET);
  };
  window.addEventListener('blur', letGo, on);
  document.addEventListener('visibilitychange', () => { if (document.hidden) letGo(); }, on);

  return {
    sample() {
      let x = 0, z = 0;
      for (const code of down) { x += KEYS[code][0]; z += KEYS[code][1]; }
      const len = Math.hypot(x, z), speed = len ? (KEY_SPEED * (shift ? KEY_RUN : 1)) / len : 0;
      vel.x += (x * speed - vel.x) * 0.35; vel.z += (z * speed - vel.z) * 0.35;
      if (mode === 'keys') {
        if (!len && Math.hypot(vel.x, vel.z) < 0.05) vel.x = vel.z = 0;
        reach(pos.x + vel.x * TICK_DT, pos.z + vel.z * TICK_DT);
      } else {
        vel.x = vel.z = 0;
        // A lifted finger leaves its sun where it was, even if the camera moves on.
        if (lit && !setTicks) resolve(mode === 'touch' ? TOUCH_LIFT_PX : 0);
      }
      if (setTicks > 0 && --setTicks === 0) lit = false;
      const dip = gap > 0;
      if (dip) gap--;
      return { x: pos.x, z: pos.z, on: lit && !dip, source: mode };
    },
    dispose() { abort.abort(); down.clear(); },
  };
}
