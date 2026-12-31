import esbuild from 'esbuild';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgRoot = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(pkgRoot, 'dist');
const dtsTmpDir = path.join(distDir, '.dts-tmp');
const typesDir = path.join(distDir, 'types');

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });

const shared = {
  bundle: true,
  sourcemap: true,
  target: ['es2020'],
  minify: true,
  absWorkingDir: pkgRoot,
};

await Promise.all([
  esbuild.build({
    ...shared,
    entryPoints: ['src/index.ts'],
    format: 'esm',
    outfile: 'dist/index.js',
  }),
  esbuild.build({
    ...shared,
    entryPoints: ['src/index.ts'],
    format: 'cjs',
    outfile: 'dist/index.cjs',
  }),
]);

execSync('npx tsc -p tsconfig.build.json', { cwd: pkgRoot, stdio: 'inherit' });

const srcTypesDir = path.join(dtsTmpDir, 'src', 'lib', 'pagelock');
const entryDtsPath = path.join(dtsTmpDir, 'packages', 'luma-pdf', 'src', 'index.d.ts');

if (!fs.existsSync(srcTypesDir) || !fs.existsSync(entryDtsPath)) {
  throw new Error('Expected declaration output missing from dist/.dts-tmp');
}

fs.mkdirSync(typesDir, { recursive: true });
for (const file of fs.readdirSync(srcTypesDir)) {
  if (!file.endsWith('.d.ts') || file.endsWith('.test.d.ts')) continue;
  fs.copyFileSync(path.join(srcTypesDir, file), path.join(typesDir, file));
}

const entryDts = fs
  .readFileSync(entryDtsPath, 'utf8')
  .replaceAll('../../../src/lib/pagelock/', './types/');
fs.writeFileSync(path.join(distDir, 'index.d.ts'), entryDts, 'utf8');

fs.rmSync(dtsTmpDir, { recursive: true, force: true });

console.log('luma-pdf built successfully to ./dist');
