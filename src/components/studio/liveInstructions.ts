import { buildGlossaryPromptSuffix, type GlossaryEntry } from '../../lib/customGlossary';
import { getDomainPreset, type DomainPresetId } from '../../lib/domainPresets';

// ── Gemini Live Translate 세션 systemInstruction 빌더 ──────────
// 기본(general + 단어장 없음)일 때는 Google AI Studio와 동일하게
// systemInstruction을 생략해 모델 순정 저지연·음질 성능을 그대로 사용한다.
// 전문 분야 프리셋이나 고유명사 단어장이 있을 때만 번역 톤/용어 지침을 생성한다.

export function buildLiveTranslateInstruction(
  targetLangEnglishName: string,
  domainPresetId?: DomainPresetId,
  customGlossary?: readonly GlossaryEntry[]
): string {
  const preset = getDomainPreset(domainPresetId);
  const glossarySuffix = buildGlossaryPromptSuffix(customGlossary);
  const hasDomainHint = Boolean(domainPresetId && domainPresetId !== 'general' && preset.promptHint);
  if (!hasDomainHint && !glossarySuffix) {
    return '';
  }

  const base =
    `Translate live spoken audio into natural, accurate ${targetLangEnglishName || 'English'}. ` +
    `Preserve exact meaning, numbers, technical terms, and speaker tone.`;

  return [base, hasDomainHint ? preset.promptHint : '', glossarySuffix].filter(Boolean).join(' ');
}

export function buildBidirectionalInstruction(
  _sourceLangLabel: string,
  targetLangEnglishName: string,
  domainPresetId?: DomainPresetId,
  customGlossary?: readonly GlossaryEntry[]
): string {
  return buildLiveTranslateInstruction(targetLangEnglishName, domainPresetId, customGlossary);
}

export function buildBrowserTabRxInstruction(
  targetLangEnglishName: string,
  domainPresetId?: DomainPresetId,
  customGlossary?: readonly GlossaryEntry[]
): string {
  return buildLiveTranslateInstruction(targetLangEnglishName, domainPresetId, customGlossary);
}
