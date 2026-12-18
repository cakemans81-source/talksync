'use client';

import { isDeviceMatchingDefaultAlias, isPhysicalOutputDevice } from './audioDeviceBinding';
import { float32ToPcm16LeBase64 } from './directPcmStream';
import { isKoreanUi } from './studioI18n';

export type TeamsCableAudio = {
  readonly sinkId: string;
  stop(): void;
  setVolume(percent: number): void;
};

type Options = {
  inputId: string;
  outputId: string;
  volume: number;
  onChunk: (chunk: { pcmBase64: string; level: number; streamEnded?: boolean }) => void;
  onEnded: (reason: string) => void;
};

type RoutedContext = AudioContext & {
  readonly sinkId: string;
  setSinkId(id: string): Promise<void>;
};

const cableB = /^(?:\d+-\s*)?CABLE-B\s+Output\s*\((?:\d+-\s*)?VB-Audio\s+Virtual\s+Cable\s+B\)$/i;

function monitorId(devices: MediaDeviceInfo[], outputId: string): string | undefined {
  const speakers = devices.filter(d => d.label.trim() && isPhysicalOutputDevice(d));
  if (outputId && outputId !== 'default') {
    return speakers.find(d => d.deviceId === outputId)?.deviceId;
  }
  // Pin a concrete sink even for "default". A later Windows default change must
  // never silently switch the original speech to either cable.
  const alias = devices.find(d => d.kind === 'audiooutput' && d.deviceId === 'default');
  if (!alias?.label.trim()) return;
  const matches = speakers.filter(d => isDeviceMatchingDefaultAlias(d, alias));
  const grouped = matches.filter(d => alias.groupId && d.groupId === alias.groupId);
  if (grouped.length === 1) return grouped[0].deviceId;
  if (matches.length === 1) return matches[0].deviceId;
}

// Retain the original 2.5 s pause threshold with 50 ms audio packets.
const SILENT_PACKETS = 50;
function makeReceiver(onChunk: Options['onChunk']) {
  let quiet = SILENT_PACKETS;
  return (samples: Float32Array) => {
    let sum = 0;
    for (const sample of samples) sum += sample * sample;
    const rms = Math.sqrt(sum / samples.length);
    if (rms >= 0.0006) quiet = 0;
    else if (quiet === SILENT_PACKETS) return;
    else quiet++;
    onChunk({
      pcmBase64: float32ToPcm16LeBase64(samples),
      level: Math.round(Math.min(1, rms * 6) * 100) / 100,
      ...(quiet === SILENT_PACKETS && { streamEnded: true }),
    });
  };
}

export async function openTeamsCableAudio({
  inputId, outputId, volume, onChunk, onEnded,
}: Options): Promise<TeamsCableAudio> {
  const media = navigator.mediaDevices;
  const ko = isKoreanUi();
  const inputError = ko ? '듣기용 CABLE-B Output을 확인해 주세요.' : 'Check CABLE-B Output for listening.';
  const outputError = ko ? '원음을 들을 실제 스피커나 헤드폰을 선택해 주세요.' : 'Select a physical speaker or headphones for monitoring.';
  const lost = ko ? '듣기 장치 연결이 끊어졌습니다.' : 'The listening device disconnected.';
  const hasInput = (devices: MediaDeviceInfo[]) => devices.some(d =>
    d.kind === 'audioinput' && d.deviceId === inputId && cableB.test(d.label.trim()));
  const devices = await media.enumerateDevices();
  if (!inputId || inputId === 'default' || inputId === 'communications' || !hasInput(devices)) {
    throw new Error(inputError);
  }
  const sinkId = monitorId(devices, outputId);
  if (!sinkId) throw new Error(outputError);

  const stream = await media.getUserMedia({
    audio: {
      deviceId: { exact: inputId },
      echoCancellation: { exact: false },
      noiseSuppression: { exact: false },
      autoGainControl: { exact: false },
    },
    video: false,
  });
  const [track] = stream.getAudioTracks();
  let ctx: RoutedContext | undefined;
  let monitor: GainNode | undefined;
  let tap: AudioWorkletNode | undefined;
  let stopped = false;
  const events = new AbortController();
  const stop = () => {
    if (stopped) return;
    stopped = true;
    events.abort();
    if (tap) {
      tap.port.onmessage = null;
      tap.port.close();
      tap.disconnect();
    }
    monitor?.disconnect();
    stream.getTracks().forEach(t => t.stop());
    void ctx?.close().catch(() => {});
  };
  const end = () => {
    if (stopped) return;
    stop();
    onEnded(lost);
  };
  const setVolume = (percent: number) => {
    if (!stopped && monitor) {
      monitor.gain.value = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) / 100 : 0;
    }
  };
  const validTrack = () => {
    if (!track || track.readyState !== 'live' || !cableB.test(track.label.trim())) return false;
    const settings = track.getSettings();
    return settings.deviceId === inputId && !settings.echoCancellation &&
      !settings.autoGainControl && !settings.noiseSuppression;
  };
  const checkRoute = async () => {
    const current = await media.enumerateDevices();
    if (!validTrack() || !hasInput(current) || ctx?.sinkId !== sinkId ||
        monitorId(current, sinkId) !== sinkId) throw new Error(lost);
  };

  try {
    if (!validTrack()) throw new Error(inputError);
    ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' }) as RoutedContext;
    if (!ctx.setSinkId) throw new Error(outputError);
    await ctx.setSinkId(sinkId);
    if (ctx.sinkId !== sinkId) throw new Error(outputError);
    await ctx.audioWorklet.addModule('/cable-rx-worklet.js');
    if (ctx.state === 'suspended') await ctx.resume();
    if (ctx.state !== 'running' || ctx.sampleRate !== 48000) throw new Error(lost);
    await checkRoute();

    const source = ctx.createMediaStreamSource(stream);
    monitor = ctx.createGain();
    setVolume(volume);
    source.connect(monitor);
    monitor.connect(ctx.destination);

    // A separate branch upstream of monitor gain keeps 0% original and
    // simultaneous dubbing from attenuating the PCM sent to the translator.
    tap = new AudioWorkletNode(ctx, 'talksync-cable-rx');
    const mute = ctx.createGain();
    mute.gain.value = 0;
    source.connect(tap);
    tap.connect(mute);
    mute.connect(ctx.destination);
    const receive = makeReceiver(onChunk);
    tap.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      if (stopped) return;
      if (ctx?.sinkId !== sinkId || !validTrack() || !(data instanceof Float32Array) || data.length !== 800) {
        return end();
      }
      receive(data);
    };

    const opts = { signal: events.signal };
    track.addEventListener('ended', end, opts);
    track.addEventListener('mute', end, opts);
    tap.addEventListener('processorerror', end, opts);
    ctx.addEventListener('sinkchange', () => { if (ctx?.sinkId !== sinkId) end(); }, opts);
    ctx.addEventListener('statechange', () => { if (ctx?.state !== 'running') end(); }, opts);
    media.addEventListener('devicechange', () => { void checkRoute().catch(end); }, opts);
    return { sinkId, stop, setVolume };
  } catch (error) {
    stop();
    throw error;
  }
}
