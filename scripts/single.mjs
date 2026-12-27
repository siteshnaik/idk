// Packs dist/ into one HTML file that needs no server: node scripts/single.mjs <out.html>
import { readFileSync, writeFileSync } from 'node:fs';
let h = readFileSync('dist/index.html', 'utf8');
const file = (p) => readFileSync(`dist/${p.replace('./', '')}`, 'utf8');
let code = '';
h = h.replace(/\s*<script type="module"[^>]*src="([^"]+)"><\/script>/, (_, p) => { code = file(p).replace(/<\/script/gi, '<\\/script'); return ''; });
h = h.replace(/<link rel="stylesheet"[^>]*href="([^"]+)">/, (_, p) => `<style>${file(p)}</style>`);
h = h.replace('</body>', () => `<script type="module">${code}</script>\n</body>`);
writeFileSync(process.argv[2], h);
