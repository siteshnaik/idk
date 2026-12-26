import { PCFShadowMap, Scene, Vector2, type PerspectiveCamera, type WebGLRenderer } from 'three';
import type { Frame, Layer, LayerContext, Quality, Stage } from '../shared/contracts';
import { TICK_HZ } from '../shared/constants';
import { createBuildings } from './buildings';
import { createGrass } from './grass';
import { createFieldTexture, createGround, createGroundMap, createQuilt } from './ground';
import { createLighting, makeLook } from './lighting';
import { createPost } from './post';
import { createProps } from './props';

/**
 * The whole island. `render` first updates every added layer, then draws.
 * Everything shown is worked out from `f.state` and `f.time`; nothing here remembers events.
 */
export function createStage(renderer: WebGLRenderer, quality: Quality, seed: number): Stage {
  const scene = new Scene(), context: LayerContext = { renderer, quality, seed }, layers: Layer[] = [];
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = PCFShadowMap;
  const look = makeLook(seed), field = createFieldTexture(), map = createGroundMap(), quilt = createQuilt(seed);
  look.uField.value = field.texture; look.uMap.value = map.texture;
  const lighting = createLighting(look, seed, quality), props = createProps(look, seed, quality), ground = createGround(look, seed, lighting.air, quilt, props.woods);
  const grass = createGrass(look, seed, quilt, quality), buildings = createBuildings(look, seed), post = createPost(renderer, quality);
  scene.add(lighting.object, ground.object, grass.object, buildings.object, props.object);
  scene.background = lighting.air.horizon;

  let w = 1, h = 1, dead = false;
  const v = new Vector2();
  const resize = (nw: number, nh: number) => {
    w = Math.max(1, nw); h = Math.max(1, nh);
    renderer.setPixelRatio(Math.min(context.quality.dpr, Math.max(1, globalThis.devicePixelRatio || 1))); renderer.setSize(w, h, false);
    renderer.getDrawingBufferSize(v); post.resize(v.x, v.y);
  };
  return {
    scene, context, fieldTexture: field.texture,
    add(l) { layers.push(l); scene.add(l.object); },
    render(f: Frame, camera: PerspectiveCamera) {
      if (dead) return;
      const s = f.state, tick = Math.min(s.tick + 2, Math.max(s.tick - 2, f.time * TICK_HZ));
      field.update(s.fields); map.update(s, tick); lighting.update(f); buildings.update(s, tick); props.update(s, tick);
      for (const l of layers) l.update(f);
      post.render(scene, camera, f, lighting.air.reveal);
    },
    resize,
    setQuality(q) { context.quality = q; lighting.setQuality(q); grass.setQuality(q); props.setQuality(q); post.setQuality(q); for (const l of layers) l.setQuality(q); resize(w, h); },
    dispose() {
      if (dead) return; dead = true;
      for (const l of layers) { l.dispose(); scene.remove(l.object); } layers.length = 0;
      for (const x of [post, props, buildings, grass, ground, lighting, field.texture, map.texture, look.uPaper.value]) x.dispose();
      scene.background = null; scene.clear();
    },
  };
}
