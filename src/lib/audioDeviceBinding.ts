export type AudioDeviceLike = {
  deviceId: string;
  kind: MediaDeviceKind;
  label: string;
  groupId?: string;
};

export const VIRTUAL_AUDIO_KEYWORDS = [
  'cable',
  'virtual',
  'blackhole',
  'voicemeeter',
  'soundflower',
  'vb-audio',
  'stereo mix',
  '스테레오 믹스',
] as const;

export type VirtualBindingMode =
  | 'exact-talksync'
  | 'verified-vbcable'
  | 'legacy-talksync'
  | 'generic-fallback'
  | 'missing';

export type AutoAudioDeviceSelection = {
  mode: VirtualBindingMode;
  virtualInput?: AudioDeviceLike;
  virtualOutput?: AudioDeviceLike;
  warnings: string[];
};

function normalizeLabel(label: string): string {
  return label.toLowerCase().replace(/\s+/g, ' ').trim();
}

function stripDefaultPrefix(normalizedLabel: string): string {
  return normalizedLabel
    .replace(/^(?:default|communications|기본값|기본\s*장치|통신)\s*[-–:]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Checks whether a concrete audio device matches Chromium's `default` pseudo-device alias
 * (and confirms that `default` is a physical device rather than a virtual audio cable).
 * Used to skip redundant AudioContext.setSinkId() calls so Chrome's WebRTC AEC remains active.
 */
export function isDeviceMatchingDefaultAlias(
  targetDevice: AudioDeviceLike | undefined,
  defaultAlias: AudioDeviceLike | undefined
): boolean {
  if (!targetDevice || !defaultAlias) return false;
  if (isVirtualAudioDevice(defaultAlias)) return false;
  if (defaultAlias.groupId && targetDevice.groupId && defaultAlias.groupId === targetDevice.groupId) {
    return true;
  }
  const targetClean = stripDefaultPrefix(normalizeLabel(targetDevice.label));
  const defaultClean = stripDefaultPrefix(normalizeLabel(defaultAlias.label));
  if (!targetClean || !defaultClean) return false;
  return (
    targetClean === defaultClean ||
    targetClean.includes(defaultClean) ||
    defaultClean.includes(targetClean)
  );
}

/**
 * Maps a virtual speaker output label (e.g. `CABLE Input`, `CABLE-A Input`,
 * `TalkSync Voice Bridge (Tx Input)`) to the exact microphone label that a user
 * selects inside Teams / Discord / Zoom.
 */
export function mapVirtualOutputToMeetingMicLabel(outputLabel: string): string {
  const trimmed = outputLabel.trim();
  const normalized = normalizeLabel(trimmed);
  if (!normalized) return 'TalkSync Virtual Microphone (Tx)';

  if (normalized.includes('talksync')) {
    return 'TalkSync Virtual Microphone (Tx)';
  }

  const cableMatch = /\bcable(?:-([a-z0-9]+))?\s+(?:input|in\s+16ch)\b/i.exec(trimmed);
  if (cableMatch) {
    const tag = cableMatch[1]?.toUpperCase();
    const replaced = trimmed.replace(
      /\bcable(?:-[a-z0-9]+)?\s+(?:input|in\s+16ch)\b/i,
      tag ? `CABLE-${tag} Output` : 'CABLE Output'
    );
    return replaced;
  }

  return trimmed;
}

function hasStandaloneToken(label: string, token: 'rx' | 'tx'): boolean {
  return new RegExp(`(^|[^a-z0-9])${token}([^a-z0-9]|$)`, 'i').test(label);
}

function extractVbCableTag(label: string): string {
  const m = normalizeLabel(label).match(/\bcable(?:-([a-z0-9]+))?\s+(?:input|in\s+16ch|output)\b/i);
  return m?.[1]?.toLowerCase() ?? 'default';
}

function isVbCable16ChOutput(device: Pick<AudioDeviceLike, 'label'>): boolean {
  return /\bin\s+16ch\b/i.test(normalizeLabel(device.label));
}

export function isTalkSyncDevice(device: Pick<AudioDeviceLike, 'label'>): boolean {
  return normalizeLabel(device.label).includes('talksync');
}

export function isTalkSyncSpeakerRx(device: AudioDeviceLike): boolean {
  const label = normalizeLabel(device.label);
  return (
    device.kind === 'audiooutput' &&
    label.includes('talksync') &&
    (label.includes('voice bridge') ||
      label.includes('tx bridge') ||
      label.includes('tx input') ||
      label.includes('speaker') ||
      hasStandaloneToken(label, 'rx'))
  );
}

export function isTalkSyncMicrophoneTx(device: AudioDeviceLike): boolean {
  const label = normalizeLabel(device.label);
  return (
    device.kind === 'audioinput' &&
    label.includes('talksync') &&
    (label.includes('microphone') || label.includes('mic') || hasStandaloneToken(label, 'tx'))
  );
}

export function isVbCableSpeakerRx(device: AudioDeviceLike): boolean {
  const label = normalizeLabel(device.label);
  return (
    device.kind === 'audiooutput' &&
    !label.includes('talksync') &&
    (/\bcable(?:-[a-z0-9]+)?\s+input\b/i.test(label) ||
      /\bcable(?:-[a-z0-9]+)?\s+in\s+16ch\b/i.test(label)) &&
    (label.includes('vb-audio') || label.includes('virtual cable'))
  );
}

export function isVbCableMicrophoneTx(device: AudioDeviceLike): boolean {
  const label = normalizeLabel(device.label);
  return (
    device.kind === 'audioinput' &&
    !label.includes('talksync') &&
    /\bcable(?:-[a-z0-9]+)?\s+output\b/i.test(label) &&
    (label.includes('vb-audio') || label.includes('virtual cable'))
  );
}

/**
 * Finds the real capture endpoint paired with the selected render endpoint.
 * Pass the native capture FriendlyName after routing to verify Windows selected the same device.
 */
export function findMeetingPresetVirtualInput(
  selectedOutput: AudioDeviceLike | undefined,
  devices: readonly AudioDeviceLike[],
  nativeMicName?: string
): AudioDeviceLike | undefined {
  const isConcrete = (deviceId: string) =>
    Boolean(deviceId) && deviceId !== 'default' && deviceId !== 'communications';
  if (!selectedOutput || selectedOutput.kind !== 'audiooutput' || !isConcrete(selectedOutput.deviceId)) {
    return undefined;
  }

  const output = devices.find((device) =>
    device.kind === 'audiooutput' && device.deviceId === selectedOutput.deviceId
  );
  if (!output) return undefined;

  const inputs = devices.filter((device) => device.kind === 'audioinput' && isConcrete(device.deviceId));
  let pairedInputs: AudioDeviceLike[];
  if (isTalkSyncSpeakerRx(output)) {
    pairedInputs = inputs.filter(isTalkSyncMicrophoneTx);
  } else if (isVbCableSpeakerRx(output)) {
    const cableTag = extractVbCableTag(output.label);
    pairedInputs = inputs.filter((input) =>
      isVbCableMicrophoneTx(input) && extractVbCableTag(input.label) === cableTag
    );
  } else {
    return undefined;
  }

  if (pairedInputs.length !== 1) return undefined;
  const [input] = pairedInputs;
  if (nativeMicName !== undefined && normalizeLabel(nativeMicName) !== normalizeLabel(input.label)) {
    return undefined;
  }
  return input;
}

export function isLegacyTalkSyncVirtualCable(device: AudioDeviceLike): boolean {
  const label = normalizeLabel(device.label);
  return (
    label.includes('talksync virtual audio cable') &&
    !isTalkSyncSpeakerRx(device) &&
    !isTalkSyncMicrophoneTx(device)
  );
}

export function isGenericVirtualDevice(device: Pick<AudioDeviceLike, 'label'>): boolean {
  const label = normalizeLabel(device.label);
  return (
    !label.includes('talksync') &&
    VIRTUAL_AUDIO_KEYWORDS.some((keyword) => label.includes(keyword))
  );
}

export function isVirtualAudioDevice(device: Pick<AudioDeviceLike, 'label'>): boolean {
  return isTalkSyncDevice(device) || isGenericVirtualDevice(device);
}

export function isDisplayGpuAudioDevice(device: Pick<AudioDeviceLike, 'label'>): boolean {
  const label = normalizeLabel(device.label);
  return (
    label.includes('nvidia') ||
    label.includes('amd high definition') ||
    label.includes('amd streaming') ||
    label.includes('intel(r) display') ||
    label.includes('hd audio driver for display')
  );
}

export function isPhysicalOutputDevice(device: AudioDeviceLike): boolean {
  return (
    Boolean(device.deviceId) &&
    device.kind === 'audiooutput' &&
    device.deviceId !== 'default' &&
    device.deviceId !== 'communications' &&
    !isVirtualAudioDevice(device)
  );
}

export function isPhysicalInputDevice(device: AudioDeviceLike): boolean {
  return (
    Boolean(device.deviceId) &&
    device.kind === 'audioinput' &&
    device.deviceId !== 'default' &&
    device.deviceId !== 'communications' &&
    !isVirtualAudioDevice(device)
  );
}

/**
 * Pick the physical speaker/headphone or microphone that matches either an explicit
 * Windows CoreAudio FriendlyName or Chromium's `default` device alias (`groupId` / label),
 * avoiding silent GPU monitor HDMI/DP outputs unless no dedicated speaker exists.
 */
export function selectPreferredPhysicalDevice<T extends AudioDeviceLike>(
  devices: readonly T[],
  kind: 'audioinput' | 'audiooutput',
  preferredOsName?: string
): T | undefined {
  const candidates = devices.filter(
    (d) =>
      d.kind === kind &&
      (kind === 'audiooutput' ? isPhysicalOutputDevice(d) : isPhysicalInputDevice(d))
  );
  if (candidates.length === 0) return undefined;

  const findByNormalizedName = (rawName: string): T | undefined => {
    const target = stripDefaultPrefix(normalizeLabel(rawName));
    if (!target) return undefined;
    const exact = candidates.find(
      (c) => stripDefaultPrefix(normalizeLabel(c.label)) === target
    );
    if (exact) return exact;
    return candidates.find((c) => {
      const candidateName = stripDefaultPrefix(normalizeLabel(c.label));
      return Boolean(candidateName) && (candidateName.includes(target) || target.includes(candidateName));
    });
  };

  if (preferredOsName) {
    const osMatched = findByNormalizedName(preferredOsName);
    if (osMatched) return osMatched;
  }

  const defaultAlias = devices.find((d) => d.kind === kind && d.deviceId === 'default');
  if (defaultAlias && !isVirtualAudioDevice(defaultAlias)) {
    if (defaultAlias.groupId) {
      const byGroup = candidates.find((c) => c.groupId && c.groupId === defaultAlias.groupId);
      if (byGroup) return byGroup;
    }
    const byDefaultLabel = findByNormalizedName(defaultAlias.label);
    if (byDefaultLabel) return byDefaultLabel;
  }

  if (kind === 'audiooutput') {
    const nonDisplay = candidates.find((c) => !isDisplayGpuAudioDevice(c));
    if (nonDisplay) return nonDisplay;
  }

  return candidates[0];
}

export type TeamsCablePair = { render: AudioDeviceLike; capture: AudioDeviceLike };
export type TeamsCables = { tx: TeamsCablePair; rx: TeamsCablePair };

// Windows may list the communications/default aliases and "In 16ch" before
// the stereo endpoint. Never pair channels by array order or a partial match.
export function resolveTeamsCables(devices: readonly AudioDeviceLike[]): TeamsCables | 'incomplete' | null {
  const concrete = devices.filter(d => d.deviceId && !['default', 'communications'].includes(d.deviceId) &&
    (isVbCableSpeakerRx(d) || isVbCableMicrophoneTx(d)));
  const hasTag = (tag: string) => concrete.some(d => extractVbCableTag(d.label) === tag);
  if (!hasTag('b')) return null;
  function pair(tag: string): TeamsCablePair | undefined {
    const outputs = concrete.filter(d => isVbCableSpeakerRx(d) && !isVbCable16ChOutput(d) &&
      extractVbCableTag(d.label) === tag);
    if (outputs.length !== 1) return;
    const capture = findMeetingPresetVirtualInput(outputs[0], concrete);
    if (capture) return { render: outputs[0], capture };
  }
  // The single-cable edition labels the user's existing TX pair simply CABLE.
  const tx = pair(hasTag('a') ? 'a' : 'default');
  const rx = pair('b');
  if (!tx || !rx || tx.render.deviceId === rx.render.deviceId || tx.capture.deviceId === rx.capture.deviceId) {
    return 'incomplete';
  }
  return { tx, rx };
}

export function selectAutoAudioDevices(
  inputs: AudioDeviceLike[],
  outputs: AudioDeviceLike[]
): AutoAudioDeviceSelection {
  const exactOutput = outputs.find(isTalkSyncSpeakerRx);
  const exactInput = inputs.find(isTalkSyncMicrophoneTx);

  if (exactOutput && exactInput) {
    return {
      mode: 'exact-talksync',
      virtualInput: exactInput,
      virtualOutput: exactOutput,
      warnings: [],
    };
  }

  const teams = resolveTeamsCables([...inputs, ...outputs]);
  if (teams && teams !== 'incomplete') {
    return { mode: 'verified-vbcable', virtualInput: teams.tx.capture, virtualOutput: teams.tx.render, warnings: [] };
  }
  const vbOutputs = outputs
    .filter(isVbCableSpeakerRx)
    .sort((a, b) => Number(isVbCable16ChOutput(a)) - Number(isVbCable16ChOutput(b)));
  const vbInputs = inputs.filter(isVbCableMicrophoneTx);
  if (vbOutputs.length > 0 && vbInputs.length > 0) {
    for (const out of vbOutputs) {
      const tag = extractVbCableTag(out.label);
      const matchedIn = vbInputs.find((inp) => extractVbCableTag(inp.label) === tag);
      if (matchedIn) {
        return {
          mode: 'verified-vbcable',
          virtualInput: matchedIn,
          virtualOutput: out,
          warnings: [],
        };
      }
    }
    return {
      mode: 'verified-vbcable',
      virtualInput: vbInputs[0],
      virtualOutput: vbOutputs[0],
      warnings: [],
    };
  }

  const legacyOutput = outputs.find(isLegacyTalkSyncVirtualCable);
  const legacyInput = inputs.find(isLegacyTalkSyncVirtualCable);
  const genericOutput = outputs.find(isGenericVirtualDevice);
  const genericInput = inputs.find(isGenericVirtualDevice);

  const fallbackOutput = exactOutput ?? legacyOutput ?? genericOutput;
  const fallbackInput = exactInput ?? legacyInput ?? genericInput;

  if (fallbackOutput && fallbackInput) {
    const hasLegacy = fallbackOutput === legacyOutput || fallbackInput === legacyInput;
    const mode: VirtualBindingMode = hasLegacy ? 'legacy-talksync' : 'generic-fallback';
    return {
      mode,
      virtualInput: fallbackInput,
      virtualOutput: fallbackOutput,
      warnings: [
        mode === 'legacy-talksync'
          ? 'TalkSync legacy label만 감지되어 Tx/Rx 방향을 수동 확인해야 합니다.'
          : '일반 virtual/cable 장치가 감지되어 자동 ready 처리하지 않습니다.',
      ],
    };
  }

  return {
    mode: 'missing',
    virtualInput: fallbackInput,
    virtualOutput: fallbackOutput,
    warnings: ['TalkSync 전용 Speaker(Rx) / Microphone(Tx) 장치 쌍을 찾지 못했습니다.'],
  };
}
