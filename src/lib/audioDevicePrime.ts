'use client';

let inFlightPrime: Promise<void> | null = null;

/**
 * Device enumeration is read-only by default. Callers may request microphone access
 * for an explicit microphone setup action or the native desktop setup flow.
 * Concurrent label requests share one temporary stream.
 */
export async function enumerateAudioDevicesSafely(
  { requestMicrophonePermission = false }: { requestMicrophonePermission?: boolean } = {},
): Promise<MediaDeviceInfo[]> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return [];
  }

  let devices = await navigator.mediaDevices.enumerateDevices();
  const inputs = devices.filter((device) => device.kind === 'audioinput');
  const needsLabelPrime = requestMicrophonePermission && inputs.every((device) => !device.label);

  if (needsLabelPrime && typeof navigator.mediaDevices.getUserMedia === 'function') {
    if (!inFlightPrime) {
      inFlightPrime = (async () => {
        let stream: MediaStream | null = null;
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch {
          // 권한 거부 또는 마이크 없음 — 라벨 없이 계속 진행
        } finally {
          stream?.getTracks().forEach((t) => t.stop());
          inFlightPrime = null;
        }
      })();
    }
    await inFlightPrime;
    devices = await navigator.mediaDevices.enumerateDevices();
  }

  return devices;
}
