import { enumerateAudioDevicesSafely } from '@/lib/audioDevicePrime';
import { isVirtualAudioDevice } from '@/lib/audioDeviceBinding';

// ─────────────────────────────────────────────
// 가상 오디오 장치 감지
//
// VB-Cable (Windows) / BlackHole (macOS) / Voicemeeter / Soundflower 등
// 장치 라벨에서 가상 오디오 드라이버 키워드를 검색
// ─────────────────────────────────────────────
export async function detectVirtualAudioDevice(): Promise<boolean> {
  try {
    const devices = await enumerateAudioDevicesSafely({
      requestMicrophonePermission: window.electronAPI?.isElectron === true,
    });
    return devices.some(isVirtualAudioDevice);
  } catch {
    return false;
  }
}
