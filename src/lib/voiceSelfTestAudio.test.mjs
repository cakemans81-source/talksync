/**
 * Unit tests for voiceSelfTestAudio against the REAL production module.
 * Run: node src/lib/voiceSelfTestAudio.test.mjs
 */

import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const outDir = mkdtempSync(join(tmpdir(), 'talksync-selftest-audio-'));
let failed = 0;

function assert(name, cond) {
  if (!cond) {
    console.error('FAIL:', name);
    failed += 1;
  } else {
    console.log('PASS:', name);
  }
}

try {
  execFileSync(
    process.execPath,
    [
      require.resolve('typescript/bin/tsc'),
      join(__dirname, 'voiceSelfTestAudio.ts'),
      '--outDir',
      outDir,
      '--module',
      'commonjs',
      '--target',
      'es2020',
      '--skipLibCheck',
      '--esModuleInterop',
    ],
    { stdio: 'pipe' }
  );

  const { createTurnAudioCollector, polishSelfTestPcm } = require(
    join(outDir, 'voiceSelfTestAudio.js')
  );

  // 1. interrupted discards partial chunks before clean re-synthesis
  {
    const collector = createTurnAudioCollector();
    collector.pushChunk(new Float32Array([0.9, 0.9, 0.9]));
    collector.onInterrupted();
    collector.pushChunk(new Float32Array([0.1, 0.2]));
    collector.onTurnComplete();
    const out = collector.consumeCombined();
    assert(
      'onInterrupted discards aborted partial onset chunks',
      out.length === 2 && Math.abs(out[0] - 0.1) < 1e-6 && Math.abs(out[1] - 0.2) < 1e-6
    );
  }

  // 2. interrupted preserves previously completed turn chunks
  {
    const collector = createTurnAudioCollector();
    collector.pushChunk(new Float32Array([0.3, 0.4]));
    collector.onTurnComplete();
    collector.pushChunk(new Float32Array([0.8, 0.8]));
    collector.onInterrupted();
    collector.pushChunk(new Float32Array([0.5]));
    const out = collector.consumeCombined();
    assert(
      'onInterrupted preserves completed turns while dropping interrupted fragment',
      out.length === 3 &&
        Math.abs(out[0] - 0.3) < 1e-6 &&
        Math.abs(out[1] - 0.4) < 1e-6 &&
        Math.abs(out[2] - 0.5) < 1e-6 &&
        !collector.hasAudio()
    );
  }

  // 3. polishSelfTestPcm removes DC offset, trims leading hum, and smooths edges
  {
    const rate = 24000;
    const raw = new Float32Array(rate); // 1 second
    for (let i = 0; i < raw.length; i += 1) {
      if (i < Math.floor(rate * 0.1)) {
        raw[i] = 0.25 + 0.0005; // DC + tiny 0.0005 hum in first 100ms
      } else {
        raw[i] = 0.25 + 0.4 * Math.sin(i * 0.05);
      }
    }
    const polished = polishSelfTestPcm(raw, rate);
    assert(
      'polishSelfTestPcm trims leading low-energy onset noise while keeping 15ms margin',
      polished.length < raw.length && polished.length > rate * 0.85
    );
    assert(
      'polishSelfTestPcm fades sample 0 and final sample smoothly from 0',
      Math.abs(polished[0]) < 1e-6 && Math.abs(polished[polished.length - 1]) < 1e-6
    );
    const meanAbs = Math.abs(
      polished.reduce((acc, v) => acc + v, 0) / polished.length
    );
    assert('polishSelfTestPcm removes DC offset', meanAbs < 0.02);
  }

  // 4. empty buffer safety
  {
    const empty = polishSelfTestPcm(new Float32Array(0), 24000);
    assert('polishSelfTestPcm handles empty array cleanly', empty.length === 0);
  }

  if (failed > 0) {
    console.error(`\n${failed} test(s) failed`);
    process.exitCode = 1;
  } else {
    console.log('\nAll voiceSelfTestAudio tests passed.');
  }
} finally {
  if (existsSync(outDir)) {
    try {
      rmSync(outDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}
