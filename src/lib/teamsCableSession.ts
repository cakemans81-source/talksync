import { isPhysicalInputDevice, resolveTeamsCables, type TeamsCables } from './audioDeviceBinding';
import { openTeamsCableAudio, type TeamsCableAudio } from './teamsCableAudio';
import { isKoreanUi } from './studioI18n';

type Selection = { pid: number; creationTime: string };
type Chunk = { pcmBase64: string; level: number; streamEnded?: boolean };
type Side = 'rx' | 'tx';

const failure = () => isKoreanUi()
  ? 'Teams 장치 설정을 확인하지 못했습니다. Teams 기본 창을 열고 마이크와 스피커를 확인하세요.'
  : 'Could not verify Teams devices. Open the main Teams window and check the microphone and speaker.';
export const recoveryWarning = () => isKoreanUi()
  ? 'Teams 장치 복원이 대기 중입니다. Teams 기본 창을 열고 회의 앱 설정에서 복원을 눌러 주세요.'
  : 'Teams restoration is pending. Open its main window and retry recovery in meeting settings.';

export async function getTeamsCables(micId?: string): Promise<TeamsCables | null> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const pair = resolveTeamsCables(devices);
  if (!pair) return null;
  if (pair === 'incomplete') throw new Error(isKoreanUi()
    ? 'Teams에 사용할 CABLE-A와 CABLE-B의 Input·Output 연결을 확인하세요. 16ch는 사용하지 않습니다.'
    : 'Check both Input and Output on CABLE-A and CABLE-B. The 16ch variant is not supported.');
  if (micId !== undefined && !devices.some(d => d.deviceId === micId && d.label.trim() && isPhysicalInputDevice(d))) {
    throw new Error(isKoreanUi() ? '말하기에 사용할 실제 마이크를 선택하세요.' : 'Select a physical microphone for speaking.');
  }
  return pair;
}

// Only the main process may alter Teams settings. A request owns each side
// independently so closing RX never takes down an already running TX.
export class TeamsCableSession {
  private receiver?: TeamsCableAudio;
  private recoveryMonitor?: TeamsCableAudio;
  private disposed = false;
  get sinkId() { return this.receiver?.sinkId; }

  closeRecoveryMonitor() {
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
  private tx?: TeamsCables;
  private rx?: TeamsCables;
  private pending = false;
  private epoch = 0;
  private restoreQueue: Promise<void> = Promise.resolve();

  get txId() { return this.tx?.tx.render.deviceId; }
  get listening() { return !!this.rx; }
  setVolume(percent: number) { this.receiver?.setVolume(percent); }

  constructor(private warn: (message: string) => void, private showRecovery: (active: boolean) => void) {}

  private restore(side: Side, monitor?: TeamsCableAudio) {
    const run = async () => {
      try {
        const result = await window.electronAPI?.restoreTeamsCable?.(side);
        if (result?.ok && !result.pending) {
          monitor?.stop();
          if (!result.active) this.closeRecoveryMonitor();
          return;
        }
      } catch { /* The journal stays available for recovery. */ }
      this.keepMonitor(monitor);
      this.warn(recoveryWarning());
    };
    this.restoreQueue = this.restoreQueue.then(run, run);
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
    micId?: string;
    listen?: { outputId: string; onChunk: (chunk: Chunk) => void; onEnded: (reason: string) => void };
    current: () => boolean;
  }): Promise<boolean> {
    if (this.pending) throw new Error(failure());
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
      if (!pair && !existingTx && !existingRx) return false;
      if (!pair || (existingTx && existingTx.tx.render.deviceId !== pair.tx.render.deviceId) ||
          (existingRx && existingRx.rx.capture.deviceId !== pair.rx.capture.deviceId)) throw new Error(failure());
      const listen = options.listen;
      if (listen) {
        if (!window.confirm(isKoreanUi()
          ? 'Teams 스피커를 CABLE-B로 바꿔 듣기를 시작할까요? B로 재생되는 다른 앱 소리도 번역 서비스에 전송됩니다. Windows 기본 스피커와 다른 앱 출력은 실제 스피커로 설정하세요.'
          : 'Switch Teams to CABLE-B for listening? All audio played on B is sent to the translation service. Set Windows and other apps to your physical speaker.')) {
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
      const withTx = options.micId !== undefined || !!existingTx;
      const withRx = !!listen || !!existingRx;
      const res = await window.electronAPI?.applyTeamsCable?.(
        selection.pid, selection.creationTime, pair.tx.capture.label, pair.rx.render.label,
        withTx && withRx ? 'both' : withTx ? 'tx' : 'rx'
      );
      if (!res?.ok || !res.active || res.pending) {
        if (res?.active && res.pending && !lost) this.keepMonitor(receiver);
        throw new Error(res?.pending ? recoveryWarning() : failure());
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
      if (withTx) this.tx = pair;
      return true;
    } finally {
      if (receiver && receiver !== this.receiver && receiver !== this.recoveryMonitor) receiver.stop();
      this.pending = false;
    }
  }
}
