import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';

await mkdir('dist', { recursive: true });
const assets = ['app.mjs', 'engine.mjs', 'style.css', 'dp-demo.css', 'fonts'];
for (const path of assets) await cp(path, 'dist/' + path, { recursive: true });

// A classic script also runs when the document is opened from disk.
const { outputFiles: [bundle] } = await build({
  entryPoints: ['app.mjs'], bundle: true, format: 'iife', write: false
});
const html = (await readFile('index.html', 'utf8')).replace('./dist/faultline.js', './faultline.js');
const hash = createHash('sha256').update(html).update(bundle.contents);
for (const css of ['style.css', 'dp-demo.css']) hash.update(await readFile(css));
const revision = hash.digest('hex').slice(0, 7);
await writeFile('dist/index.html', html);
await writeFile('dist/faultline.js', bundle.text +
  `document.getElementById('build').textContent = '${revision}';\n`);
console.log('Built dist/index.html', revision);
