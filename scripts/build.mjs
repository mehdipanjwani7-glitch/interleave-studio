import { mkdir, cp, writeFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
await mkdir(root + 'docs/lib', { recursive: true });
await cp(root + 'web', root + 'docs', { recursive: true });
for (const file of ['engine.mjs', 'scenarios.mjs', 'report.mjs']) await cp(root + 'src/' + file, root + 'docs/lib/' + file);
await writeFile(root + 'docs/.nojekyll', '');
for (const file of ['engine.mjs', 'scenarios.mjs']) {
  if (await readFile(root + 'src/' + file, 'utf8') !== await readFile(root + 'docs/lib/' + file, 'utf8')) throw new Error('Build mismatch');
}
await mkdir(root + 'docs/examples', { recursive: true });
await cp(root + 'media/checkout-report.html', root + 'docs/examples/checkout-report.html');
await cp(root + 'media/hero.svg', root + 'docs/hero.svg');
console.log('Built the static, dependency-free demo in docs/.');
