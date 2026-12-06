'use client';

import { GoogleGenAI } from '@google/genai';
import { GEMINI_TTS_MODEL_ID } from './geminiModels';

// ─────────────────────────────────────────────
// TTS 합성 — 프리미엄 모드(커스텀 TTS)용 엔진 2종
//   - Gemini TTS (gemini-3.8-flash-lite-tts)          → WAV
//   - ElevenLabs (eleven_multilingual_v2, API 키 필요) → MP3
// 모두 ArrayBuffer를 반환하고, 재생/라우팅은 호출 측이 담당한다.
// ─────────────────────────────────────────────

export type TTSEngine = 'gemini' | 'elevenlabs';

// ── ElevenLabs TTS ────────────────────────────
// eleven_multilingual_v2 모델 — 다국어 자동 지원, API 키 필요

// GET /v1/voices 응답 타입 (필요한 필드만)
export type ElevenLabsVoice = {
  voice_id: string;
  name: string;
  category: string; // 'premade' | 'cloned' | 'generated' | ...
  preview_url?: string; // 미리 듣기 MP3 URL (ElevenLabs CDN)
  labels: Partial<{
    accent: string;
    description: string;
    age: string;
    gender: string;
    use_case: string;
  }>;
};

// voice 메타데이터 → UI 라벨 조합 (최대 3개 태그)
export function buildElevenLabsLabel(v: ElevenLabsVoice): string {
  const tags = [v.labels.accent, v.labels.use_case, v.labels.description]
    .filter(Boolean)
    .map((s) => s!.charAt(0).toUpperCase() + s!.slice(1))
    .join(' · ');
  return tags ? `${v.name} — ${tags}` : v.name;
}

// GET https://api.elevenlabs.io/v1/voices
// API 키가 틀렸거나 네트워크 오류 시 throw — 호출 측에서 catch 후 폴백
export async function fetchElevenLabsVoices(apiKey: string): Promise<ElevenLabsVoice[]> {
  const res = await fetch('https://api.elevenlabs.io/v1/voices', {
    headers: { 'xi-api-key': apiKey },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ElevenLabs 인증 실패 (${res.status}): ${body.slice(0, 80)}`);
  }
  const data = await res.json();
  // voices 배열을 name 기준으로 오름차순 정렬
  return (data.voices as ElevenLabsVoice[]).sort((a, b) => a.name.localeCompare(b.name));
}

// 하드코딩 폴백 프리셋 — API 패치 실패 시 렌더링
export const ELEVENLABS_VOICE_PRESETS: { id: string; label: string }[] = [
  { id: '21m00Tcm4TlvDq8ikWAM', label: 'Rachel — American · Narration · Calm' },
  { id: 'pNInz6obpgDQGcFmaJgB', label: 'Adam — American · Narration · Deep'   },
  { id: 'EXAVITQu4vr4xnSDxMaL', label: 'Bella — American · Narration · Soft'  },
  { id: 'ErXwobaYiN019PkySvjV', label: 'Antoni — American · Narration · Well-rounded' },
  { id: 'VR6AewLTigWG4xSOukaG', label: 'Arnold — American · Narration · Crisp' },
  { id: 'ThT5KcBeYPX3keUQqHPh', label: 'Dorothy — British · Narration · Pleasant' },
];

export async function synthesizeElevenLabsTTS(
  text: string,
  voiceId: string,
  apiKey: string
): Promise<ArrayBuffer | null> {
  if (!text.trim()) return null;

  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'xi-api-key': apiKey,
      'Accept': 'audio/mpeg',
    },
    body: JSON.stringify({
      text,
      model_id: 'eleven_multilingual_v2',
      voice_settings: { stability: 0.5, similarity_boost: 0.75 },
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`ElevenLabs ${res.status}: ${body.slice(0, 120)}`);
  }
  return res.arrayBuffer();
}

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
