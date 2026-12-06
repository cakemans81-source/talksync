'use client';

import { GoogleGenAI } from '@google/genai';
import { GEMINI_TTS_MODEL_ID } from './geminiModels';

// ─────────────────────────────────────────────
// TTS 합성 — Gemini TTS (gemini-3.8-flash-lite-tts) → WAV
// ArrayBuffer를 반환하고, 재생/라우팅은 호출 측이 담당한다.
// ─────────────────────────────────────────────

export type TTSEngine = 'gemini';

// ── Gemini TTS ────────────────────────────────
// gemini-3.8-flash-lite-tts — @google/genai Interactions API
// unary 요청은 기본 WAV(audio/wav, RIFF 헤더 포함)를 반환; raw PCM fallback도 WAV로 래핑

// PCM LINEAR16 raw bytes → WAV file ArrayBuffer
function pcmToWav(pcm: ArrayBuffer, sampleRate = 24000, channels = 1, bitsPerSample = 16): ArrayBuffer {
  const data = new Uint8Array(pcm);
  const wav = new ArrayBuffer(44 + data.byteLength);
  const v = new DataView(wav);
  const str = (off: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  str(0,  'RIFF');
  v.setUint32(4,  36 + data.byteLength, true);
  str(8,  'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1,  true);                                         // PCM
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * channels * bitsPerSample / 8, true);  // ByteRate
  v.setUint16(32, channels * bitsPerSample / 8, true);               // BlockAlign
  v.setUint16(34, bitsPerSample, true);
  str(36, 'data');
  v.setUint32(40, data.byteLength, true);
  new Uint8Array(wav, 44).set(data);
  return wav;
}

export async function synthesizeGeminiTTS(
  text: string,
  voice: string,
  apiKey: string
): Promise<ArrayBuffer | null> {
  if (!text.trim()) return null;
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) throw new Error('Gemini API 키가 필요합니다.');

  const ai = new GoogleGenAI({ apiKey: trimmedKey, httpOptions: { apiVersion: 'v1beta' } });
  const interaction = await ai.interactions.create({
    model: GEMINI_TTS_MODEL_ID,
    input: [{
      type: 'user_input',
      content: [{ type: 'text', text }],
    }],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [{ voice: voice || 'Aoede' }],
    },
    store: false,
  });

  const b64 = interaction.output_audio?.data;
  if (!b64) throw new Error('Gemini TTS: 오디오 데이터 없음');

  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

  // Unary Gemini 3.8 TTS returns audio/wav with RIFF header by default
  if (bytes.length >= 4 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
    return bytes.buffer;
  }
  return pcmToWav(bytes.buffer);
}
