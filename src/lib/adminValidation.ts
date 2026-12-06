/**
 * adminValidation.ts — 관리자 API/결제 키 형식 검증 및 안전 마스킹 유틸리티 (SSOT)
 *
 * CommonJS 단위 테스트(`adminValidation.test.mjs`) 호환을 위해 경로 별칭(@/) 없이 작성합니다.
 */

export type ValidationResult = { ok: true } | { ok: false; reason: string };

/**
 * 민감한 API/시크릿 키를 UI 및 로그용 마스킹 힌트로 변환합니다.
 * 원문 전체는 절대 반환하지 않습니다.
 */
export function maskSecretValue(raw: string | null | undefined): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  if (s.length <= 10) {
    return `${s.slice(0, 2)}••••`;
  }
  if (s.length <= 14) {
    return `${s.slice(0, 4)}••••${s.slice(-2)}`;
  }
  return `${s.slice(0, 6)}••••${s.slice(-4)}`;
}

export function validateGeminiApiKeyFormat(raw: string | null | undefined): ValidationResult {
  const key = (raw ?? '').trim();
  if (!key) {
    return { ok: false, reason: 'Gemini API 키를 입력해 주세요.' };
  }
  if (/\s/.test(key)) {
    return { ok: false, reason: 'Gemini API 키에 공백이나 줄바꿈이 포함될 수 없습니다.' };
  }
  if (!key.startsWith('AIza')) {
    return { ok: false, reason: 'Google AI Studio Gemini API 키는 "AIza"로 시작해야 합니다.' };
  }
  if (key.length < 30 || key.length > 128) {
    return { ok: false, reason: 'Gemini API 키 길이가 올바르지 않습니다 (최소 30자).' };
  }
  return { ok: true };
}

export function validateTossClientKeyFormat(raw: string | null | undefined): ValidationResult {
  const key = (raw ?? '').trim();
  if (!key) {
    return { ok: true }; // 빈 값(초기화) 허용
  }
  if (/^(test|live)_gck_/.test(key)) {
    return {
      ok: false,
      reason:
        '결제위젯용 키(gck)가 입력되었습니다. 토스 개발자센터의 "API 개별 연동 키(test_ck_ 또는 live_ck_)"를 입력해 주세요.',
    };
  }
  if (/^(test|live)_(g)?sk_/.test(key)) {
    return {
      ok: false,
      reason: '시크릿 키(sk)는 클라이언트 키 칸이 아니라 하단 TOSS_SECRET_KEY 칸에 입력해야 합니다.',
    };
  }
  if (!/^(test|live)_ck_[A-Za-z0-9]+$/.test(key)) {
    return {
      ok: false,
      reason: '토스 클라이언트 키는 "test_ck_" 또는 "live_ck_"로 시작해야 합니다.',
    };
  }
  return { ok: true };
}

export function validateTossSecretKeyFormat(raw: string | null | undefined): ValidationResult {
  const key = (raw ?? '').trim();
  if (!key) {
    return { ok: false, reason: '토스 시크릿 키를 입력해 주세요.' };
  }
  if (/^(test|live)_gsk_/.test(key)) {
    return {
      ok: false,
      reason:
        '결제위젯용 시크릿 키(gsk)가 입력되었습니다. "API 개별 연동 키(test_sk_ 또는 live_sk_)"를 입력해 주세요.',
    };
  }
  if (/^(test|live)_(g)?ck_/.test(key)) {
    return {
      ok: false,
      reason: '클라이언트 키(ck)는 시크릿 키가 아닙니다. "test_sk_" 또는 "live_sk_"로 시작하는 키를 입력해 주세요.',
    };
  }
  if (!/^(test|live)_sk_[A-Za-z0-9]+$/.test(key)) {
    return {
      ok: false,
      reason: '토스 시크릿 키는 "test_sk_" 또는 "live_sk_"로 시작해야 합니다.',
    };
  }
  return { ok: true };
}
