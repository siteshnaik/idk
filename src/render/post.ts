import {
  ACESFilmicToneMapping, HalfFloatType, LinearFilter, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector2, Vector3, WebGLRenderTarget,
  type PerspectiveCamera, type WebGLRenderer,
} from 'three';
import type { Frame, Quality } from '../shared/contracts';
import { POOL_HEIGHT } from './lighting';

const VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const pass = (fragmentShader: string, uniforms: Record<string, { value: unknown }>, toneMapped = false) => new ShaderMaterial({ vertexShader: VS, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped });

/** Blur radius grows away from a horizontal band, like a tilted lens over a model village. */
const LENS = /* glsl */`
uniform float uFocus; uniform float uTilt; uniform vec2 uPx; varying vec2 vUv;
float radiusAt(float y){ float d = abs(y - uFocus); return uTilt * smoothstep(0.17, 0.72, d); }
vec3 smear(sampler2D t, vec2 dir){
  float r = radiusAt(vUv.y); vec3 c = texture2D(t, vUv).rgb; if (r < 0.35) return c; float w = 1.0;
  for (int i = 1; i <= 6; i++) { float k = float(i) / 6.0, g = exp(-k * k * 2.2); vec2 o = dir * uPx * r * k; c += (min(texture2D(t, vUv + o).rgb, vec3(6.0)) + min(texture2D(t, vUv - o).rgb, vec3(6.0))) * g; w += 2.0 * g; }
  return c / w;
}`;

export function createPost(renderer: WebGLRenderer, quality: Quality) {
  let on = quality.post, w = 1, h = 1;
  const rt = (samples = 0, depth = false) => new WebGLRenderTarget(1, 1, { type: HalfFloatType, magFilter: LinearFilter, minFilter: LinearFilter, depthBuffer: depth, samples, generateMipmaps: false });
  const scene = rt(4, true), lens = rt(), b1 = rt(), b2 = rt();
  const uFocus = { value: 0.5 }, uTilt = { value: 0 }, uPx = { value: new Vector2() }, uHalfPx = { value: new Vector2() }, uNight = { value: 0 }, uAspect = { value: 1 };
  const smear = pass(`${LENS} uniform sampler2D tScene; void main(){ gl_FragColor = vec4(smear(tScene, vec2(1.0, 0.0)), 1.0); }`, { tScene: { value: scene.texture }, uFocus, uTilt, uPx });
  const bright = pass(`uniform sampler2D tScene; uniform vec2 uHalfPx; varying vec2 vUv;
    void main(){ vec3 c = vec3(0.0); for (int i = 0; i < 4; i++) { vec2 o = vec2(i < 2 ? -0.5 : 0.5, (i == 0 || i == 2) ? -0.5 : 0.5); c += min(texture2D(tScene, vUv + o * uHalfPx).rgb, vec3(5.0)); }
      c *= 0.25; float l = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(c * smoothstep(0.75, 1.9, l), 1.0); }`, { tScene: { value: scene.texture }, uHalfPx });
  const uDir = { value: new Vector2() }, tBlur = { value: b1.texture };
  const blur = pass(`uniform sampler2D tBlur; uniform vec2 uDir; varying vec2 vUv;
    void main(){ vec3 c = texture2D(tBlur, vUv).rgb * 0.16; float w = 0.16; for (int i = 1; i <= 7; i++) { float k = float(i), g = 0.16 * exp(-k * k / 17.0); c += (texture2D(tBlur, vUv + uDir * k).rgb + texture2D(tBlur, vUv - uDir * k).rgb) * g; w += 2.0 * g; } gl_FragColor = vec4(c / w, 1.0); }`, { tBlur, uDir });
  const final = pass(`${LENS} uniform sampler2D tLens; uniform sampler2D tBloom; uniform float uNight; uniform float uAspect;
    float h21(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    void main(){
      vec3 c = smear(tLens, vec2(0.0, 1.0)); c += texture2D(tBloom, vUv).rgb * 0.5;
      vec2 v = (vUv - 0.5) * vec2(min(uAspect, 1.25), 1.0); c *= 1.0 - 0.30 * smoothstep(0.28, 0.85, length(v)) ;
      gl_FragColor = vec4(c, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor.rgb += (h21(gl_FragCoord.xy) - 0.5) / 200.0;
    }`, { tLens: { value: lens.texture }, tBloom: { value: b1.texture }, uFocus, uTilt, uPx, uNight, uAspect }, true);
  const quad = new Mesh(new PlaneGeometry(2, 2), smear), qs = new Scene(), cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1), p = new Vector3(), dir = new Vector3(); quad.frustumCulled = false; qs.add(quad);
  const draw = (m: ShaderMaterial, to: WebGLRenderTarget | null) => { quad.material = m; renderer.setRenderTarget(to); renderer.render(qs, cam); };

  const size = () => {
    const full = on ? 1 : 0, W = Math.max(1, w * full), H = Math.max(1, h * full), qw = Math.max(1, W >> 2), qh = Math.max(1, H >> 2);
    scene.setSize(W, H); lens.setSize(W, H); b1.setSize(qw, qh); b2.setSize(qw, qh); uPx.value.set(1 / W, 1 / H); uHalfPx.value.set(2 / W, 2 / H); uAspect.value = W / H;
  };
  renderer.toneMapping = ACESFilmicToneMapping; renderer.toneMappingExposure = 1;
  return {
    resize(pw: number, ph: number) { w = Math.floor(pw); h = Math.floor(ph); size(); },
    setQuality(q: Quality) { on = q.post; size(); },
    render(world: Scene, camera: PerspectiveCamera, f: Frame, reveal: number) {
      if (!on) { renderer.setRenderTarget(null); renderer.render(world, camera); return; }
      camera.updateMatrixWorld(); p.set(f.light.x, POOL_HEIGHT, f.light.z).project(camera); camera.getWorldDirection(dir);
      // From straight above everything is the same distance away, so the lens relaxes.
      const flat = Math.min(1, Math.max(0, (-dir.y - 0.8) / 0.19)), y = Math.min(0.75, Math.max(0.25, p.y * 0.5 + 0.5));
      uFocus.value = 0.5 + (y - 0.5) * 0.55 * f.light.intensity; uTilt.value = h * 0.0125 * (1 - flat * 0.85) * (1 - reveal * 0.3);
      renderer.setRenderTarget(scene); renderer.render(world, camera);
      draw(smear, lens); draw(bright, b1);
      const bw = b1.width, bh = b1.height;
      for (const s of [1, 2.2]) { tBlur.value = b1.texture; uDir.value.set(s / bw, 0); draw(blur, b2); tBlur.value = b2.texture; uDir.value.set(0, s / bh); draw(blur, b1); }
      draw(final, null);
    },
    dispose() { for (const x of [scene, lens, b1, b2, smear, bright, blur, final, quad.geometry]) x.dispose(); },
  };
}
