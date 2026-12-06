import {
  GEMINI_LIVE_TRANSLATE_CONTEXT_WINDOW_COMPRESSION,
  GEMINI_LIVE_TRANSLATE_MODEL,
  normalizeGeminiLiveTranslateModel,
} from './geminiModels';

export const WS_ENDPOINT_API_KEY =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

export const WS_ENDPOINT_CONSTRAINED =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

/** Gemini 4 Live Translate: speechConfig 생략 시 화자 본인 목소리 실시간 복제 */
export const LIVE_VOICE_AUTO_CLONE = 'auto';

export type LiveAuthCredentials = {
  apiKey?: string;
  ephemeralToken?: string;
};

export type LiveSetupOptions = {
  model?: string;
  voiceName?: string;
  translationTargetLanguageCode?: string;
  echoTargetLanguage?: boolean;
  systemInstruction?: string;
  resumptionHandle?: string | null;
  enableInputTranscription?: boolean;
  enableOutputTranscription?: boolean;
};

export type LiveTranscription = {
  text?: string;
  languageCode?: string;
  finished?: boolean;
};

export type LiveServerMessage = {
  setupComplete?: Record<string, never>;
  goAway?: {
    timeLeft?: string;
  };
  sessionResumptionUpdate?: {
    newHandle?: string;
    resumable?: boolean;
  };
  serverContent?: {
    modelTurn?: {
      parts?: Array<{
        inlineData?: {
          mimeType: string;
          data: string;
        };
        text?: string;
      }>;
    };
    inputTranscription?: LiveTranscription;
    outputTranscription?: LiveTranscription;
    turnComplete?: boolean;
    generationComplete?: boolean;
    interrupted?: boolean;
  };
};

export type LiveTranscriptEvent = {
  turnId: string;
  sourceText: string;
  translatedText: string;
  sourceLangCode?: string;
  targetLangCode?: string;
  isFinal: boolean;
};

export type LiveMessageDispatch = {
  setupComplete: boolean;
  resumptionHandle?: string;
  goAwayDelayMs?: number;
  interrupted: boolean;
  audioChunks: string[];
  audioSampleRate?: number;
  transcriptEvent?: LiveTranscriptEvent;
  turnComplete: boolean;
};

export function buildLiveWebSocketUrl({ apiKey, ephemeralToken }: LiveAuthCredentials): string {
  const token = ephemeralToken?.trim();
  if (token) {
    return `${WS_ENDPOINT_CONSTRAINED}?access_token=${encodeURIComponent(token)}`;
  }

  const key = apiKey?.trim();
  if (key) {
    return `${WS_ENDPOINT_API_KEY}?key=${encodeURIComponent(key)}`;
  }

  throw new Error('Gemini API 키 또는 세션 토큰이 필요합니다.');
}

export function buildLiveSetupMessage(opts: LiveSetupOptions) {
  const targetLangCode = opts.translationTargetLanguageCode?.trim();
  const systemInstructionText = opts.systemInstruction?.trim();
  const resumptionHandle = opts.resumptionHandle?.trim();
  const voice = opts.voiceName?.trim();

  const generationConfig = {
    responseModalities: ['AUDIO'] as const,
    ...(targetLangCode && {
      translationConfig: {
        targetLanguageCode: targetLangCode,
        echoTargetLanguage: opts.echoTargetLanguage ?? false,
      },
    }),
    ...(voice &&
      voice !== LIVE_VOICE_AUTO_CLONE && {
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: voice,
            },
          },
        },
      }),
  };

  return {
    setup: {
      model: opts.model ? normalizeGeminiLiveTranslateModel(opts.model) : GEMINI_LIVE_TRANSLATE_MODEL,
      generationConfig,
      contextWindowCompression: GEMINI_LIVE_TRANSLATE_CONTEXT_WINDOW_COMPRESSION,
      sessionResumption: resumptionHandle ? { handle: resumptionHandle } : {},
      ...(opts.enableInputTranscription !== false && { inputAudioTranscription: {} }),
      ...(opts.enableOutputTranscription !== false && { outputAudioTranscription: {} }),
      ...(systemInstructionText && {
        systemInstruction: {
          parts: [{ text: systemInstructionText }],
        },
      }),
    },
  };
}

/**
 * Parse protobuf Duration strings ("30s", "12.5s", "500ms") into handover delay ms.
 */
export function parseGoAwayDelayMs(timeLeft?: string): number {
  if (!timeLeft) return 200;
  const trimmed = timeLeft.trim();

  let ms = NaN;
  if (trimmed.endsWith('ms')) {
    ms = parseFloat(trimmed.slice(0, -2));
  } else if (trimmed.endsWith('s')) {
    ms = parseFloat(trimmed.slice(0, -1)) * 1000;
  }

  if (!Number.isFinite(ms) || ms <= 3000) {
    return 200;
  }
  return Math.max(200, Math.min(ms - 2500, 4000));
}

export function createLiveMessageProcessor(turnPrefix = 'turn') {
  let turnSeq = 0;
  let inputAcc = '';
  let outputAcc = '';
  let fallbackPartTextAcc = '';
  let hasOutputTranscription = false;
  let latestInputLang: string | undefined;
  let latestOutputLang: string | undefined;
  let latestResumptionHandle: string | null = null;

  const currentTurnId = () => `${turnPrefix}-${turnSeq}`;

  const resetTurn = () => {
    inputAcc = '';
    outputAcc = '';
    fallbackPartTextAcc = '';
    hasOutputTranscription = false;
    latestInputLang = undefined;
    latestOutputLang = undefined;
  };

  const processMessage = (msg: LiveServerMessage): LiveMessageDispatch => {
    const dispatch: LiveMessageDispatch = {
      setupComplete: msg.setupComplete !== undefined,
      interrupted: false,
      audioChunks: [],
      turnComplete: false,
    };

    if (msg.sessionResumptionUpdate) {
      const { resumable, newHandle } = msg.sessionResumptionUpdate;
      if (resumable === true && typeof newHandle === 'string' && newHandle.length > 0) {
        latestResumptionHandle = newHandle;
        dispatch.resumptionHandle = newHandle;
      }
    }

    if (msg.goAway) {
      dispatch.goAwayDelayMs = parseGoAwayDelayMs(msg.goAway.timeLeft);
    }

    if (msg.serverContent) {
      const {
        modelTurn,
        inputTranscription,
        outputTranscription,
        turnComplete,
        interrupted,
      } = msg.serverContent;

      if (interrupted) {
        resetTurn();
        turnSeq += 1;
        dispatch.interrupted = true;
        return dispatch;
      }

      let hadTextUpdate = false;

      if (modelTurn?.parts) {
        for (const part of modelTurn.parts) {
          if (part.inlineData?.mimeType?.startsWith('audio/pcm') && part.inlineData.data) {
            dispatch.audioChunks.push(part.inlineData.data);
            const rateMatch = /rate=(\d+)/i.exec(part.inlineData.mimeType);
            if (rateMatch) {
              const parsedRate = Number(rateMatch[1]);
              if (Number.isFinite(parsedRate) && parsedRate > 0) {
                dispatch.audioSampleRate = parsedRate;
              }
            }
          }
          if (part.text) {
            fallbackPartTextAcc += part.text;
            hadTextUpdate = true;
          }
        }
      }

      if (inputTranscription?.languageCode) {
        latestInputLang = inputTranscription.languageCode;
      }
      if (inputTranscription?.text) {
        inputAcc += inputTranscription.text;
        hadTextUpdate = true;
      }

      if (outputTranscription?.languageCode) {
        latestOutputLang = outputTranscription.languageCode;
      }
      if (outputTranscription?.text) {
        outputAcc += outputTranscription.text;
        hasOutputTranscription = true;
        hadTextUpdate = true;
      }

      const sourceText = inputAcc.trim();
      const translatedText = (hasOutputTranscription ? outputAcc : fallbackPartTextAcc).trim();

      if (turnComplete) {
        dispatch.turnComplete = true;
        if (sourceText || translatedText) {
          dispatch.transcriptEvent = {
            turnId: currentTurnId(),
            sourceText,
            translatedText,
            ...(latestInputLang && { sourceLangCode: latestInputLang }),
            ...(latestOutputLang && { targetLangCode: latestOutputLang }),
            isFinal: true,
          };
        }
        resetTurn();
        turnSeq += 1;
      } else if (hadTextUpdate && (sourceText || translatedText)) {
        dispatch.transcriptEvent = {
          turnId: currentTurnId(),
          sourceText,
          translatedText,
          ...(latestInputLang && { sourceLangCode: latestInputLang }),
          ...(latestOutputLang && { targetLangCode: latestOutputLang }),
          isFinal: false,
        };
      }
    }

    return dispatch;
  };

  return {
    processMessage,
    resetTurn,
    getResumptionHandle: () => latestResumptionHandle,
  };
}

export type HandoverAudioChunk = {
  base64: string;
  rate: number;
};

/**
 * Bounded ring buffer (~3s of PCM chunks at ~40ms/chunk) that captures live audio
 * while the Gemini WebSocket rotates during token renewal or goAway handover.
 */
export function createHandoverAudioBuffer(maxChunks = 75) {
  const cap = Math.max(1, Math.floor(maxChunks));
  let buffering = false;
  let queue: HandoverAudioChunk[] = [];

  return {
    startBuffering(): void {
      buffering = true;
    },
    stopAndClear(): void {
      buffering = false;
      queue = [];
    },
    isBuffering(): boolean {
      return buffering;
    },
    push(chunk: HandoverAudioChunk): void {
      if (!buffering || !chunk.base64) return;
      if (queue.length >= cap) {
        queue.shift();
      }
      queue.push(chunk);
    },
    drain(): HandoverAudioChunk[] {
      buffering = false;
      const out = queue;
      queue = [];
      return out;
    },
    size(): number {
      return queue.length;
    },
  };
}
