export const GEMINI_LIVE_TRANSLATE_MODEL_ID = 'gemini-4-live-translate';

export const GEMINI_LIVE_TRANSLATE_MODEL = `models/${GEMINI_LIVE_TRANSLATE_MODEL_ID}`;

export const GEMINI_KEY_VALIDATION_MODEL_ID = 'gemini-3.5-flash-lite';

export const GEMINI_SUMMARY_MODEL_ID = 'gemini-3.8-flash';

export const GEMINI_TTS_MODEL_ID = 'gemini-3.8-flash-lite-tts';

export const GEMINI_LIVE_TRANSLATE_DISPLAY_NAME = 'Gemini 4 Live Translate';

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
