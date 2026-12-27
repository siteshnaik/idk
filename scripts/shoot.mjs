// Screenshots of chosen moments. node scripts/shoot.mjs <baseUrl> <outDir> "name|WxH|query" ...
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
const [base, out, ...shots] = process.argv.slice(2);
const cloud = '/opt/pw-browsers/chromium';
export const launch = (extra = []) => chromium.launch({
  executablePath: existsSync(cloud) ? cloud : undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...extra],
});
if (process.argv[1]?.endsWith('shoot.mjs') && shots.length) {
  mkdirSync(out, { recursive: true });
  const b = await launch();
  await Promise.all([0, 1].map(async (lane) => {
    for (const shot of shots.filter((_, i) => i % 2 === lane)) {
      const [name, size, query] = shot.split('|'), [width, height] = size.split('x').map(Number);
      const p = await b.newPage({ viewport: { width, height } }), errors = [];
      p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') if (!/ReadPixels/.test(m.text())) errors.push(m.text().slice(0, 300)); });
      p.on('pageerror', (e) => errors.push(String(e).slice(0, 600)));
      try {
        await p.goto(`${base}/?test=1&${query}`);
        await p.waitForFunction('window.__SUN__?.ready', null, { timeout: 50000 });
        console.log(name, await p.evaluate('JSON.stringify({phase:__SUN__.state.phase,b:__SUN__.state.buildings.length,...__SUN__.cost})'), errors.join(' ; '));
        await p.waitForTimeout(2500);
        await p.screenshot({ path: `${out}/${name}.png` });
      } catch (e) { console.log(name, 'FAILED', String(e).slice(0, 200), errors.join(' ; ')); }
      await p.close();
    }
  }));
  await b.close();
}
