/**
 * Overlay subtitle rolling tail formatter unit tests against the REAL module.
 * Run: node src/lib/overlaySubtitleFormat.test.mjs
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const outDir = mkdtempSync(join(tmpdir(), 'talksync-overlay-fmt-'));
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
      join(__dirname, 'overlaySubtitleFormat.ts'),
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

  const { extractRollingSubtitleTail } = require(join(outDir, 'overlaySubtitleFormat.js'));

  assert(
    'short text is normalized and preserved',
    extractRollingSubtitleTail('  안녕하세요   반갑습니다.  ', 160) === '안녕하세요 반갑습니다.'
  );

  const longKorean =
    '첫 번째 문장에서는 전체 프로젝트 일정과 배경을 아주 길게 설명하고 있습니다. ' +
    '두 번째 문장에서도 여러 세부 조건과 배경 이야기를 계속 이어서 이야기하는 중입니다. ' +
    '세 번째 문장부터는 핵심 결정 사항을 정리하고, 지금 바로 최신 번역 자막이 화면 아래에 깔끔하게 표시됩니다.';
  const koreanTail = extractRollingSubtitleTail(longKorean, 140);
  assert(
    'long spaced text keeps latest tail without exceeding maxChars or splitting words awkwardly',
    koreanTail.length <= 140 &&
      koreanTail.endsWith('표시됩니다.') &&
      !koreanTail.startsWith('번째')
  );

  const longThai = `${'ประธานาธิบดีทรงประทับรถไฟพระที่นั่ง'.repeat(20)}ตอนจบล่าสุด`;
  const thaiTail = extractRollingSubtitleTail(longThai, 160);
  assert(
    'long spaceless Thai stream preserves latest characters',
    thaiTail.length === 160 && thaiTail.endsWith('ตอนจบล่าสุด')
  );
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

if (failed > 0) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log('\nAll overlaySubtitleFormat tests passed.');
