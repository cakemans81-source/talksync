import { isPhysicalInputDevice, resolveTeamsCables, type TeamsCables } from './audioDeviceBinding';
import { openTeamsCableAudio, type TeamsCableAudio } from './teamsCableAudio';
import { isKoreanUi } from './studioI18n';

type Selection = { pid: number; creationTime: string };
type Chunk = { pcmBase64: string; level: number; streamEnded?: boolean };
type Side = 'rx' | 'tx';

export type CableMode = 'teams' | 'goto';
const failure = () => isKoreanUi()
  ? '장치를 확인하지 못했습니다. 회의 앱에서 오디오 설정을 열거나 A·B를 직접 지정하고 ‘직접 설정함’을 선택하세요.'
  : 'Open meeting audio settings or select A/B manually and choose “Already configured”.';
export const recoveryWarning = () => isKoreanUi()
  ? '장치 복원이 대기 중입니다. 회의 앱의 오디오 설정을 열고 복원을 다시 시도하세요.'
  : 'Open meeting audio settings and retry device restoration.';

export async function getTeamsCables(micId?: string): Promise<TeamsCables | null> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const pair = resolveTeamsCables(devices);
  if (!pair) return null;
  if (pair === 'incomplete') throw new Error(isKoreanUi()
    ? 'CABLE-A와 CABLE-B의 Input·Output 연결을 확인하세요. 16ch는 사용하지 않습니다.'
    : 'Check both Input and Output on CABLE-A and CABLE-B. The 16ch variant is not supported.');
  if (micId !== undefined && !devices.some(d => d.deviceId === micId && d.label.trim() && isPhysicalInputDevice(d))) {
    throw new Error(isKoreanUi() ? '말하기에 사용할 실제 마이크를 선택하세요.' : 'Select a physical microphone for speaking.');
  }
  return pair;
}

// Only the main process may alter meeting settings. A request owns each side
// independently so closing RX never takes down an already running TX.
export class TeamsCableSession {
  private receiver?: TeamsCableAudio;
  private recoveryMonitor?: TeamsCableAudio;
  private disposed = false;
  get sinkId() { return this.receiver?.sinkId; }

  closeRecoveryMonitor(owner?: CableMode) {
    if (owner && owner !== this.mode) return;
    this.recoveryMonitor?.stop();
    this.recoveryMonitor = undefined;
    this.showRecovery(false);
  }

  mount() { this.disposed = false; }
  dispose() {
    this.disposed = true;
    this.closeRecoveryMonitor();
    void this.stop('rx');
    void this.stop('tx');
  }

  private keepMonitor(receiver?: TeamsCableAudio) {
    if (!receiver || this.disposed) return receiver?.stop();
    this.recoveryMonitor = receiver;
    receiver.setVolume(100);
    this.showRecovery(true);
  }
  private mode: CableMode = 'teams';
  private owner?: Selection;
  private automatic = new Set<Side>();
  private tx?: TeamsCables;
  private rx?: TeamsCables;
  private pending = false;
  private epoch = 0;
  private restoreQueue: Promise<void> = Promise.resolve();

  get txId() { return this.tx?.tx.render.deviceId; }
  get listening() { return !!this.rx; }
  setVolume(percent: number) { this.receiver?.setVolume(percent); }

  constructor(private warn: (message: string) => void, private showRecovery: (active: boolean) => void,
    private refreshRecovery?: () => void) {}

  private restore(side: Side, monitor?: TeamsCableAudio) {
    if (!this.automatic.delete(side)) {
      monitor?.stop();
      return this.restoreQueue;
    }
    const mode = this.mode;
    const run = async () => {
      try {
        const result = await window.electronAPI?.restoreTeamsCable?.(side, mode);
        if (result?.ok && !result.pending) {
          monitor?.stop();
          if (!result.active) this.closeRecoveryMonitor();
          return;
        }
      } catch { /* The journal stays available for recovery. */ }
      this.keepMonitor(monitor);
      this.warn(mode === 'teams'
        ? (isKoreanUi() ? 'Teams 복원 대기 중입니다. 통화 오디오 패널을 닫고 Teams 기본 창을 연 뒤 회의 앱 설정에서 복원하세요.'
          : 'Close in-call audio settings, open the main Teams window and retry restoration in meeting settings.')
        : recoveryWarning());
    };
    this.restoreQueue = this.restoreQueue.then(run, run).finally(() => this.refreshRecovery?.());
    return this.restoreQueue;
  }

  stop(side: Side) {
    ++this.epoch;
    if (side === 'tx') {
      if (!this.tx) return this.restoreQueue;
      this.tx = undefined;
      return this.restore('tx');
    }
    if (!this.rx) return this.restoreQueue;
    this.rx = undefined;
    const receiver = this.receiver;
    this.receiver = undefined;
    // No more translation input. Keep remote speech audible during UI restoration.
    receiver?.setVolume(100);
    return this.restore('rx', receiver);
  }

  async prepare(selection: Selection, options: {
    mode?: CableMode;
    manual?: boolean;
    micId?: string;
    listen?: { outputId: string; onChunk: (chunk: Chunk) => void; onEnded: (reason: string) => void };
    current: () => boolean;
  }): Promise<boolean> {
    const mode = options.mode ?? 'teams';
    const app = mode === 'goto' ? 'GoTo' : 'Teams';
    if (this.pending || (this.listening && options.listen) || ((this.tx || this.rx) &&
        (this.mode !== mode || this.owner?.pid !== selection.pid || this.owner.creationTime !== selection.creationTime))) {
      throw new Error(failure());
    }
    this.pending = true;
    const ticket = ++this.epoch;
    const current = () => ticket === this.epoch && options.current();
    const existingTx = this.tx;
    const existingRx = this.rx;
    let receiver: TeamsCableAudio | undefined;
    let lost = false;
    try {
      await this.restoreQueue;
      if (this.recoveryMonitor) throw new Error(recoveryWarning());
      const pair = await getTeamsCables(options.micId);
      if (!current()) throw new Error(failure());
      if (!pair && !existingTx && !existingRx) {
        if (mode === 'teams' && !options.manual) return false;
        throw new Error(isKoreanUi() ? 'CABLE-A와 B가 필요합니다. 일반 Chrome 캡처는 GoTo 모드를 끄세요.'
          : 'A/B devices are required. Disable GoTo mode for ordinary Chrome capture.');
      }
      if (!pair || (existingTx && existingTx.tx.render.deviceId !== pair.tx.render.deviceId) ||
          (existingRx && existingRx.rx.capture.deviceId !== pair.rx.capture.deviceId)) throw new Error(failure());
      if (options.manual) {
        const api = window.electronAPI;
        const [apps, ...statuses] = await Promise.all([
          api?.listAudioApps?.(),
          ...(['discord','zoom','teams','goto'] as const).map(async other => {
            const state = await api?.getMeetingVoicePresetStatus?.(other);
            return !!state?.ok && !state.pending &&
              (!state.active || (mode === other && this.automatic.size > 0));
          }),
        ]);
        if (!current() || !apps?.ok || !apps.apps.some(a => a.pid === selection.pid &&
            a.creationTime === selection.creationTime && (mode === 'goto'
              ? /^chrome\.exe$/i.test(a.name) : /^(?:teams|ms-teams|msteams)\.exe$/i.test(a.name)))) throw new Error(failure());
        if (statuses.some(ok => !ok)) throw new Error(recoveryWarning());
      }
      this.mode = mode;
      this.owner = selection;
      const listen = options.listen;
      if (listen) {
        if (!window.confirm(isKoreanUi()
          ? `${app} ${options.manual ? '스피커를 CABLE-B Input으로 직접 설정하셨나요? 그대로 B에서 듣기를 시작합니다.' : '스피커를 CABLE-B로 바꿔 듣기를 시작할까요?'} B로 재생되는 다른 앱 소리도 번역 서비스에 전송됩니다. B는 이 회의 전용으로 사용하세요.`
          : `${app} · ${options.manual ? 'Already set your speaker to CABLE-B Input? Listen directly on B?' : 'Switch the speaker to CABLE-B for listening?'} All audio on B is sent to the translation service. Reserve B for this meeting.`)) {
          throw new Error(isKoreanUi() ? '듣기를 취소했습니다.' : 'Listening cancelled.');
        }
        receiver = await openTeamsCableAudio({
          inputId: pair.rx.capture.deviceId, outputId: listen.outputId, volume: 100,
          onChunk: chunk => {
            if (this.receiver && this.receiver === receiver) listen.onChunk(chunk);
          },
          onEnded: reason => {
            lost = true;
            if (receiver && this.recoveryMonitor === receiver) this.closeRecoveryMonitor();
            if (this.receiver && this.receiver === receiver) listen.onEnded(reason);
          },
        });
      }
      if (!current() || lost) throw new Error(failure());
      const withTx = options.micId !== undefined || this.automatic.has('tx');
      const withRx = !!listen || this.automatic.has('rx');
      // An already configured side belongs to the user. Never claim it in
      // the journal when adding the opposite side during the same call.
      if (!options.manual) {
        const res = await window.electronAPI?.applyTeamsCable?.(
          selection.pid, selection.creationTime, pair.tx.capture.label, pair.rx.render.label,
          withTx && withRx ? 'both' : withTx ? 'tx' : 'rx', mode
        );
        if (!res?.ok || !res.active || res.pending) {
          if (mode === 'goto') this.refreshRecovery?.();
          if (res?.active && res.pending && !lost) this.keepMonitor(receiver);
          throw new Error(res?.pending ? recoveryWarning() : failure());
        }
        if (!existingTx && withTx) this.automatic.add('tx');
        if (!existingRx && withRx) this.automatic.add('rx');
      }
      if (!current() || lost) {
        if (!existingRx && withRx) await this.restore('rx', lost ? undefined : receiver);
        if (!existingTx && withTx) await this.restore('tx');
        throw new Error(failure());
      }
      if (listen && receiver) {
        this.rx = pair;
        this.receiver = receiver;
        receiver.setVolume(100);
      }
      if (options.micId !== undefined) this.tx = pair;
      return true;
    } finally {
      if (receiver && receiver !== this.receiver && receiver !== this.recoveryMonitor) receiver.stop();
      this.pending = false;
    }
  }
}
