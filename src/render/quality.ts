import type { WebGLRenderer } from 'three';
import type { Quality } from '../shared/contracts';

export const QUALITIES: Record<Quality['tier'], Quality> = {
  low: { tier: 'low', dpr: 1, shadow: 1024, grass: 6000, citizens: 400, post: false },
  medium: { tier: 'medium', dpr: 1.5, shadow: 1024, grass: 18000, citizens: 900, post: true },
  high: { tier: 'high', dpr: 2, shadow: 2048, grass: 40000, citizens: 1320, post: true },
};

/** A cautious first guess. The game loop may drop a tier later; it never climbs. */
export function pickQuality(renderer: WebGLRenderer): Quality {
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).toLowerCase();
  const cores = navigator.hardwareConcurrency || 4;
  const coarse = matchMedia('(pointer: coarse)').matches;
  let tier: Quality['tier'] = 'medium';
  if (/swiftshader|llvmpipe|software|basic render/.test(gpu)) tier = 'low';
  else if (coarse) tier = cores >= 6 ? 'medium' : 'low';
  else if (/nvidia|geforce|rtx|radeon (rx|pro)|apple m\d/.test(gpu) && cores >= 8) tier = 'high';
  else if (cores <= 2) tier = 'low';
  const q = QUALITIES[tier];
  return { ...q, dpr: Math.min(q.dpr, window.devicePixelRatio || 1) };
}
