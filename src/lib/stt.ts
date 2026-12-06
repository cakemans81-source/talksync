// ─────────────────────────────────────────────
// Gemini 4 Live Translate 공식 지원 78개 언어 목록
//
// 기존 저장 값 하위 호환을 위해 대표 코드(ko-KR, en-US, ja-JP, zh-CN, zh-TW,
// es-ES, fr-FR, de-DE, vi-VN)는 기존 형식을 유지하고,
// 나머지 언어는 Gemini Live Translate 공식 BCP-47 코드를 사용합니다.
// toGeminiLiveTranslateLanguageCode()가 모든 코드를 공식 API 코드로 정규화합니다.
// ─────────────────────────────────────────────

export type STTLanguage = string;

export interface SupportedLanguageItem {
  code: STTLanguage;
  label: string;
  nativeLabel: string;
  englishName: string;
  flag: string;
  popular?: boolean;
}

const POPULAR_LANGUAGES: SupportedLanguageItem[] = [
  { code: 'ko-KR', label: '한국어', nativeLabel: '한국어', englishName: 'Korean', flag: '🇰🇷', popular: true },
  { code: 'en-US', label: '영어', nativeLabel: 'English', englishName: 'English', flag: '🇺🇸', popular: true },
  { code: 'ja-JP', label: '일본어', nativeLabel: '日本語', englishName: 'Japanese', flag: '🇯🇵', popular: true },
  { code: 'zh-CN', label: '중국어 (간체)', nativeLabel: '中文 (简体)', englishName: 'Chinese (Simplified)', flag: '🇨🇳', popular: true },
  { code: 'zh-TW', label: '중국어 (번체)', nativeLabel: '中文 (繁體)', englishName: 'Chinese (Traditional)', flag: '🇹🇼', popular: true },
  { code: 'vi-VN', label: '베트남어', nativeLabel: 'Tiếng Việt', englishName: 'Vietnamese', flag: '🇻🇳', popular: true },
  { code: 'th', label: '태국어', nativeLabel: 'ไทย', englishName: 'Thai', flag: '🇹🇭', popular: true },
  { code: 'id', label: '인도네시아어', nativeLabel: 'Bahasa Indonesia', englishName: 'Indonesian', flag: '🇮🇩', popular: true },
  { code: 'es-ES', label: '스페인어', nativeLabel: 'Español', englishName: 'Spanish', flag: '🇪🇸', popular: true },
  { code: 'fr-FR', label: '프랑스어', nativeLabel: 'Français', englishName: 'French', flag: '🇫🇷', popular: true },
  { code: 'de-DE', label: '독일어', nativeLabel: 'Deutsch', englishName: 'German', flag: '🇩🇪', popular: true },
  { code: 'ru', label: '러시아어', nativeLabel: 'Русский', englishName: 'Russian', flag: '🇷🇺', popular: true },
];

const OTHER_LANGUAGES: SupportedLanguageItem[] = [
  { code: 'gl', label: '갈리시아어', nativeLabel: 'Galego', englishName: 'Galician', flag: '🇪🇸' },
  { code: 'gu', label: '구자라트어', nativeLabel: 'ગુજરાતી', englishName: 'Gujarati', flag: '🇮🇳' },
  { code: 'el', label: '그리스어', nativeLabel: 'Ελληνικά', englishName: 'Greek', flag: '🇬🇷' },
  { code: 'nl', label: '네덜란드어', nativeLabel: 'Nederlands', englishName: 'Dutch', flag: '🇳🇱' },
  { code: 'ne', label: '네팔어', nativeLabel: 'नेपाली', englishName: 'Nepali', flag: '🇳🇵' },
  { code: 'no', label: '노르웨이어', nativeLabel: 'Norsk', englishName: 'Norwegian', flag: '🇳🇴' },
  { code: 'da', label: '덴마크어', nativeLabel: 'Dansk', englishName: 'Danish', flag: '🇩🇰' },
  { code: 'lo', label: '라오어', nativeLabel: 'ລາວ', englishName: 'Lao', flag: '🇱🇦' },
  { code: 'lv', label: '라트비아어', nativeLabel: 'Latviešu', englishName: 'Latvian', flag: '🇱🇻' },
  { code: 'ro', label: '루마니아어', nativeLabel: 'Română', englishName: 'Romanian', flag: '🇷🇴' },
  { code: 'lt', label: '리투아니아어', nativeLabel: 'Lietuvių', englishName: 'Lithuanian', flag: '🇱🇹' },
  { code: 'mr', label: '마라티어', nativeLabel: 'मराठी', englishName: 'Marathi', flag: '🇮🇳' },
  { code: 'mk', label: '마케도니아어', nativeLabel: 'Македонски', englishName: 'Macedonian', flag: '🇲🇰' },
  { code: 'ml', label: '말라얄람어', nativeLabel: 'മലയാളം', englishName: 'Malayalam', flag: '🇮🇳' },
  { code: 'ms', label: '말레이어', nativeLabel: 'Bahasa Melayu', englishName: 'Malay', flag: '🇲🇾' },
  { code: 'mn', label: '몽골어', nativeLabel: 'Монгол', englishName: 'Mongolian', flag: '🇲🇳' },
  { code: 'eu', label: '바스크어', nativeLabel: 'Euskara', englishName: 'Basque', flag: '🇪🇸' },
  { code: 'my', label: '버마어', nativeLabel: 'မြန်မာ', englishName: 'Burmese', flag: '🇲🇲' },
  { code: 'be', label: '벨라루스어', nativeLabel: 'Беларуская', englishName: 'Belarusian', flag: '🇧🇾' },
  { code: 'bn', label: '벵골어', nativeLabel: 'বাংলা', englishName: 'Bengali', flag: '🇧🇩' },
  { code: 'bg', label: '불가리아어', nativeLabel: 'Български', englishName: 'Bulgarian', flag: '🇧🇬' },
  { code: 'sr', label: '세르비아어', nativeLabel: 'Српски', englishName: 'Serbian', flag: '🇷🇸' },
  { code: 'su', label: '순다어', nativeLabel: 'Basa Sunda', englishName: 'Sundanese', flag: '🇮🇩' },
  { code: 'sw', label: '스와힐리어', nativeLabel: 'Kiswahili', englishName: 'Swahili', flag: '🇰🇪' },
  { code: 'sv', label: '스웨덴어', nativeLabel: 'Svenska', englishName: 'Swedish', flag: '🇸🇪' },
  { code: 'sd', label: '신디어', nativeLabel: 'سنڌي', englishName: 'Sindhi', flag: '🇵🇰' },
  { code: 'sk', label: '슬로바키아어', nativeLabel: 'Slovenčina', englishName: 'Slovak', flag: '🇸🇰' },
  { code: 'sl', label: '슬로베니아어', nativeLabel: 'Slovenščina', englishName: 'Slovenian', flag: '🇸🇮' },
  { code: 'si', label: '싱할라어', nativeLabel: 'සිංහල', englishName: 'Sinhala', flag: '🇱🇰' },
  { code: 'ar', label: '아랍어', nativeLabel: 'العربية', englishName: 'Arabic', flag: '🇸🇦' },
  { code: 'hy', label: '아르메니아어', nativeLabel: 'Հայերեն', englishName: 'Armenian', flag: '🇦🇲' },
  { code: 'is', label: '아이슬란드어', nativeLabel: 'Íslenska', englishName: 'Icelandic', flag: '🇮🇸' },
  { code: 'az', label: '아제르바이잔어', nativeLabel: 'Azərbaycan', englishName: 'Azerbaijani', flag: '🇦🇿' },
  { code: 'ak', label: '아칸어', nativeLabel: 'Akan', englishName: 'Akan', flag: '🇬🇭' },
  { code: 'af', label: '아프리칸스어', nativeLabel: 'Afrikaans', englishName: 'Afrikaans', flag: '🇿🇦' },
  { code: 'sq', label: '알바니아어', nativeLabel: 'Shqip', englishName: 'Albanian', flag: '🇦🇱' },
  { code: 'am', label: '암하라어', nativeLabel: 'አማርኛ', englishName: 'Amharic', flag: '🇪🇹' },
  { code: 'et', label: '에스토니아어', nativeLabel: 'Eesti', englishName: 'Estonian', flag: '🇪🇪' },
  { code: 'ur', label: '우르두어', nativeLabel: 'اردو', englishName: 'Urdu', flag: '🇵🇰' },
  { code: 'uz', label: '우즈베크어', nativeLabel: 'Oʻzbek', englishName: 'Uzbek', flag: '🇺🇿' },
  { code: 'uk', label: '우크라이나어', nativeLabel: 'Українська', englishName: 'Ukrainian', flag: '🇺🇦' },
  { code: 'it', label: '이탈리아어', nativeLabel: 'Italiano', englishName: 'Italian', flag: '🇮🇹' },
  { code: 'jv', label: '자바어', nativeLabel: 'Basa Jawa', englishName: 'Javanese', flag: '🇮🇩' },
  { code: 'ka', label: '조지아어', nativeLabel: 'ქართული', englishName: 'Georgian', flag: '🇬🇪' },
  { code: 'zu', label: '줄루어', nativeLabel: 'isiZulu', englishName: 'Zulu', flag: '🇿🇦' },
  { code: 'cs', label: '체코어', nativeLabel: 'Čeština', englishName: 'Czech', flag: '🇨🇿' },
  { code: 'kk', label: '카자흐어', nativeLabel: 'Қазақша', englishName: 'Kazakh', flag: '🇰🇿' },
  { code: 'ca', label: '카탈루냐어', nativeLabel: 'Català', englishName: 'Catalan', flag: '🇪🇸' },
  { code: 'kn', label: '칸나다어', nativeLabel: 'ಕನ್ನಡ', englishName: 'Kannada', flag: '🇮🇳' },
  { code: 'km', label: '크메르어', nativeLabel: 'ខ្មែរ', englishName: 'Khmer', flag: '🇰🇭' },
  { code: 'hr', label: '크로아티아어', nativeLabel: 'Hrvatski', englishName: 'Croatian', flag: '🇭🇷' },
  { code: 'rw', label: '키냐르완다어', nativeLabel: 'Kinyarwanda', englishName: 'Kinyarwanda', flag: '🇷🇼' },
  { code: 'ta', label: '타밀어', nativeLabel: 'தமிழ்', englishName: 'Tamil', flag: '🇮🇳' },
  { code: 'te', label: '텔루구어', nativeLabel: 'తెలుగు', englishName: 'Telugu', flag: '🇮🇳' },
  { code: 'tr', label: '튀르키예어', nativeLabel: 'Türkçe', englishName: 'Turkish', flag: '🇹🇷' },
  { code: 'pa', label: '펀자브어', nativeLabel: 'ਪੰਜਾਬੀ', englishName: 'Punjabi', flag: '🇮🇳' },
  { code: 'fa', label: '페르시아어', nativeLabel: 'فارسی', englishName: 'Persian', flag: '🇮🇷' },
  { code: 'pt-BR', label: '포르투갈어 (브라질)', nativeLabel: 'Português (Brasil)', englishName: 'Portuguese (Brazil)', flag: '🇧🇷' },
  { code: 'pt-PT', label: '포르투갈어 (포르투갈)', nativeLabel: 'Português (Portugal)', englishName: 'Portuguese (Portugal)', flag: '🇵🇹' },
  { code: 'pl', label: '폴란드어', nativeLabel: 'Polski', englishName: 'Polish', flag: '🇵🇱' },
  { code: 'fi', label: '핀란드어', nativeLabel: 'Suomi', englishName: 'Finnish', flag: '🇫🇮' },
  { code: 'fil', label: '필리핀어', nativeLabel: 'Filipino', englishName: 'Filipino', flag: '🇵🇭' },
  { code: 'ha', label: '하우사어', nativeLabel: 'Hausa', englishName: 'Hausa', flag: '🇳🇬' },
  { code: 'hu', label: '헝가리어', nativeLabel: 'Magyar', englishName: 'Hungarian', flag: '🇭🇺' },
  { code: 'he', label: '히브리어', nativeLabel: 'עברית', englishName: 'Hebrew', flag: '🇮🇱' },
  { code: 'hi', label: '힌디어', nativeLabel: 'हिन्दी', englishName: 'Hindi', flag: '🇮🇳' },
];

export const SUPPORTED_LANGUAGES: SupportedLanguageItem[] = [
  ...POPULAR_LANGUAGES,
  ...OTHER_LANGUAGES,
];
