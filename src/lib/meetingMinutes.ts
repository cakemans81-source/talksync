/**
 * meetingMinutes.ts — 실시간 통역 대본 마크다운 포맷터 & B2B AI 회의록 프롬프트/응답 파서
 *
 * CommonJS 테스트 하네스 호환을 위해 경로 별칭(@/) 없이 작성합니다.
 */

export type TranscriptTurnInput = {
  speaker: 'rx' | 'tx';
  speakerLabel?: string;
  sourceText?: string;
  translatedText: string;
  timestamp: number;
};

export const MAX_SUMMARY_PROMPT_CHARS = 40000;

function formatTime(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function formatTranscriptMarkdown(
  turns: readonly TranscriptTurnInput[],
  meta: {
    title?: string;
    domainLabel?: string;
    myLangLabel: string;
    peerLangLabel: string;
    summaryMarkdown?: string;
    generatedAt?: Date;
  }
): string {
  const createdAt = (meta.generatedAt ?? new Date()).toLocaleString('ko-KR');
  const title = meta.title?.trim() || 'TalkSync 실시간 통역 회의록';
  const lines: string[] = [
    `# ${title}`,
    '',
    `- 생성 일시: ${createdAt}`,
    `- 통역 언어: 내 언어(${meta.myLangLabel}) ⇄ 상대 언어(${meta.peerLangLabel})`,
    ...(meta.domainLabel ? [`- 통역 프리셋: ${meta.domainLabel}`] : []),
    `- 총 발화 수: ${turns.length}건`,
    '',
  ];

  if (meta.summaryMarkdown?.trim()) {
    lines.push('## 🤖 AI 핵심 회의록 요약', '', meta.summaryMarkdown.trim(), '', '---', '');
  }

  lines.push('## 📝 전체 원문 · 통역 대본', '');

  if (turns.length === 0) {
    lines.push('*(기록된 발화가 없습니다.)*');
    return lines.join('\n');
  }

  for (const turn of turns) {
    const timeStr = formatTime(turn.timestamp);
    const roleTag = turn.speaker === 'tx' ? '🎙 나 (송출)' : '🎧 상대방 (수신)';
    const labelSuffix = turn.speakerLabel ? ` · ${turn.speakerLabel}` : '';
    const header = timeStr ? `### [${timeStr}] ${roleTag}${labelSuffix}` : `### ${roleTag}${labelSuffix}`;
    lines.push(header);
    if (turn.sourceText?.trim()) {
      lines.push(`- 원문: ${turn.sourceText.trim()}`);
    }
    if (turn.translatedText?.trim()) {
      lines.push(`- 통역: ${turn.translatedText.trim()}`);
    }
    lines.push('');
  }

  return lines.join('\n').trimEnd() + '\n';
}

export function buildMeetingSummaryPrompt(
  turns: readonly TranscriptTurnInput[],
  opts: {
    outputLanguageLabel: string;
    domainLabel?: string;
  }
): string {
  const validTurns = turns.filter(
    (t) => Boolean(t.sourceText?.trim()) || Boolean(t.translatedText?.trim())
  );

  const lines: string[] = [];
  for (const t of validTurns) {
    const timeStr = formatTime(t.timestamp);
    const role = t.speaker === 'tx' ? 'Me(Tx)' : 'Peer(Rx)';
    const src = t.sourceText?.trim() ?? '';
    const tr = t.translatedText?.trim() ?? '';
    const body = src && tr ? `${src} => ${tr}` : src || tr;
    lines.push(`[${timeStr}] ${role}: ${body}`);
  }

  let dialogueBlock = lines.join('\n');
  if (dialogueBlock.length > MAX_SUMMARY_PROMPT_CHARS) {
    dialogueBlock =
      '...[earlier dialogue truncated]...\n' +
      dialogueBlock.slice(dialogueBlock.length - MAX_SUMMARY_PROMPT_CHARS);
  }

  const domainNote = opts.domainLabel ? `Domain context: ${opts.domainLabel}.` : '';

  return [
    `You are an accurate B2B meeting & sourcing minutes assistant. Write the entire summary in ${opts.outputLanguageLabel}.`,
    domainNote,
    'Strict rule: ONLY state facts, numbers, unit prices, MOQ, materials, tolerances, dates, and action items explicitly present in the transcript below. Never invent or extrapolate unstated figures. If no pricing/MOQ/schedule terms were discussed, state "언급 없음" under that section.',
    'Format the output cleanly using these exact 4 Markdown headings:',
    '### 📋 핵심 논의 요약',
    '### 💰 단가 · 수량(MOQ) · 납기 · 스펙 합의사항',
    '### ✅ 후속 조치 (Action Items)',
    '### ⚠️ 미결 사항 및 리스크',
    '',
    'Transcript:',
    dialogueBlock || '(No speech recorded)',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Gemini Interactions API (v1beta/interactions) 응답에서 마지막 model_output 텍스트를 추출한다.
 */
export function extractInteractionOutputText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const record = payload as {
    output_text?: unknown;
    steps?: unknown;
  };

  if (typeof record.output_text === 'string' && record.output_text.trim()) {
    return record.output_text.trim();
  }

  if (!Array.isArray(record.steps)) return '';

  const textParts: string[] = [];
  let collecting = false;

  for (let i = record.steps.length - 1; i >= 0; i -= 1) {
    const step = record.steps[i] as {
      type?: unknown;
      content?: unknown;
    };
    if (!step || typeof step !== 'object') continue;
    if (step.type === 'user_input') {
      if (collecting) break;
      continue;
    }
    if (step.type === 'model_output' && Array.isArray(step.content)) {
      collecting = true;
      for (let j = step.content.length - 1; j >= 0; j -= 1) {
        const part = step.content[j] as { type?: unknown; text?: unknown };
        if (part?.type === 'text' && typeof part.text === 'string' && part.text) {
          textParts.push(part.text);
        }
      }
    } else if (collecting) {
      break;
    }
  }

  return textParts.reverse().join('').trim();
}
