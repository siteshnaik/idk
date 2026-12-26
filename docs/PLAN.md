# Technical plan

## 0. Decisions
The sim is headless and never imports Three. Rendering is a pure function of `WorldState` and time, so tests can jump to any tick. Buildings are never spliced, and the renderer must not depend on having seen events. Playwright 1.63 and Chromium are already installed: pin `playwright-core@1.63.0`.

## 1. Files and owners
```
LEAD  package.json tsconfig.json vite.config.ts index.html
      src/main.ts src/game.ts        (loop, wiring, URL mode, __SUN__)
      src/shared/{contracts,constants,rng,terrain,fixtures}.ts
      scripts/{shoot,accept}.mjs
A     src/sim/{index,light,growth,settle,path,emblem,mood,reveal,absence}.ts
      tests/sim/*.test.ts
B     src/render/{stage,ground,grass,buildings,props,lighting,post,quality}.ts
      dev/world.html dev/world.ts
C     src/people/{citizens,lanterns,avenues,monument,camera}.ts
      dev/people.html dev/people.ts
D     src/io/{input,script,storage}.ts src/audio/index.ts
      src/ui/{hud,chronicle,fallback}.ts src/style.css
      tests/io/*.test.ts dev/io.html dev/io.ts
```
The lead writes `shared/` first, then freezes it. `fixtures.ts` exports `mockWorld(t,'spiral'|'still'|'scribble',years)`, so B, C and D never wait for A.

## 2. `src/shared/contracts.ts`
Y up, X right, +Z towards the viewer. 1 unit ≈ one stride. Tick 20Hz; fields every 4 ticks. Grid 128×128, 1-unit cells, world −64..64, index `iz*128+ix`, centre `ix-63.5`. Island radius ~48, buildable 42. Radians; `rot=0` faces +Z.

```ts
import type { Object3D, PerspectiveCamera, WebGLRenderer, Scene, Texture } from 'three';
export interface V2 { x:number; z:number }
export interface LightInput extends V2 { on:boolean; source:'mouse'|'touch'|'keys'|'script'|'none' }
export interface Light extends V2 { intensity:number /*0..1*/; speed:number /*u/s*/ }
export interface Building extends V2 {
  id:number;               // = array index
  kind:'tent'|'house'|'granary'|'tower';
  rot:number; size:number /*0.8..1.6*/; floors:number;
  bornTick:number;         // <=0: present at start
  foldTick:number;         // -1, else folds away for an avenue
  ruin:number; seed:number } // 0..1
export interface Stroke {
  pts:Float32Array;        // x,z pairs, 1u apart, capacity 1024 points
  n:number;                // valid points, append-only
  ticks:Int32Array;        // tick each point was laid
  ceremonial:boolean }     // added by citizens, not the visitor
export interface PathState { strokes:Stroke[]; length:number; pen:V2;
  trace:Float32Array; traceN:number; // actual light at 5Hz, x,z pairs
  version:number }
export interface Emblem { kind:'drawn'|'rosette'|'still';
  strokes:Float32Array[]; length:number } // x,z pairs, 0.75u apart, draw order
export type Phase = 'dawn'|'living'|'preparing'|'lanterns'|'rise'|'drawing'|'hold'|'after';
export interface Mood { awe:number; panic:number; dance:number; dark:number; // 0..1
  danceX:number; danceZ:number; danceR:number; danceDir:1|-1;
  walkPhase:number; dancePhase:number } // integrated, never time*speed
export interface Fields { exposure:Float32Array; growth:Float32Array;
  crop:Float32Array; avenueDist:Float32Array; version:number }
export interface WorldState {
  seed:number; tick:number; phase:Phase; phaseTick:number;
  light:Light; fields:Fields; buildings:Building[]; path:PathState;
  emblem:Emblem|null; mood:Mood; population:number;
  visit:number; years:number; monument:Emblem|null; oldRoads:Float32Array[];
  stats:{litSeconds:number; darkSeconds:number; travelled:number;
    circles:number; panics:number; longestLinger:number} }
export type SimEvent = { tick:number } & (
  | {type:'firstLight'} | {type:'building'|'fold'; id:number}
  | {type:'linger'|'dark'; seconds:number} | {type:'panic'; speed:number}
  | {type:'circle'; turns:number; dir:1|-1} | {type:'phase'; phase:Phase}
  | {type:'return'; years:number; absenceMs:number});
export interface Sim { readonly state:WorldState;
  step(i:LightInput):readonly SimEvent[]; // one tick; valid until next step
  skipReveal():void; toSave(nowMs:number):SaveV1; hash():string }
export type CreateSim = (o:{seed:number; save:SaveV1|null; absenceMs:number}) => Sim;

export interface Quality { tier:'low'|'medium'|'high'; dpr:number;
  shadow:0|1024|2048; grass:number; citizens:number; post:boolean }
export interface Frame { state:WorldState; time:number /*sim s*/; dt:number;
  light:Light /*interpolated*/; reduced:boolean }
export interface Layer { object:Object3D; update(f:Frame):void;
  setQuality(q:Quality):void; dispose():void }
export interface LayerContext { renderer:WebGLRenderer; quality:Quality; seed:number }
export type CreateLayer = (c:LayerContext) => Layer;
export interface Stage { scene:Scene; context:LayerContext; fieldTexture:Texture;
  add(l:Layer):void; render(f:Frame,c:PerspectiveCamera):void;
  resize(w:number,h:number):void; setQuality(q:Quality):void; dispose():void }
export interface CameraRig { camera:PerspectiveCamera; update(f:Frame):void;
  resize(w:number,h:number):void; toWorld(ndcX:number,ndcY:number):V2 }
export interface InputDriver { sample(tick:number):LightInput; dispose():void }
export interface AudioEngine { unlock():Promise<void>; setMuted(m:boolean):void;
  update(f:Frame):void; event(e:SimEvent):void; dispose():void }
export interface Hud { update(s:WorldState):void; event(e:SimEvent):void; dispose():void }

export interface SaveV1 { v:1; seed:number; savedAt:number; visit:number; revealed:boolean;
  buildings:[kind:0|1|2|3,x10:number,z10:number,rot100:number,size100:number,
    floors:number,ruin100:number][];  // max 220
  growth:string;                      // 32×32 bytes, base64
  emblem:{kind:Emblem['kind']; strokes:number[][] /*×10*/}|null }
export interface SaveStore { load():SaveV1|null; save(s:SaveV1):boolean; clear():void }
```
Mute is stored under its own key. `terrain.ts` holds pure `heightAt(x,z,seed)`, `isLand` and `softClamp`. `rng.ts` holds mulberry32 and `hash2`. Ban `Math.random`, `Date` and `performance` in `src/sim`.

**URL:** `?test=1&seed=7&t=165&path=spiral|scribble|circle|still|x,z,sec;…&absence=86400&tier=low&reduced=1`. Step `t*20` ticks synchronously, render once, then set `__SUN__.ready`. `__SUN__` also exposes `state`, `hash()` and `advance(sec)`. With `absence`, run a scripted 175s visit first; `t` is then second-visit time.

## 3. Algorithms
**Light.** Raycast to y=0; touch light sits 48px above the finger. Soft clamp beyond r=34: `34+8(1−exp(−(r−34)/8))`. Easing: position τ=0.12s, intensity τ=0.4s. `L=intensity·exp(−d²/98)`.

**Growth** (dt=0.2):
- `E+=dt(0.35L(1−E)−0.012E)`
- `G+=dt(0.25·max(0,E−0.15)(1−G)−0.002(1−L)G)`
- Grass at G>0.05. Crops at E>0.45, G>0.3, avenue distance 3–9.
- Windows and campfires are shader-lit by `1−L`.

**Settlement.** Start with 8 tents. Every 10 ticks, test 48 seeded candidates: land, r<42, G>0.2, avenue distance 2–7, spacing 2.6. Score `0.5G+0.35(1−dist/7)+0.15·neighbours/4`; place the best above 0.35, facing the avenue. Cap 220, six citizens each.

**Avenues.** A "lazy brush" pen trails the light on a string and commits a point per unit, never editing old points.
- New-road allowance: `min(480,80+4t)` units. String radius grows 2.5→9 as use goes 70→100%; at 100% the pen waits. Maximum 12u/s.
- Within 3u of an avenue laid over 12u earlier, with tangent |dot|>0.8, it reuses that road. Beyond 4u it starts a new stroke from the nearest avenue point. Right-angle crossings pass through.
- Points stamp `avenueDist`; buildings in the way fold.
- Show a surveyor at the pen so visitors see roads following them.

**Emblem**, decided at 120s:
- Length <4: eight rays and a ring at the longest-dwell point.
- Length <40 or extent <14: six rotated copies about the island centre, plus spokes and ring.
- Otherwise the path is unchanged and continues to 145s.

Extra strokes are `ceremonial`, built 120–145s with the pen frozen; copy must never call them the visitor's. Finish with Chaikin×2 and 0.75u resampling.

**Citizens.** Instance attributes: home, nearest-avenue point, seed, birth. The vertex shader walks home↔avenue by `walkPhase`, then blends eased offsets: face sun, flee, orbit, lantern slot. Slots come from a 512×1 RGBA32F emblem texture via `texelFetch`. Blob shadows only.

**Mood.** Speed τ=0.4s. Panic above 45u/s, rising 2/s, decaying 0.5/s. Dance needs >1.5 consistent turns in 2.5s at radius 3–16; it suppresses panic and decays 0.3/s.

**Reveal** (seconds since first light, paused when hidden): living to 120, preparing 145, lanterns 153, rise 163, drawing 175, hold until fresh input after 2s, after. Lock input and fade the sun from lanterns through hold. Camera: FOV 30, pitch 48°→88°, fixed azimuth, fitted to the emblem. Draw the real `trace` as a faint hairline, then light avenues in drawing order. Reduced motion crossfades cameras and scales crowd motion to 0.3.

**Absence.** Under 5 minutes: no ageing. Otherwise one real hour = one island year; effects cap at 300, text shows the true number.
- Ruin when `hash<0.65(1−exp(−y/60))`.
- 15% of survivors become towers: `floors=2+min(6,floor(log2(1+y)))`.
- Growth ×`max(0.25,exp(−y/80))`.
- The old emblem becomes faint roads and an upright central monument, even if the visitor left early.
- Future timestamps mean zero absence.
- Save every 10s, on phase changes and on `visibilitychange`.

## 4. Assignments
Only the lead installs packages, edits shared files or commits. Agents report contract problems.

- **A, simulation:** `createSim`. Vitest: identical hashes, all paths to 175s, no NaN, append-only strokes, no standing building on an avenue, catch-up at 0h/1h/24h/1y.
- **B, world:** `createStage`, `pickQuality`. One shadowed SpotLight at sun offset (−10,14,8), dim indigo hemisphere, vertex-coloured geometry, paper grain, tilt-shift. Tests `dev/world.html?t=…` on port 5181 with dark, lit and ruined fixtures.
- **C, people and reveal:** `createCitizens`, `createLanterns`, `createAvenues`, `createMonument`, `createCameraRig`. Tests every phase and emblem kind on port 5182, at 390×844 and 1440×900.
- **D, interaction:** `createInput(canvas,toWorld)`, `createScript`, `createStore`, `createAudio`, `createHud`, `runFallback`. Arrows/WASD 22u/s, M mute, Esc skip. The fallback runs the same sim on Canvas2D. Tests on port 5183, plus storage that throws, is full, truncated or wrongly typed.

**Lead:** wire modules, cap catch-up at 5 ticks per frame, tune the first 10s and the reveal, run acceptance.

## 5. Budgets, risks, acceptance
| Tier | DPR | Shadow | Grass | Citizens | Post | Triangles |
|---|---|---|---|---|---|---|
| low | 1 | 1024 | 6k | 400 | off | 120k |
| medium | 1.5 | 1024 | 18k | 900 | on | 250k |
| high | 2 | 2048 | 40k | 1,320 | on | 400k |

Under 80 draw calls; sim ≤1ms average; JS ≤300KB gzip; save ≤60KB. Drop a tier if frames average >20ms over 90 frames; never raise it. These figures and the tuning constants above are untested starting points.

Risks, ranked:
1. **Drawing unrecognisable:** surveyor and trace hairline; tune allowance first.
2. **Looks like a tech demo:** cut props before lighting or composition.
3. **Integration drift:** frozen contracts, `tsc` at each handoff.
4. **GPU cost:** drop post, then grass, then shadows.
5. **Crowds slide or pop:** drop road walking; keep orbit and lanterns.

Automated acceptance:
- `tsc`, Vitest and build pass; no console errors or external requests.
- The same URL twice gives equal hashes and <0.5% differing pixels.
- Nonblank screenshots at 5, 30, 90, 150, 165s and a 24h return, both viewports.
- At 175s, emblem points are on-screen and brighter than their surroundings for all four named paths.
- Panic and circle scripts change mood; keys alone reach the reveal; reduced motion has no camera travel.
- Corrupt or blocked storage and disabled WebGL2 still give a usable page.
- No AudioContext before a tap; mute works.
- Draw calls and triangles are within budget. Software rendering cannot prove 60fps, so report that as untested.

### Critical Files for Implementation
- /home/user/idk/src/shared/contracts.ts
- /home/user/idk/src/sim/path.ts
- /home/user/idk/src/people/avenues.ts
- /home/user/idk/src/render/stage.ts
- /home/user/idk/src/game.ts

## Lead rulings where the plan and DIRECTION.md differ
- Contracts, grid, tick rate, phase times and algorithms follow this plan. Look, copy, palette, sound and shape language follow DIRECTION.md.
- DIRECTION.md distances assume island radius 10; multiply them by 4.8 (villager height is about 1.05 units, sun radius about 15). Its speeds also scale, but panic uses this plan's 45 u/s.
- Reveal cue: silence for the first second of `lanterns`, then one lantern at the first path point, then drawing order. "We remembered every step." appears in `hold`.
- Ceremonial emblem strokes are allowed only when the visitor barely moved, and copy must say the citizens added them. Otherwise never prettify beyond smoothing.
- The no-input story (empty chair) is optional; do it only after the main story works.
