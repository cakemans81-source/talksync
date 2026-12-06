'use client';

import { GoogleGenAI } from '@google/genai';
import { GEMINI_KEY_VALIDATION_MODEL_ID } from './geminiModels';

// ─────────────────────────────────────────────
// Gemini API 키 유효성 검증 — 클라이언트 직접 호출 (BYOK)
// 경량 모델에 최소 요청('hi')을 보내 키가 동작하는지만 확인한다.
// 실시간 통역은 useGeminiLive(Live Translate WebSocket)가 담당.
// ─────────────────────────────────────────────

export async function validateGeminiKey(apiKey: string): Promise<boolean> {
  const trimmed = apiKey.trim();
  if (!trimmed) return false;
  try {
    const ai = new GoogleGenAI({ apiKey: trimmed, httpOptions: { apiVersion: 'v1beta' } });
    await ai.interactions.create({
      model: GEMINI_KEY_VALIDATION_MODEL_ID,
      input: 'hi',
      store: false,
    });
    return true;
  } catch {
    return false;
  }
}
