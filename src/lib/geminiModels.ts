export const GEMINI_LIVE_TRANSLATE_MODEL_ID = 'gemini-3.5-live-translate-preview';

export const GEMINI_LIVE_TRANSLATE_MODEL = `models/${GEMINI_LIVE_TRANSLATE_MODEL_ID}`;

const DEPRECATED_OR_INVALID_LIVE_MODELS = new Set([
  'gemini-4-live-translate',
  'models/gemini-4-live-translate',
]);

export function normalizeGeminiLiveTranslateModelId(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return GEMINI_LIVE_TRANSLATE_MODEL_ID;
  const stripped = trimmed.startsWith('models/') ? trimmed.slice('models/'.length) : trimmed;
  if (!stripped || DEPRECATED_OR_INVALID_LIVE_MODELS.has(stripped) || DEPRECATED_OR_INVALID_LIVE_MODELS.has(trimmed)) {
    return GEMINI_LIVE_TRANSLATE_MODEL_ID;
  }
  return stripped;
}

export function normalizeGeminiLiveTranslateModel(raw?: string | null): string {
  return `models/${normalizeGeminiLiveTranslateModelId(raw)}`;
}

export const GEMINI_KEY_VALIDATION_MODEL_ID = 'gemini-3.5-flash-lite';

export const GEMINI_SUMMARY_MODEL_ID = 'gemini-3.8-flash';

export const GEMINI_TTS_MODEL_ID = 'gemini-3.8-flash-lite-tts';

export const GEMINI_LIVE_TRANSLATE_DISPLAY_NAME = 'Gemini Live Translate';

export const GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE =
  'Gemini Live Translate 모델을 사용할 수 없습니다. API key 권한 또는 모델 접근 권한을 확인하세요.';

export const GEMINI_LIVE_TRANSLATE_CONTEXT_WINDOW_COMPRESSION = {
  slidingWindow: {},
} as const;

const GEMINI_LIVE_TRANSLATE_LANGUAGE_CODE_MAP: Record<string, string> = {
  'ko-KR': 'ko',
  'en-US': 'en',
  'en-GB': 'en',
  'ja-JP': 'ja',
  'zh-CN': 'zh-Hans',
  'zh-TW': 'zh-Hant',
  'zh-Hans': 'zh-Hans',
  'zh-Hant': 'zh-Hant',
  'es-ES': 'es',
  'fr-FR': 'fr',
  'de-DE': 'de',
  'vi-VN': 'vi',
  'th-TH': 'th',
  'id-ID': 'id',
  'ru-RU': 'ru',
  'pt-BR': 'pt-BR',
  'pt-PT': 'pt-PT',
  'fil': 'fil',
  'nb': 'no',
};

export function toGeminiLiveTranslateLanguageCode(languageCode: string): string {
  const normalized = languageCode.trim();
  if (GEMINI_LIVE_TRANSLATE_LANGUAGE_CODE_MAP[normalized]) {
    return GEMINI_LIVE_TRANSLATE_LANGUAGE_CODE_MAP[normalized];
  }

  return normalized.split('-')[0]?.toLowerCase() || 'en';
}
