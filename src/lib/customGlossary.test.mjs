/**
 * Custom Glossary unit tests against the REAL production module.
 * Run: node src/lib/customGlossary.test.mjs
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const outDir = mkdtempSync(join(tmpdir(), 'talksync-glossary-'));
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
      join(__dirname, 'customGlossary.ts'),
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

  const mod = require(join(outDir, 'customGlossary.js'));
  const {
    MAX_GLOSSARY_ENTRIES,
    MAX_TERM_LENGTH,
    sanitizeGlossaryTerm,
    sanitizeGlossaryEntries,
    parseGlossaryBulkText,
    buildGlossaryPromptSuffix,
    PARTSTREAM_SAMPLE_GLOSSARY,
  } = mod;

  // 1. sanitizeGlossaryTerm
  assert(
    'sanitizeGlossaryTerm removes control chars, newlines, quotes, and collapses spaces',
    sanitizeGlossaryTerm('  Part\n"Stream"\t\u0007  CNC  ') === 'Part Stream CNC'
  );
  assert(
    'sanitizeGlossaryTerm enforces MAX_TERM_LENGTH',
    sanitizeGlossaryTerm('A'.repeat(MAX_TERM_LENGTH + 20)).length === MAX_TERM_LENGTH
  );

  // 2. sanitizeGlossaryEntries deduplication & cap
  const many = Array.from({ length: MAX_GLOSSARY_ENTRIES + 5 }, (_, i) => ({
    id: `id-${i}`,
    source: `Part-${i}`,
  }));
  const deduped = sanitizeGlossaryEntries([
    { id: '1', source: 'PartStream' },
    { id: '2', source: 'partstream', target: 'IgnoredDup' },
    { id: '3', source: '금형 수정', target: 'Tooling Modification' },
    { id: '4', source: '   ' },
  ]);
  assert('deduplicates case-insensitively and drops blank entries', deduped.length === 2);
  assert('caps entries at MAX_GLOSSARY_ENTRIES', sanitizeGlossaryEntries(many).length === MAX_GLOSSARY_ENTRIES);

  // 3. parseGlossaryBulkText
  const bulk = parseGlossaryBulkText(
    [
      '# comment line',
      'PartStream',
      '초도품 샘플 = First Article Sample',
      '금형 수정 -> Tooling Modification',
      '표면 거칠기 → Surface Roughness (Ra)',
      '',
    ].join('\n')
  );
  assert(
    'parseGlossaryBulkText parses preserved terms and =, ->, → mappings',
    bulk.length === 4 &&
      bulk[0].source === 'PartStream' &&
      !bulk[0].target &&
      bulk[1].source === '초도품 샘플' &&
      bulk[1].target === 'First Article Sample' &&
      bulk[2].target === 'Tooling Modification' &&
      bulk[3].target === 'Surface Roughness (Ra)'
  );

  // 4. buildGlossaryPromptSuffix
  assert('empty glossary produces empty suffix', buildGlossaryPromptSuffix([]) === '');
  const suffix = buildGlossaryPromptSuffix(deduped);
  assert(
    'buildGlossaryPromptSuffix includes preserved terms and preferred mappings',
    suffix.includes('Keep these exact brand/part/model names untranslated: PartStream.') &&
      suffix.includes('Preferred terminology mappings: "금형 수정" -> "Tooling Modification".')
  );
  assert(
    'PARTSTREAM_SAMPLE_GLOSSARY contains 5 valid entries',
    sanitizeGlossaryEntries(PARTSTREAM_SAMPLE_GLOSSARY.map((e, i) => ({ id: `s-${i}`, ...e }))).length === 5
  );
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

if (failed > 0) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log('\nAll customGlossary tests passed.');
