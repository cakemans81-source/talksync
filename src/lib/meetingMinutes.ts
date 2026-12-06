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
    uiLang?: 'ko' | 'en';
  }
): string {
  const isEn = meta.uiLang === 'en';
  const createdAt = (meta.generatedAt ?? new Date()).toLocaleString(isEn ? 'en-US' : 'ko-KR');
  const title =
    meta.title?.trim() ||
    (isEn ? 'TalkSync Live Translation Minutes' : 'TalkSync 실시간 통역 회의록');
  const lines: string[] = isEn
    ? [
        `# ${title}`,
        '',
        `- Generated: ${createdAt}`,
        `- Languages: My Language (${meta.myLangLabel}) ⇄ Counterpart (${meta.peerLangLabel})`,
        ...(meta.domainLabel ? [`- Preset: ${meta.domainLabel}`] : []),
        `- Total Turns: ${turns.length}`,
        '',
      ]
    : [
        `# ${title}`,
        '',
        `- 생성 일시: ${createdAt}`,
        `- 통역 언어: 내 언어(${meta.myLangLabel}) ⇄ 상대 언어(${meta.peerLangLabel})`,
        ...(meta.domainLabel ? [`- 통역 프리셋: ${meta.domainLabel}`] : []),
        `- 총 발화 수: ${turns.length}건`,
        '',
      ];

  if (meta.summaryMarkdown?.trim()) {
    lines.push(
      isEn ? '## 🤖 AI Key Summary' : '## 🤖 AI 핵심 회의록 요약',
      '',
      meta.summaryMarkdown.trim(),
      '',
      '---',
      ''
    );
  }

  lines.push(isEn ? '## 📝 Full Source & Translated Transcript' : '## 📝 전체 원문 · 통역 대본', '');

  if (turns.length === 0) {
    lines.push(isEn ? '*(No speech turns recorded.)*' : '*(기록된 발화가 없습니다.)*');
    return lines.join('\n');
  }

  for (const turn of turns) {
    const timeStr = formatTime(turn.timestamp);
    const roleTag = isEn
      ? turn.speaker === 'tx'
        ? '🎙 Me (Sent)'
        : '🎧 Counterpart (Received)'
      : turn.speaker === 'tx'
        ? '🎙 나 (송출)'
        : '🎧 상대방 (수신)';
    const labelSuffix = turn.speakerLabel ? ` · ${turn.speakerLabel}` : '';
    const header = timeStr ? `### [${timeStr}] ${roleTag}${labelSuffix}` : `### ${roleTag}${labelSuffix}`;
    lines.push(header);
    if (turn.sourceText?.trim()) {
      lines.push(`${isEn ? '- Source: ' : '- 원문: '}${turn.sourceText.trim()}`);
    }
    if (turn.translatedText?.trim()) {
      lines.push(`${isEn ? '- Translation: ' : '- 통역: '}${turn.translatedText.trim()}`);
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

  const normalizedDomain = opts.domainLabel?.trim();
  const domainNote =
    normalizedDomain && !normalizedDomain.startsWith('일반') && !normalizedDomain.startsWith('General')
      ? `Terminology context: ${normalizedDomain} (use only to interpret domain terms accurately; do NOT force domain-specific sections if not discussed).`
      : '';

  const isKoreanOutput =
    opts.outputLanguageLabel.trim() === '한국어' ||
    opts.outputLanguageLabel.trim().toLowerCase() === 'korean';

  const headingsBlock = isKoreanOutput
    ? [
        'Organize the summary naturally based on what was actually discussed, without rigid templates or empty placeholder sections (never output "언급 없음"):',
        '- Start with "### 📌 핵심 요약" (2–4 concise sentences summarizing the overall topic and key takeaways).',
        '- Follow with "### 📝 주요 내용 정리" (clean bullet points grouped naturally by topic or flow; include any important figures, facts, or agreements naturally here).',
        '- ONLY IF concrete follow-up tasks, schedules, or action items were explicitly discussed, add "### ✅ 향후 일정 · 할 일" at the end; omit this heading completely if none were mentioned.',
      ]
    : [
        `Organize the summary naturally in ${opts.outputLanguageLabel} based on what was actually discussed, without rigid templates or empty placeholder sections (never write "None mentioned" / "N/A"):`,
        `- Start with a localized heading matching "### 📌 Key Summary" in ${opts.outputLanguageLabel} (2–4 concise sentences summarizing the overall topic and key takeaways).`,
        `- Follow with a localized heading matching "### 📝 Key Points" in ${opts.outputLanguageLabel} (clean bullet points grouped naturally by topic or flow; include any important figures, facts, or agreements naturally here).`,
        `- ONLY IF concrete follow-up tasks, schedules, or action items were explicitly discussed, add a localized heading matching "### ✅ Next Steps & Action Items" in ${opts.outputLanguageLabel} at the end; omit this section completely if none were mentioned.`,
      ];

  return [
    `You are a clear, accurate conversation and content summary assistant. Write the entire summary in ${opts.outputLanguageLabel}.`,
    domainNote,
    'Strict rule: ONLY summarize facts, points, numbers, and details explicitly present in the transcript below. Never invent or extrapolate unstated information.',
    ...headingsBlock,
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
