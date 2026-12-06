'use client';

import { GoogleGenAI } from '@google/genai';
import { GEMINI_SUMMARY_MODEL_ID } from './geminiModels';
import {
  buildMeetingSummaryPrompt,
  extractInteractionOutputText,
  type TranscriptTurnInput,
} from './meetingMinutes';
import { getSupabaseClient } from './supabase';

export type MeetingSummaryResult =
  | {
      ok: true;
      summary: string;
      model: string;
      via: 'managed' | 'byok';
    }
  | {
      ok: false;
      code: string;
      error: string;
    };

async function summarizeViaByok(apiKey: string, prompt: string): Promise<MeetingSummaryResult> {
  try {
    const ai = new GoogleGenAI({ apiKey: apiKey.trim(), httpOptions: { apiVersion: 'v1beta' } });
    const interaction = await ai.interactions.create({
      model: GEMINI_SUMMARY_MODEL_ID,
      input: prompt,
      store: false,
    });
    const summary = extractInteractionOutputText(interaction);
    if (!summary) {
      return { ok: false, code: 'EMPTY_SUMMARY', error: 'AI 요약 응답이 비어 있습니다.' };
    }
    return { ok: true, summary, model: GEMINI_SUMMARY_MODEL_ID, via: 'byok' };
  } catch (err) {
    return {
      ok: false,
      code: 'BYOK_SUMMARY_FAILED',
      error: err instanceof Error ? err.message : 'BYOK AI 회의록 요약 생성에 실패했습니다.',
    };
  }
}

export async function requestMeetingSummary({
  turns,
  outputLanguageLabel,
  domainLabel,
  authMode,
  apiKey,
}: {
  turns: readonly TranscriptTurnInput[];
  outputLanguageLabel: string;
  domainLabel?: string;
  authMode: 'managed' | 'byok';
  apiKey?: string;
}): Promise<MeetingSummaryResult> {
  if (turns.length === 0) {
    return { ok: false, code: 'NO_TURNS', error: '요약할 통역 대본이 아직 없습니다.' };
  }

  const prompt = buildMeetingSummaryPrompt(turns, {
    outputLanguageLabel,
    domainLabel,
  });

  if (authMode === 'managed') {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (supabaseUrl && anonKey) {
      try {
        const supabase = getSupabaseClient();
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (session?.access_token) {
          const res = await fetch(`${supabaseUrl}/functions/v1/summarize-transcript`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.access_token}`,
              apikey: anonKey,
            },
            body: JSON.stringify({ prompt }),
          });

          const json = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            summary?: string;
            model?: string;
            code?: string;
            error?: string;
          };

          if (res.ok && json.ok && typeof json.summary === 'string') {
            return {
              ok: true,
              summary: json.summary,
              model: json.model || GEMINI_SUMMARY_MODEL_ID,
              via: 'managed',
            };
          }

          if (json.code === 'GEMINI_KEY_MISSING' && apiKey?.trim()) {
            return await summarizeViaByok(apiKey, prompt);
          }

          return {
            ok: false,
            code: json.code || `HTTP_${res.status}`,
            error: json.error || `AI 회의록 요약 요청 실패 (${res.status})`,
          };
        }
      } catch (err) {
        if (apiKey?.trim()) {
          return await summarizeViaByok(apiKey, prompt);
        }
        return {
          ok: false,
          code: 'NETWORK_ERROR',
          error: err instanceof Error ? err.message : '요약 서버 연결에 실패했습니다.',
        };
      }
    }
  }

  if (apiKey?.trim()) {
    return await summarizeViaByok(apiKey, prompt);
  }

  return {
    ok: false,
    code: 'AUTH_REQUIRED',
    error: 'AI 회의록 요약을 생성하려면 로그인(시간권 모드) 또는 개인 Gemini API 키가 필요합니다.',
  };
}
