/**
 * Unit tests for src/lib/liveAudioDsp.ts against the REAL production module.
 * Run: node src/lib/liveAudioDsp.test.mjs
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..', '..');
const require = createRequire(import.meta.url);

const outDir = mkdtempSync(join(tmpdir(), 'talksync-live-dsp-'));
let failed = 0;

function assert(name, cond) {
  if (!cond) {
    console.error('FAIL:', name);
    failed += 1;
  } else {
    console.log('PASS:', name);
  }
}

function encodeInt16Base64(samples) {
  const buf = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, int16)), i * 2);
  }
  return buf.toString('base64');
}

function decodeInt16Base64(b64) {
  const buf = Buffer.from(b64, 'base64');
  const out = new Float32Array(Math.floor(buf.length / 2));
  for (let i = 0; i < out.length; i += 1) {
    const s = buf.readInt16LE(i * 2);
    out[i] = s < 0 ? s / 32768 : s / 32767;
  }
  return out;
}

function rms(arr) {
  let sum = 0;
  for (let i = 0; i < arr.length; i += 1) sum += arr[i] * arr[i];
  return Math.sqrt(sum / arr.length);
}

try {
  execFileSync(
    process.execPath,
    [
      require.resolve('typescript/bin/tsc'),
      join(rootDir, 'src', 'lib', 'liveAudioDsp.ts'),
      '--outDir',
      outDir,
      '--module',
      'commonjs',
      '--target',
      'es2020',
      '--skipLibCheck',
      '--esModuleInterop',
    ],
    { stdio: 'pipe' }
  );

  const {
    LIVE_INITIAL_JITTER_BUFFER_SEC,
    selectAdaptivePlaybackRate,
    trimExcessSilenceForCatchup,
    computeChunkScheduleTiming,
    computeEffectiveSpeechThreshold,
    applyBurstStartSoftFadeIn,
    createNoisePumpingSuppressor,
    createPcm16Base64Conditioner,
  } = require(join(outDir, 'liveAudioDsp.js'));

  assert(
    'computeEffectiveSpeechThreshold raises threshold during idle RX ducking and lowers during active speech',
    computeEffectiveSpeechThreshold({
      baseRms: 0.0014,
      duckedRms: 0.014,
      isDucked: false,
      currentlyStreaming: false,
    }) === 0.0014 &&
      computeEffectiveSpeechThreshold({
        baseRms: 0.0014,
        duckedRms: 0.014,
        isDucked: true,
        currentlyStreaming: false,
      }) === 0.014 &&
      Math.abs(
        computeEffectiveSpeechThreshold({
          baseRms: 0.0014,
          duckedRms: 0.014,
          isDucked: true,
          currentlyStreaming: true,
        }) - 0.0035
      ) < 1e-9
  );

  assert(
    'LIVE_INITIAL_JITTER_BUFFER_SEC is tuned to 0.18 (180ms)',
    Math.abs(LIVE_INITIAL_JITTER_BUFFER_SEC - 0.18) < 1e-9
  );

  assert(
    'selectAdaptivePlaybackRate always locks at 1.0x to prevent pitch warble',
    selectAdaptivePlaybackRate(0) === 1.0 &&
      selectAdaptivePlaybackRate(2.0) === 1.0 &&
      selectAdaptivePlaybackRate(5.0) === 1.0
  );

  const burst = computeChunkScheduleTiming({ currentTime: 10.0, nextPlayTime: 9.8 });
  assert(
    'burst start schedules at currentTime + 0.18 with isBurstStart=true and rate=1.0',
    Math.abs(burst.startAt - 10.18) < 1e-6 &&
      burst.isBurstStart === true &&
      burst.resetBacklog === false &&
      burst.rate === 1.0
  );

  const contiguous = computeChunkScheduleTiming({ currentTime: 10.02, nextPlayTime: 10.2 });
  assert(
    'contiguous chunk stitches at nextPlayTime with isBurstStart=false',
    Math.abs(contiguous.startAt - 10.2) < 1e-6 &&
      contiguous.isBurstStart === false &&
      contiguous.resetBacklog === false &&
      contiguous.rate === 1.0
  );

  const overflow = computeChunkScheduleTiming({ currentTime: 10.0, nextPlayTime: 22.5 });
  assert(
    'backlog > 12s resets queue cleanly with new burst start',
    Math.abs(overflow.startAt - 10.18) < 1e-6 &&
      overflow.isBurstStart === true &&
      overflow.resetBacklog === true
  );

  // trimExcessSilenceForCatchup tests
  const silentLong = new Float32Array(7200); // 300ms @ 24kHz zeros
  const untouchedLowBacklog = trimExcessSilenceForCatchup(silentLong, 24000, 2.0);
  assert(
    'trimExcessSilenceForCatchup leaves audio untouched when backlogSec <= 3.5',
    untouchedLowBacklog === silentLong
  );

  const voicedWave = new Float32Array(4800); // 200ms @ 24kHz sine wave
  for (let i = 0; i < voicedWave.length; i += 1) {
    voicedWave[i] = 0.25 * Math.sin((2 * Math.PI * 300 * i) / 24000);
  }
  const keptVoice = trimExcessSilenceForCatchup(voicedWave, 24000, 5.0);
  assert(
    'trimExcessSilenceForCatchup preserves voiced frames 100% even under high backlog',
    keptVoice.length === voicedWave.length && Math.abs(rms(keptVoice) - rms(voicedWave)) < 1e-6
  );

  const trimmedSilence = trimExcessSilenceForCatchup(silentLong, 24000, 5.0);
  const allFinite = Array.prototype.every.call(trimmedSilence, (v) => Number.isFinite(v));
  assert(
    'trimExcessSilenceForCatchup compresses excess dead air (>40ms) under high backlog without NaNs',
    trimmedSilence.length > 0 && trimmedSilence.length < silentLong.length && trimmedSilence.length <= 1920 && allFinite
  );

  const inputSamples = new Float32Array(480).fill(0.5);
  const faded = applyBurstStartSoftFadeIn(inputSamples, 24000, 8);
  assert(
    'applyBurstStartSoftFadeIn ramps 0 -> 1 over 192 samples @ 24kHz without mutating input',
    faded[0] === 0 &&
      Math.abs(faded[96] - 0.25) < 0.01 &&
      Math.abs(faded[191] - 0.5) < 1e-6 &&
      faded[192] === 0.5 &&
      faded[479] === 0.5 &&
      inputSamples[0] === 0.5
  );

  const suppressor = createNoisePumpingSuppressor({ sampleRate: 16000 });
  const hissChunk = new Float32Array(1600);
  for (let i = 0; i < hissChunk.length; i += 1) {
    hissChunk[i] = Math.sin(i * 0.7) * 0.00099; // rms ~ 0.0007
  }
  const supHiss = suppressor.processChunk(hissChunk);
  assert(
    'noise pumping suppressor attenuates low-level AGC hiss (>70% RMS reduction)',
    rms(supHiss) < rms(hissChunk) * 0.3
  );

  const speechChunk = new Float32Array(1600);
  for (let i = 0; i < speechChunk.length; i += 1) {
    speechChunk[i] = Math.cos(i * 0.2) * 0.07; // rms ~ 0.05, speechChunk[0] = 0.07
  }
  const supSpeech = suppressor.processChunk(speechChunk);
  let tailMatch = true;
  for (let i = 64; i < speechChunk.length; i += 1) {
    if (Math.abs(supSpeech[i] - speechChunk[i]) > 1e-6) {
      tailMatch = false;
      break;
    }
  }
  assert(
    'noise pumping suppressor opens within 4ms (64 samples @ 16kHz) to exact unity gain on speech',
    Math.abs(supSpeech[0]) < Math.abs(speechChunk[0]) && tailMatch
  );

  const conditioner = createPcm16Base64Conditioner({ sampleRate: 16000, highPassHz: 80 });
  // Feed 2 frames of 440Hz + heavy 15Hz rumble + DC offset so biquad settles
  const frameLen = 1600;
  let lastDecoded = new Float32Array(0);
  for (let f = 0; f < 3; f += 1) {
    const raw = new Float32Array(frameLen);
    for (let i = 0; i < frameLen; i += 1) {
      const t = (f * frameLen + i) / 16000;
      raw[i] = 0.05 + 0.05 * Math.sin(2 * Math.PI * 15 * t) + 0.1 * Math.sin(2 * Math.PI * 440 * t);
    }
    const processedB64 = conditioner.processBase64(encodeInt16Base64(raw));
    lastDecoded = decodeInt16Base64(processedB64);
  }
  let sumMean = 0;
  for (let i = 0; i < lastDecoded.length; i += 1) sumMean += lastDecoded[i];
  const meanAfter = sumMean / lastDecoded.length;
  assert(
    'PCM16 base64 conditioner strips DC/sub-bass rumble while keeping speech energy',
    Math.abs(meanAfter) < 0.005 && rms(lastDecoded) > 0.055
  );

  conditioner.reset();
  const quietRaw = new Float32Array(1600);
  for (let i = 0; i < quietRaw.length; i += 1) {
    quietRaw[i] = 0.001 * Math.sin(i * 0.4);
  }
  const quietProcessed = decodeInt16Base64(conditioner.processBase64(encodeInt16Base64(quietRaw)));
  assert(
    'PCM16 base64 conditioner attenuates ambient hiss frames after reset',
    rms(quietProcessed) < rms(quietRaw) * 0.35
  );
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

if (failed > 0) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log('\nAll liveAudioDsp tests PASSED.');
