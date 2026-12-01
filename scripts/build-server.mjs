import { build } from 'esbuild';
import { cp, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';

await build({
  entryPoints: ['src/server/hosted.ts'],
  outfile: 'dist/server/index.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  external: ['vite', 'sharp'],
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
});
// sharp 的原生模块和平台可选包不能内联进 JavaScript。
const copied = new Set();
async function copyDependency(name, from) {
  const require = createRequire(from);
  let manifest;
  try {
    manifest = require.resolve(name + '/package.json');
  } catch {
    let directory = path.dirname(require.resolve(name));
    for (;;) {
      try {
        const candidate = path.join(directory, 'package.json');
        if (JSON.parse(await readFile(candidate, 'utf8')).name === name) {
          manifest = candidate;
          break;
        }
      } catch {}
      const parent = path.dirname(directory);
      if (parent === directory) throw Error('Cannot locate dependency: ' + name);
      directory = parent;
    }
  }
  if (copied.has(manifest)) return;
  copied.add(manifest);
  const metadata = JSON.parse(await readFile(manifest, 'utf8'));
  const destination = path.join('dist/node_modules', name);
  await mkdir(path.dirname(destination), { recursive: true });
  await cp(path.dirname(manifest), destination, { recursive: true });
  for (const dependency of Object.keys(metadata.dependencies || {}))
    await copyDependency(dependency, manifest);
  for (const dependency of Object.keys(metadata.optionalDependencies || {})) {
    try { require.resolve(dependency); }
    catch { continue; }
    await copyDependency(dependency, manifest);
  }
}
await copyDependency('sharp', path.resolve('package.json'));
await cp('dist/public/index.html', 'dist/public/intro.html');
