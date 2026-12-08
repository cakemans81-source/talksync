export type CaptureTargetApp = {
  pid: number;
  creationTime?: string;
  name: string;
  title: string;
  hasActiveAudio: boolean;
};

export const PCM16_SAMPLE_RATE = 16000;
export const PCM16_FRAME_SAMPLES = 1600; // 100ms @ 16kHz
export const PCM16_FRAME_BYTES = PCM16_FRAME_SAMPLES * 2; // Int16 mono

const PRIORITY_APP_KEYWORDS = [
  'discord',
  'zoom',
  'teams',
  'wechat',
  'weixin',
  'kakaotalk',
  'line',
  'slack',
  'chrome',
  'msedge',
  'whale',
  'firefox',
];

function isPriorityApp(app: CaptureTargetApp): boolean {
  const haystack = `${app.name} ${app.title}`.toLowerCase();
  return PRIORITY_APP_KEYWORDS.some((kw) => haystack.includes(kw));
}

/**
 * Splits arbitrary byte chunks (including odd-byte splits from stdout) into exact PCM16 frames.
 */
export function createPcm16FrameChunker(frameBytes = PCM16_FRAME_BYTES) {
  let pending = new Uint8Array(0);

  const push = (chunk: Uint8Array): Uint8Array[] => {
    if (chunk.length === 0) return [];
    const combined = new Uint8Array(pending.length + chunk.length);
    combined.set(pending, 0);
    combined.set(chunk, pending.length);

    const frames: Uint8Array[] = [];
    let offset = 0;
    while (offset + frameBytes <= combined.length) {
      frames.push(combined.slice(offset, offset + frameBytes));
      offset += frameBytes;
    }

    pending = combined.slice(offset);
    return frames;
  };

  const reset = () => {
    pending = new Uint8Array(0);
  };

  return { push, reset };
}

/**
 * Converts aligned 16-bit signed little-endian PCM bytes into normalized Float32 samples [-1, 1].
 */
export function pcm16LeToFloat32(frameBytes: Uint8Array): Float32Array {
  const sampleCount = Math.floor(frameBytes.byteLength / 2);
  const out = new Float32Array(sampleCount);
  const view = new DataView(frameBytes.buffer, frameBytes.byteOffset, sampleCount * 2);
  for (let i = 0; i < sampleCount; i++) {
    const s = view.getInt16(i * 2, true);
    out[i] = s < 0 ? s / 32768 : s / 32767;
  }
  return out;
}

/**
 * Converts Float32 PCM [-1, 1] into base64-encoded Int16 LE bytes.
 */
export function float32ToPcm16Base64(samples: Float32Array): string {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    view.setInt16(i * 2, int16, true);
  }

  if (typeof btoa === 'function') {
    let binary = '';
    const CHUNK = 8192;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
  }

  return Buffer.from(bytes).toString('base64');
}

export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / samples.length);
}

export function computeNormalizedLevel(samples: Float32Array): number {
  const rms = computeRms(samples);
  return Math.round(Math.min(1, rms * 6) * 100) / 100;
}

/**
 * Forwards active frames plus up to maxSilentFrames trailing silent frames after speech
 * so renderer VAD flushes cleanly and UI level meters drop back to 0 without flooding IPC during prolonged silence.
 */
export function createSilenceIpcGate(maxSilentFrames = 15, minRms = 0.002) {
  let trailingSilent = maxSilentFrames;

  const shouldForward = (rms: number): boolean => {
    if (rms >= minRms) {
      trailingSilent = 0;
      return true;
    }
    if (trailingSilent < maxSilentFrames) {
      trailingSilent += 1;
      return true;
    }
    return false;
  };

  const reset = () => {
    trailingSilent = maxSilentFrames;
  };

  return { shouldForward, reset };
}

export function parseAndSortCaptureTargets(rawJson: string): CaptureTargetApp[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const valid: CaptureTargetApp[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Record<string, unknown>;
    const pid = typeof candidate.pid === 'number' ? candidate.pid : Number(candidate.pid);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
    const title = typeof candidate.title === 'string' ? candidate.title.trim() : '';
    const hasActiveAudio = Boolean(candidate.hasActiveAudio);
    if (!name && !title) continue;
    valid.push({
      pid,
      name: name || 'unknown.exe',
      title: title || name || `PID ${pid}`,
      hasActiveAudio,
    });
  }

  return valid.sort((a, b) => {
    if (a.hasActiveAudio !== b.hasActiveAudio) {
      return a.hasActiveAudio ? -1 : 1;
    }
    const aPri = isPriorityApp(a);
    const bPri = isPriorityApp(b);
    if (aPri !== bPri) {
      return aPri ? -1 : 1;
    }
    const aLabel = (a.title || a.name).toLowerCase();
    const bLabel = (b.title || b.name).toLowerCase();
    return aLabel.localeCompare(bLabel);
  });
}
