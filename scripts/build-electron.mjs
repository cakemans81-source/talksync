import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const electronDistDir = join(rootDir, 'electron-dist');

// 1. Clean stale electron-dist artifacts (e.g. old debug scripts gpu_test.js / minimal.js)
rmSync(electronDistDir, { recursive: true, force: true });

// 2. Build hardened native WASAPI capture + virtual driver setup binaries
execFileSync(process.execPath, [join(__dirname, 'build-audio-capture.mjs')], {
  cwd: rootDir,
  stdio: 'inherit',
});
execFileSync(process.execPath, [join(__dirname, 'build-driver-setup.mjs')], {
  cwd: rootDir,
  stdio: 'inherit',
});

// 3. Compile electron TypeScript
execFileSync(
  process.execPath,
  [require.resolve('typescript/bin/tsc'), '-p', join(rootDir, 'electron', 'tsconfig.json')],
  {
    cwd: rootDir,
    stdio: 'inherit',
  }
);

// 4. Minify & mangle main/preload JS inside electron-dist to harden ASAR against static inspection
const terser = require('next/dist/compiled/terser');
const distEntries = existsSync(electronDistDir) ? readdirSync(electronDistDir) : [];
for (const entry of distEntries) {
  if (!entry.endsWith('.js')) continue;
  const fullPath = join(electronDistDir, entry);
  const source = readFileSync(fullPath, 'utf8');
  const result = await terser.minify(source, {
    compress: {
      passes: 2,
      drop_debugger: true,
    },
    mangle: true,
    format: {
      comments: false,
    },
  });
  if (!result.code) {
    throw new Error(`Terser minification returned empty output for ${entry}`);
  }
  writeFileSync(fullPath, result.code, 'utf8');
  console.log(`Hardened electron script: electron-dist/${entry} (${source.length}B -> ${result.code.length}B)`);
}
