import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

await Promise.all([
  esbuild.build({
    entryPoints: [path.join(rootDir, 'src/main/index.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: path.join(rootDir, 'dist-electron/main.cjs'),
    external: ['electron', 'node:sqlite'],
    sourcemap: true,
    alias: {
      '@shared': path.join(rootDir, 'src/shared'),
      '@main': path.join(rootDir, 'src/main'),
    },
  }),
  esbuild.build({
    entryPoints: [path.join(rootDir, 'src/preload/index.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: path.join(rootDir, 'dist-electron/preload.cjs'),
    external: ['electron'],
    sourcemap: true,
    alias: {
      '@shared': path.join(rootDir, 'src/shared'),
    },
  }),
]);

console.log('[build-electron] Built main.cjs and preload.cjs successfully.');
