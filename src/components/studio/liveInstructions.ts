import { buildGlossaryPromptSuffix, type GlossaryEntry } from '../../lib/customGlossary';
import { getDomainPreset, type DomainPresetId } from '../../lib/domainPresets';

// ── Gemini Live Translate 세션 systemInstruction 빌더 ──────────
// Live Translate 모델(gemini-4-live-translate)은 번역 톤·용어·화자 맥락
// 지침만 지원한다. 출력 포맷 강제나 비번역 지시는 품질을 저하시키므로 넣지 않는다.

export function buildLiveTranslateInstruction(
  targetLangLabel: string,
  domainPresetId?: DomainPresetId,
  customGlossary?: readonly GlossaryEntry[]
): string {
  const preset = getDomainPreset(domainPresetId);
  const glossarySuffix = buildGlossaryPromptSuffix(customGlossary);
  const base =
    `You are translating live spoken audio into natural, accurate ${targetLangLabel}. ` +
    `Preserve exact meaning, tone, technical terms, product and brand names, numbers, and speaker intent. ` +
    `Do not add greetings, explanations, or commentary.`;

  return [base, preset.promptHint, glossarySuffix].filter(Boolean).join(' ');
}

export function buildBidirectionalInstruction(
  _sourceLangLabel: string,
  targetLangLabel: string,
  domainPresetId?: DomainPresetId,
  customGlossary?: readonly GlossaryEntry[]
): string {
  return buildLiveTranslateInstruction(targetLangLabel, domainPresetId, customGlossary);
}

export function buildBrowserTabRxInstruction(
  targetLangLabel: string,
  domainPresetId?: DomainPresetId,
  customGlossary?: readonly GlossaryEntry[]
): string {
  return buildLiveTranslateInstruction(targetLangLabel, domainPresetId, customGlossary);
}
