/**
 * Meeting minutes unit tests against the REAL production module.
 * Run: node src/lib/meetingMinutes.test.mjs
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const outDir = mkdtempSync(join(tmpdir(), 'talksync-minutes-'));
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
      join(__dirname, 'meetingMinutes.ts'),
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

  const mod = require(join(outDir, 'meetingMinutes.js'));
  const {
    MAX_SUMMARY_PROMPT_CHARS,
    formatTranscriptMarkdown,
    buildMeetingSummaryPrompt,
    extractInteractionOutputText,
  } = mod;

  const sampleTurns = [
    {
      speaker: 'rx',
      speakerLabel: 'WeChat',
      sourceText: 'AL6061 unit price is 4.2 USD for MOQ 500.',
      translatedText: 'AL6061 개당 단가는 MOQ 500개 기준 4.2달러입니다.',
      timestamp: 1796520000000,
    },
    {
      speaker: 'tx',
      speakerLabel: 'English (US) 송출',
      sourceText: '납기는 2주 이내로 가능할까요?',
      translatedText: 'Can you deliver within 2 weeks?',
      timestamp: 1796520015000,
    },
  ];

  // 1. formatTranscriptMarkdown
  const md = formatTranscriptMarkdown(sampleTurns, {
    domainLabel: '제조·도면·견적',
    myLangLabel: '한국어',
    peerLangLabel: 'English (US)',
    summaryMarkdown: '### 📋 핵심 논의 요약\n- MOQ 500 기준 단가 $4.2 협의',
    generatedAt: new Date('2026-12-06T03:00:00Z'),
  });
  assert(
    'formatTranscriptMarkdown includes metadata, summary, and bilingual turns',
    md.includes('# TalkSync 실시간 통역 회의록') &&
      md.includes('## 🤖 AI 핵심 회의록 요약') &&
      md.includes('🎧 상대방 (수신) · WeChat') &&
      md.includes('🎙 나 (송출) · English (US) 송출') &&
      md.includes('- 원문: AL6061 unit price is 4.2 USD for MOQ 500.') &&
      md.includes('- 통역: Can you deliver within 2 weeks?')
  );

  // 2. buildMeetingSummaryPrompt
  const prompt = buildMeetingSummaryPrompt(sampleTurns, {
    outputLanguageLabel: '한국어',
    domainLabel: '제조·도면·견적',
  });
  assert(
    'buildMeetingSummaryPrompt uses natural summary headings without rigid B2B template',
    prompt.includes('### 📌 핵심 요약') &&
      prompt.includes('### 📝 주요 내용 정리') &&
      !prompt.includes('단가 · 수량(MOQ)') &&
      prompt.includes('Never invent or extrapolate unstated information') &&
      prompt.includes('Me(Tx): 납기는 2주 이내로 가능할까요? => Can you deliver within 2 weeks?')
  );

  // 3. Long dialogue truncation safety
  const hugeTurn = {
    speaker: 'rx',
    translatedText: 'X'.repeat(MAX_SUMMARY_PROMPT_CHARS + 5000),
    timestamp: 1796520000000,
  };
  const truncatedPrompt = buildMeetingSummaryPrompt([hugeTurn], { outputLanguageLabel: '한국어' });
  assert(
    'truncates overly long dialogue safely while keeping tail context',
    truncatedPrompt.includes('[earlier dialogue truncated]') &&
      truncatedPrompt.length < MAX_SUMMARY_PROMPT_CHARS + 2000
  );

  // 4. extractInteractionOutputText
  assert(
    'extracts direct output_text when present',
    extractInteractionOutputText({ output_text: '  Summary ready  ' }) === 'Summary ready'
  );
  const rawStepsPayload = {
    steps: [
      { type: 'user_input', content: [{ type: 'text', text: 'old prompt' }] },
      { type: 'model_output', content: [{ type: 'text', text: 'old reply' }] },
      { type: 'user_input', content: [{ type: 'text', text: 'new prompt' }] },
      {
        type: 'model_output',
        content: [
          { type: 'text', text: 'Part 1\n' },
          { type: 'text', text: 'Part 2' },
        ],
      },
    ],
  };
  assert(
    'extracts only the latest model_output turn after final user_input',
    extractInteractionOutputText(rawStepsPayload) === 'Part 1\nPart 2'
  );
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

if (failed > 0) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log('\nAll meetingMinutes tests passed.');
