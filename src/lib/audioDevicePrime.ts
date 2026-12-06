'use client';

let inFlightPrime: Promise<void> | null = null;

/**
 * Enumerates browser audio devices without repeatedly opening/closing microphone hardware.
 * Multiple studio hooks mount at the same time; concurrent prime requests share one promise,
 * and `getUserMedia` is skipped whenever device labels are already readable.
 */
export async function enumerateAudioDevicesSafely(): Promise<MediaDeviceInfo[]> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return [];
  }

  let devices = await navigator.mediaDevices.enumerateDevices();
  const needsLabelPrime = devices.length > 0 && devices.every((d) => !d.label);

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
