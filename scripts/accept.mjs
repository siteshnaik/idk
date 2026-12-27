// Plays the built site the way visitors do. node scripts/accept.mjs <baseUrl> [outDir]
// Real time, about four minutes: the story itself lasts three.
import { launch } from './shoot.mjs';
import { mkdirSync } from 'node:fs';
const base = process.argv[2], out = process.argv[3] ?? 'test-results';
mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, more = '') => { if (!ok) failed++; console.log(ok ? 'PASS' : 'FAIL', name, more); };
const watch = (p) => { const bad = []; p.on('pageerror', (e) => bad.push(String(e).slice(0, 300)));
  p.on('console', (m) => { if (m.type() === 'error') bad.push(m.text().slice(0, 300)); });
  p.on('request', (r) => { const u = r.url(); if (!u.startsWith(base) && !/^(data|blob):/.test(u)) bad.push('external ' + u); }); return bad; };
const phase = (p) => p.evaluate('__SUN__.state.phase');
const reach = (p, name, ms) => p.waitForFunction(`__SUN__.state.phase==='${name}'`, null, { timeout: ms }).then(() => true, () => false);
const size = { width: 640, height: 420 };

const b = await launch();
async function visitor() {
  const c = await b.newContext({ viewport: size, acceptDownloads: true }), p = await c.newPage(), bad = watch(p);
  await p.addInitScript(() => { const A = window.AudioContext; window.__audio = 0; window.AudioContext = class extends A { constructor(o) { super(o); window.__audio++; } }; });
  await p.goto(`${base}/?tier=low`); await p.waitForFunction('window.__SUN__?.ready');
  await p.waitForTimeout(1500);
  check('waits in the dark for the visitor', await phase(p) === 'dawn');
  await p.mouse.move(320, 200); await p.mouse.move(330, 210);
  check('first movement is first light', await reach(p, 'living', 5000));
  check('no audio before a tap', await p.evaluate('__audio') === 0);
  await p.keyboard.press('m'); await p.waitForTimeout(1800);
  check('sound turns on', /Sound on/.test(await p.innerText('.sun-sound')), await p.innerText('.sun-sound'));
  const t0 = Date.now(), lines = new Set();
  while (await phase(p) !== 'lanterns' && Date.now() - t0 < 210000) {
    const s = (Date.now() - t0) / 1000;
    await p.mouse.move(320 + Math.cos(s * 0.25) * (40 + s * 0.7), 200 + Math.sin(s * 0.5) * (30 + s * 0.4));
    const l = await p.innerText('.sun-line').catch(() => ''); if (l) lines.add(l);
    await p.waitForTimeout(120);
  }
  check('story reaches the lanterns', await phase(p) === 'lanterns', `${Math.round((Date.now() - t0) / 1000)}s`);
  console.log('     chronicle:', [...lines].join(' | '));
  check('drawing is held', await reach(p, 'hold', 60000));
  await p.waitForSelector('.sun-end:not(.is-hidden)', { timeout: 15000 }).catch(() => {});
  await p.screenshot({ path: `${out}/live-hold.png` });
  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }).catch(() => null), p.getByText('Save the drawing').click()]);
  check('drawing downloads', !!d); if (d) await d.saveAs(`${out}/drawing.png`);
  check('buttons do not end the drawing', await phase(p) === 'hold');
  await p.getByText('Keep shining').click();
  check('keep shining returns to play', await reach(p, 'after', 5000));
  await p.waitForTimeout(1500); await p.getByText('Your drawing').click(); await p.waitForSelector('.sun-end:not(.is-hidden)', { timeout: 8000 }).catch(() => {});
  check('the choices can come back', await p.getByText('Begin a new island').isVisible());
  await p.waitForTimeout(1500);
  const seed = await p.evaluate('__SUN__.state.seed');
  await p.evaluate(() => dispatchEvent(new Event('pagehide')));
  // A day passes.
  await p.evaluate(() => { const k = 'sun.island', s = JSON.parse(localStorage.getItem(k)); s.savedAt -= 86400000; window.__late = JSON.stringify(s); });
  const late = await p.evaluate('__late'), q = await c.newPage(), bad2 = watch(q);
  await p.close();
  await q.addInitScript((s) => { if (!sessionStorage.getItem('once')) { localStorage.setItem('sun.island', s); sessionStorage.setItem('once', '1'); } }, late);
  await q.goto(`${base}/?tier=low`); await q.waitForFunction('window.__SUN__?.ready');
  const r = await q.evaluate('({seed:__SUN__.state.seed,visit:__SUN__.state.visit,years:Math.round(__SUN__.state.years),stone:!!__SUN__.state.monument})');
  check('the island remembers after a day', r.seed === seed && r.visit === 2 && r.years === 24 && r.stone, JSON.stringify(r));
  await q.waitForTimeout(1500); await q.screenshot({ path: `${out}/live-return.png` });
  check('no errors or outside requests', !bad.length && !bad2.length, [...bad, ...bad2].join(' ; '));
  await c.close();
}
async function keyboard() {
  const c = await b.newContext({ viewport: size, reducedMotion: 'reduce' }), p = await c.newPage(), bad = watch(p);
  await p.goto(`${base}/?tier=low`); await p.waitForFunction('window.__SUN__?.ready');
  await p.keyboard.down('ArrowRight'); await p.waitForTimeout(700); await p.keyboard.up('ArrowRight');
  check('arrow keys bring the light', await phase(p) !== 'dawn');
  const keys = ['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'], t0 = Date.now();
  for (let i = 0; await phase(p) !== 'lanterns' && Date.now() - t0 < 210000; i++) { const k = keys[i % 4]; await p.keyboard.down(k); await p.waitForTimeout(900 + (i % 5) * 200); await p.keyboard.up(k); }
  check('keys alone reach the reveal', await phase(p) === 'lanterns');
  await p.keyboard.press('Escape');
  check('Escape skips to the drawing', await reach(p, 'hold', 5000));
  await p.waitForSelector('.sun-end:not(.is-hidden)', { timeout: 20000 }).catch(() => {});
  await p.getByText('Begin a new island').click();
  await p.screenshot({ path: `${out}/live-ask.png` });
  const seed = await p.evaluate('__SUN__.state.seed');
  await p.getByRole('button', { name: 'Begin again' }).click(); await p.waitForTimeout(3000);
  check('a new island begins', await phase(p) === 'dawn' && await p.evaluate('__SUN__.state.seed') !== seed && await p.locator('canvas').count() === 1);
  check('keyboard run has no errors', !bad.length, bad.join(' ; '));
  await c.close();
}
async function trouble() {
  for (const [name, init] of [
    ['corrupt save', () => localStorage.setItem('sun.island', '{"v":1,"seed":"x","buildings":[[1]],"growth":5')],
    ['wrong shapes', () => localStorage.setItem('sun.island', JSON.stringify({ v: 1, seed: 3, savedAt: 1, visit: 'a', buildings: [[9, 1e9]], growth: 'zz', emblem: { kind: 'drawn', strokes: [[1]] } }))],
    ['blocked storage', () => Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } })],
    ['no WebGL2', () => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/.test(t) ? null : g.call(this, t, ...a); }; }],
  ]) {
    const c = await b.newContext({ viewport: size }), p = await c.newPage(), bad = [];
    p.on('pageerror', (e) => bad.push(String(e).slice(0, 300)));
    await p.addInitScript(init); await p.goto(`${base}/?tier=low`); await p.waitForTimeout(2500);
    await p.mouse.move(300, 200); await p.mouse.move(320, 220); await p.waitForTimeout(2500);
    const title = await p.locator('.sun-title.is-hidden').count();
    check(`${name}: still playable`, !bad.length && title === 1, bad.join(' ; '));
    if (name === 'no WebGL2') await p.screenshot({ path: `${out}/live-fallback.png` });
    await c.close();
  }
  const c = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), p = await c.newPage(), bad = watch(p);
  await p.goto(`${base}/?tier=low`); await p.waitForFunction('window.__SUN__?.ready');
  const cdp = await c.newCDPSession(p), touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', 200, 400); for (let i = 0; i < 12; i++) { await touch('touchMove', 200 + i * 6, 400 - i * 8); await p.waitForTimeout(100); }
  const lit = await p.evaluate('__SUN__.state.light.intensity'); await touch('touchEnd');
  check('a finger is the sun', await phase(p) === 'living' && lit > 0.3, `light ${lit.toFixed(2)}`);
  await p.waitForTimeout(6500);
  check('lifting the finger sets it', await p.evaluate('__SUN__.state.light.intensity') < 0.15);
  check('phone run has no errors', !bad.length && await p.evaluate('scrollY===0 && document.documentElement.scrollWidth<=innerWidth'), bad.join(' ; '));
  await c.close();
}
const go = (f) => f().catch((e) => check(f.name, false, String(e).slice(0, 400)));
await go(trouble);
await Promise.all([go(visitor), go(keyboard)]);
await b.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
