import { mkdir, cp, writeFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
await mkdir(root + 'docs/lib', { recursive: true });
await cp(root + 'web', root + 'docs', { recursive: true });
for (const file of ['engine.mjs', 'scenarios.mjs', 'report.mjs']) await cp(root + 'src/' + file, root + 'docs/lib/' + file);
await writeFile(root + 'docs/.nojekyll', '');
await writeFile(root + 'docs/robots.txt','User-agent: *\nAllow: /\nSitemap: https://mehdipanjwani7-glitch.github.io/interleave-studio/sitemap.xml\n');
await writeFile(root + 'docs/sitemap.xml','<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://mehdipanjwani7-glitch.github.io/interleave-studio/</loc></url></urlset>\n');
for (const file of ['engine.mjs', 'scenarios.mjs']) {
  if (await readFile(root + 'src/' + file, 'utf8') !== await readFile(root + 'docs/lib/' + file, 'utf8')) throw new Error('Build mismatch');
}
await mkdir(root + 'docs/examples', { recursive: true });
await cp(root + 'media/checkout-report.html', root + 'docs/examples/checkout-report.html');
await cp(root + 'media/hero.svg', root + 'docs/hero.svg');
console.log('Built the static, dependency-free demo in docs/.');
