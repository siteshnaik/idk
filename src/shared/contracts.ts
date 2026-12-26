// Frozen contracts shared by every module. See docs/PLAN.md.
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
