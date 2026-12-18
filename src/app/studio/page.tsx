'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useAudioRouter } from '@/hooks/useAudioRouter';
import { useGeminiLive, type LiveTranscriptEvent } from '@/hooks/useGeminiLive';
import { useManagedLiveSession, type ManagedChannelId } from '@/hooks/useManagedLiveSession';
import { findMeetingPresetVirtualInput, resolveTeamsCables } from '@/lib/audioDeviceBinding';
import { findMeetingPresetApp, meetingAppNames, meetingPresets, type MeetingPreset } from '@/lib/meetingPreset';
import { type DomainPresetId } from '@/lib/domainPresets';
import { sanitizeGlossaryEntries, type GlossaryEntry } from '@/lib/customGlossary';
import { formatTranscriptMarkdown, type TranscriptTurnInput } from '@/lib/meetingMinutes';
import { requestMeetingSummary } from '@/lib/meetingSummaryClient';
import {
  APP_VERSION,
  WINDOWS_INSTALLER_URL,
  buildInstallerUrlForVersion,
  isSemverOlder,
} from '@/lib/release';
import {
  loadInitialStudioLanguagePair,
  saveStudioLanguagePair,
} from '@/lib/localeAutoDetect';
import { SUPPORTED_LANGUAGES } from '@/lib/stt';
import { cacheApiKeyInSession, getCachedApiKey, clearCachedApiKey, discardLegacyKeyCopies, loadDeviceKey } from '@/lib/crypto';
import { getSupabaseClient, getCurrentUser } from '@/lib/supabase';
import { launchDesktopAppWithHandoff, consumePendingElectronDeepLinkOnce, processElectronAuthDeepLink } from '@/lib/desktopAuthHandoff';
import { loadUserSettings, saveUserSettings } from '@/lib/userSettings';
import { BrowserTabTranslatePanel } from '@/components/audio/BrowserTabTranslatePanel';
import { useAutoAudioSetup } from '@/hooks/useAutoAudioSetup';
import {
  MeetingMicSetupModal,
  type DesktopPresetApplyResult,
} from '@/components/studio/MeetingMicSetupModal';
import { DesktopMeetingAppPicker } from '@/components/studio/DesktopMeetingAppPicker';
import sourcePickerStyles from '@/components/studio/DesktopMeetingAppPicker.module.css';
import { UnifiedStudioWorkspace } from '@/components/studio/UnifiedStudioWorkspace';
import type { AppAudioSelection } from '@/hooks/useAppAudioCapture';
import {
  evaluateIsolationHardGate,
  isolationGateDisabledReason,
} from '@/lib/isolationHardGate';
import {
  GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE,
  toGeminiLiveTranslateLanguageCode,
} from '@/lib/geminiModels';
import { ApiKeyModal } from '@/components/studio/ApiKeyModal';
import {
  AudioConsentModal,
  hasStoredAudioConsent,
  storeAudioConsent,
} from '@/components/studio/AudioConsentModal';
import { AudioSetupPanel } from '@/components/studio/AudioSetupPanel';
import {
  type LiveSubtitle,
  type VADSpeed,
} from '@/components/studio/constants';
import { attachDirectPcmStream } from '@/lib/directPcmStream';
import { GeminiLivePanel, type LivePhase } from '@/components/studio/GeminiLivePanel';
import { GlossaryModal } from '@/components/studio/GlossaryModal';
import { IsolationChecklist } from '@/components/studio/IsolationChecklist';
import { buildLiveTranslateInstruction } from '@/components/studio/liveInstructions';
import { ManualDeviceSelectors } from '@/components/studio/ManualDeviceSelectors';
import { MeetingSummaryModal } from '@/components/studio/MeetingSummaryModal';
import { openExternal } from '@/components/studio/openExternal';
import { StudioHeader } from '@/components/studio/StudioHeader';
import { StudioI18nProvider, useStudioI18n } from '@/components/studio/StudioI18nProvider';
import {
  DEFAULT_LIVE_RX_VOICE,
  DEFAULT_LIVE_TX_VOICE,
  getDomainPresetText,
  getLanguageDisplayLabel,
  isKoreanUi,
} from '@/lib/studioI18n';
import {
  AlertIcon,
  CheckIcon,
  DownloadIcon,
  ExternalLinkIcon,
  HeadphonesWaveIcon,
  WindowOverlayIcon,
} from '@/components/studio/StudioIcons';
import { StudioLoginModal } from '@/components/studio/StudioLoginModal';
import { StudioSettingsModal, type StudioSettingsTab } from '@/components/studio/StudioSettingsModal';
import { useBrowserTabRx } from '@/components/studio/useBrowserTabRx';
import { useLiveCustomTTS } from '@/components/studio/useLiveCustomTTS';
import { useMicTxTranslate } from '@/components/studio/useMicTxTranslate';
import { useTargetAppRx } from '@/components/studio/useTargetAppRx';
import { useVoiceSelfTest } from '@/components/studio/useVoiceSelfTest';
import { useVirtualCableCheck } from '@/components/studio/useVirtualCableCheck';

// ─────────────────────────────────────────────
// 메인 Studio 페이지
// ─────────────────────────────────────────────
export default function StudioPage() {
  const [owner, setOwner] = useState<string | null>(null);
  useEffect(() => {
    discardLegacyKeyCopies();
    const { data } = getSupabaseClient().auth.onAuthStateChange((_event, session) => {
      setOwner(session?.user.id ?? '');
    });
    return () => data.subscription.unsubscribe();
  }, []);

  return (
    <StudioI18nProvider>
      {owner !== null && <StudioPageContent key={owner} userId={owner} />}
    </StudioI18nProvider>
  );
}

function StudioPageContent({ userId }: { userId: string }) {
  const { uiLang, isKo } = useStudioI18n();
  const pipeline = useAudioRouter();
  // useAudioRouter / useGeminiLive는 매 렌더 새 객체를 반환하므로 deps에는 안정적인 useCallback 멤버만 사용
  // (pipeline.isMicActive / isSysActive는 getter — 호출 시점에 직접 읽음)
  const { getMicLevel, getMicStream, getSysStream, playBlobToEarphone, setMicDevice, setVirtualMicDevice, setEarphoneDevice, captureMic, refreshDevices } = pipeline;
  const geminiLive = useGeminiLive();
  const { setMuteUntil, setTranscriptCallback: setLiveTranscriptCallback } = geminiLive;
  const autoAudio = useAutoAudioSetup();

  const [credential, setCredential] = useState<{ owner: string; value: string } | null>(null);
  const activeOwner = useRef(userId);
  const apiKey = credential?.owner === userId ? credential.value : '';
  const [showApiModal, setShowApiModal] = useState(false);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [loginModalError, setLoginModalError] = useState<string | null>(null);
  const [virtualCableReady, setVirtualCableReady] = useVirtualCableCheck(); // null = 검사 전
  // Electron 여부 — 마운트 후 감지 (SSR hydration mismatch 방지)
  const [isElectron, setIsElectron] = useState<boolean | null>(null);
  const [overlayState, setOverlayState] = useState<{ open: boolean; clickThrough: boolean; transcriptOpen?: boolean }>({
    open: false,
    clickThrough: false,
    transcriptOpen: false,
  });

  const [micLang, setMicLang] = useState('ko-KR');
  const [sysLang, setSysLang] = useState('en-US');
  const [domainPreset, setDomainPreset] = useState<DomainPresetId>('general');
  const [customGlossary, setCustomGlossary] = useState<GlossaryEntry[]>([]);
  const [showGlossaryModal, setShowGlossaryModal] = useState(false);
  const [showSummaryModal, setShowSummaryModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [settingsTab, setSettingsTab] = useState<StudioSettingsTab>('general');
  const [summaryMarkdown, setSummaryMarkdown] = useState('');
  const [summaryModel, setSummaryModel] = useState<string | null>(null);
  const [summaryVia, setSummaryVia] = useState<'managed' | 'byok' | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [micDeviceId, setMicDeviceId] = useState('default');
  const [virtualMicDeviceId, setVirtualMicDeviceId] = useState('default');
  const [appliedAutoVirtualMicId, setAppliedAutoVirtualMicId] = useState<string | null>(null);
  const meetingPresetAudioLoading = autoAudio.state !== 'error' &&
    (autoAudio.state === 'scanning' || appliedAutoVirtualMicId !== autoAudio.virtualMicId);
  const [earphoneDeviceId, setEarphoneDeviceId] = useState('default');
  const [vadSpeed, setVadSpeed] = useState<VADSpeed>('balanced');
  const [appUpdateInfo, setAppUpdateInfo] = useState<{
    currentVersion: string;
    latestVersion: string;
    downloadUrl: string;
  } | null>(null);
  const [updateProgress, setUpdateProgress] = useState<{
    stage: 'downloading' | 'verifying' | 'installing' | 'error';
    percent?: number;
    message?: string;
  } | null>(null);
  const [dismissedUpdate, setDismissedUpdate] = useState(false);
  const [desktopCurrentVersion, setDesktopCurrentVersion] = useState<string>(APP_VERSION);

  // ── Gemini Live Translate V2 파이프라인 상태 ────────────
  const [liveActive, setLiveActive] = useState(false);
  const [liveVoice, setLiveVoice] = useState(DEFAULT_LIVE_RX_VOICE);
  const [txVoice, setTxVoice] = useState(DEFAULT_LIVE_TX_VOICE);
  const [sourceVolumePercent, setSourceVolumePercent] = useState(20);
  const [sourceMuted, setSourceMuted] = useState(false);
  const effectiveSourceVolume = sourceMuted ? 0 : sourceVolumePercent;

  const handleToggleSourceMute = useCallback(() => {
    setSourceMuted((prev) => {
      if (prev && sourceVolumePercent <= 0) {
        setSourceVolumePercent(20);
      }
      return !prev;
    });
  }, [sourceVolumePercent]);

  const handleSourceVolumeChange = useCallback((nextPercent: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(nextPercent)));
    if (clamped <= 0) {
      setSourceMuted(true);
    } else {
      setSourceMuted(false);
      setSourceVolumePercent(clamped);
    }
  }, []);
  const [liveToast, setLiveToast] = useState<string | null>(null);
  const [showConsentModal, setShowConsentModal] = useState(false);
  const [showMeetingMicModal, setShowMeetingMicModal] = useState(false);
  const [preparingChannels, setPreparingChannels] = useState<{ rx: boolean; tx: boolean }>({
    rx: false,
    tx: false,
  });
  const [countdownSessionKey, setCountdownSessionKey] = useState(0);
  const [readyBanner, setReadyBanner] = useState<string | null>(null);
  const presetBusyRef = useRef(false);
  const studioMountedRef = useRef(true);
  const pendingConsentActionRef = useRef<(() => void) | null>(null);
  const managed = useManagedLiveSession({ onToast: setLiveToast, isElectron });
  const { refreshWallet } = managed;
  // VAD 발화 감지 중 (onSpeechStart → onSpeechEnd 구간)
  const [isVADProcessing, setIsVADProcessing] = useState(false);
  // Gemini 응답 오디오 재생 중 (muteUntilRef 폴링으로 감지)
  const [isSpeakingLive, setIsSpeakingLive] = useState(false);
  // 시스템 오디오(상대방 음성) VAD 정리 함수 ref
  const stopLiveSysVADRef = useRef<(() => void) | null>(null);
  // 'ready' 상태가 되면 VAD를 한 번만 시작하기 위한 플래그
  const liveStartedRef = useRef(false);
  // 최초 'ready' 도달 여부 — setLiveActive(true) 리렌더링 시 state='disconnected'에서
  // useEffect cleanup 분기가 조기 실행되는 것을 방지하는 핵심 가드
  const liveWasReadyRef = useRef(false);
  // V2 실시간 자막 (turnComplete 시 Gemini 텍스트 파트 수집)
  const [liveSubtitles, setLiveSubtitles] = useState<LiveSubtitle[]>([]);
  // 자막 콜백(마운트 시 1회 등록)에서 최신 언어를 읽기 위한 Refs
  const micLangRef = useRef(micLang);
  const sysLangRef = useRef(sysLang);

  // 커스텀 TTS 모드 (Gemini TTS 전용)
  const customTTS = useLiveCustomTTS({ micLang, apiKey, setMuteUntil, playBlobToEarphone });
  const { liveCustomTTS, liveCustomTTSCallbackRef } = customTTS;

  const openApiKeyModal = useCallback(() => {
    if (userId) {
      setShowApiModal(true);
      return;
    }

    setShowLoginModal(true);
  }, [userId]);

  // ── 자막 추가/갱신 (Rx / Tx / Browser Tab / Target App 공용) ──────────
  const upsertTranscript = useCallback(
    (ev: LiveTranscriptEvent & { speaker?: 'rx' | 'tx'; speakerLabel?: string }) => {
      const targetLang = ev.speaker === 'tx' ? sysLangRef.current : micLangRef.current;
      const fallbackTargetCode = toGeminiLiveTranslateLanguageCode(targetLang).split('-')[0]?.toUpperCase();

      setLiveSubtitles((prev) => {
        const idx = prev.findIndex((item) => item.id === ev.turnId);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = {
            ...next[idx],
            sourceText: ev.sourceText || next[idx].sourceText,
            text: ev.translatedText,
            sourceLangCode: ev.sourceLangCode ?? next[idx].sourceLangCode,
            targetLangCode: ev.targetLangCode ?? next[idx].targetLangCode ?? fallbackTargetCode,
            speaker: ev.speaker ?? next[idx].speaker ?? 'rx',
            speakerLabel: ev.speakerLabel ?? next[idx].speakerLabel,
            isFinal: ev.isFinal,
          };
          return next;
        }
        return [
          ...prev.slice(-49),
          {
            id: ev.turnId,
            sourceText: ev.sourceText,
            text: ev.translatedText,
            sourceLangCode: ev.sourceLangCode,
            targetLangCode: ev.targetLangCode ?? fallbackTargetCode,
            speaker: ev.speaker ?? 'rx',
            speakerLabel: ev.speakerLabel,
            isFinal: ev.isFinal,
            timestamp: Date.now(),
          },
        ];
      });
    },
    []
  );
  const clearSubtitles = useCallback(() => {
    setLiveSubtitles([]);
    setSummaryMarkdown('');
    setSummaryModel(null);
    setSummaryVia(null);
    setSummaryError(null);
  }, []);
  const anySessionActiveRef = useRef(false);
  const clearSubtitlesIfFresh = useCallback(() => {
    if (!anySessionActiveRef.current) {
      clearSubtitles();
    }
  }, [clearSubtitles]);

  const capturedMicIdRef = useRef<string | null>(null);
  const ensureMicCapture = useCallback(
    async (targetMicId: string) => {
      if (!pipeline.isMicActive || capturedMicIdRef.current !== targetMicId) {
        await setMicDevice(targetMicId);
        await captureMic();
        capturedMicIdRef.current = targetMicId;
      }
    },
    [captureMic, pipeline, setMicDevice]
  );

  const selfTest = useVoiceSelfTest();

  // Browser Tab Live Translate Rx — 탭 오디오 캡처 + 전용 Gemini Live 세션
  const browserTabRx = useBrowserTabRx({
    sourceVolumePercent: effectiveSourceVolume,
    earphoneDeviceId,
    onTranscript: upsertTranscript,
    onSessionStart: clearSubtitlesIfFresh,
    onMissingApiKey: openApiKeyModal,
  });
  const browserTabAudio = browserTabRx.audio;

  // Target App Live Translate Rx — Windows WASAPI 앱별(PID) 분리 캡처 + 전용 Gemini Live 세션
  const targetAppRx = useTargetAppRx({
    sourceVolumePercent: effectiveSourceVolume,
    onTranscript: upsertTranscript,
    onSessionStart: clearSubtitlesIfFresh,
    onMissingApiKey: openApiKeyModal,
  });
  const targetAppCapture = targetAppRx.capture;
  const teamsCable = targetAppCapture.cable;
  const txAttempt = useRef<symbol | null>(null);
  const chromeSelected = !!isElectron && /^chrome\.exe$/i.test(targetAppCapture.selectedApp?.name ?? '');
  const cableApp = chromeSelected && targetAppCapture.goToMode ? 'GoTo'
    : isElectron && targetAppCapture.selectedApp && findMeetingPresetApp('teams', [targetAppCapture.selectedApp]) ? 'Teams' : null;
  const teamsRoute = cableApp ? resolveTeamsCables([...pipeline.devices.inputs, ...pipeline.devices.outputs]) : null;
  const [gotoRecovery, setGotoRecovery] = useState(false);
  useEffect(() => {
    if (!isElectron) return;
    let stale = false;
    void window.electronAPI?.getMeetingVoicePresetStatus?.('goto').then(status => {
      if (!stale) setGotoRecovery(status.pending);
    }).catch(() => {});
    return () => { stale = true; };
  }, [isElectron, targetAppCapture.state, targetAppCapture.recoveryMonitor, targetAppCapture.recoveryRevision]);

  // 입(Tx) — 내 말 실시간 통역 송출 전용 세션 (RX 더빙 재생 중 스피커 잔향 재번역 억제 연동)
  const micTx = useMicTxTranslate({
    getMicStream,
    ensureMicCapture,
    rxSpeakingUntilRef:
      isElectron === false ? browserTabRx.speakingUntilRef : targetAppRx.speakingUntilRef,
    onTranscript: upsertTranscript,
    onMissingAuth: openApiKeyModal,
  });

  const listenLanguageLabel = getLanguageDisplayLabel(micLang, uiLang);
  const meetingVoiceLanguageLabel = getLanguageDisplayLabel(sysLang, uiLang);

  // ── Electron 환경 & 오버레이 상태 감지 ──────
  useEffect(() => {
    const api = window.electronAPI;
    const detected = Boolean(api?.isElectron);
    queueMicrotask(() => setIsElectron(detected));
    if (!detected || !api) return;

    void api.getOverlayState?.().then((s) => setOverlayState(s)).catch(() => {});
    const unsub = api.onOverlayStateChange?.((s) => setOverlayState(s));
    const unsubUpdateProgress = api.onAppUpdateProgress?.((progress) => setUpdateProgress(progress));
    void api.checkForAppUpdate?.()
      .then((info) => {
        if (info?.currentVersion) {
          setDesktopCurrentVersion(info.currentVersion);
        }
        if (info?.hasUpdate && info.latestVersion) {
          setAppUpdateInfo({
            currentVersion: info.currentVersion,
            latestVersion: info.latestVersion,
            downloadUrl: info.downloadUrl,
          });
        }
      })
      .catch(() => {});
    return () => {
      unsub?.();
      unsubUpdateProgress?.();
    };
  }, []);

  const handleInstallAppUpdate = useCallback(async (overrideUrl?: string) => {
    const targetUrl = overrideUrl ?? appUpdateInfo?.downloadUrl;
    if (!targetUrl || !window.electronAPI?.installAppUpdate) return;
    setUpdateProgress({ stage: 'downloading', percent: 0 });
    try {
      const res = await window.electronAPI.installAppUpdate(targetUrl);
      if (res && !res.ok && res.reason) {
        setUpdateProgress({ stage: 'error', message: res.reason });
      }
    } catch (err) {
      setUpdateProgress({
        stage: 'error',
        message:
          err instanceof Error
            ? err.message
            : isKo
              ? '업데이트 중 오류가 발생했습니다.'
              : 'An error occurred while updating.',
      });
    }
  }, [appUpdateInfo, isKo]);

  const minRequiredDesktopVersion = managed.wallet?.minDesktopVersion;
  const forceDesktopUpdate =
    isElectron === true &&
    Boolean(
      minRequiredDesktopVersion &&
        isSemverOlder(desktopCurrentVersion, minRequiredDesktopVersion)
    );
  const forcedUpdateTargetVersion =
    appUpdateInfo?.latestVersion ?? minRequiredDesktopVersion ?? APP_VERSION;
  const forcedUpdateDownloadUrl =
    appUpdateInfo?.downloadUrl ?? buildInstallerUrlForVersion(forcedUpdateTargetVersion);

  useEffect(() => {
    queueMicrotask(() => {
      const initial = loadInitialStudioLanguagePair();
      setMicLang(initial.micLang);
      setSysLang(initial.sysLang);
      try {
        const savedRx = localStorage.getItem('talksync_rx_voice');
        if (savedRx) setLiveVoice(savedRx);
        const savedTx = localStorage.getItem('talksync_tx_voice');
        if (savedTx) setTxVoice(savedTx);
      } catch {
        /* ignore storage errors */
      }
    });
  }, []);

  const handleMicLangChange = useCallback(
    (nextMic: string) => {
      const nextSys = nextMic === sysLang ? micLang : sysLang;
      setMicLang(nextMic);
      if (nextSys !== sysLang) {
        setSysLang(nextSys);
      }
      saveStudioLanguagePair(nextMic, nextSys);
    },
    [micLang, sysLang]
  );

  const handleSysLangChange = useCallback(
    (nextSys: string) => {
      const nextMic = nextSys === micLang ? sysLang : micLang;
      setSysLang(nextSys);
      if (nextMic !== micLang) {
        setMicLang(nextMic);
      }
      saveStudioLanguagePair(nextMic, nextSys);
    },
    [micLang, sysLang]
  );

  useEffect(() => {
    micLangRef.current = micLang;
  }, [micLang]);

  useEffect(() => {
    sysLangRef.current = sysLang;
  }, [sysLang]);

  // ── Gemini Live Translate 자막 콜백 등록 (마운트 시 1회) ──────────────
  useEffect(() => {
    setLiveTranscriptCallback(upsertTranscript);
  }, [setLiveTranscriptCallback, upsertTranscript]);

  // ── 인증 체크 + 딥링크 핸드오프 + API 키/설정 로드 ─────────────────
  const hydrateAuthenticatedUser = useCallback(async (uid: string) => {
    // 유저별 설정(전문 분야 프리셋 · 고유명사 단어장) 로드
    if (activeOwner.current !== uid) return;
    const savedSettings = loadUserSettings(uid);
    if (savedSettings.domainPreset) setDomainPreset(savedSettings.domainPreset);
    if (savedSettings.customGlossary) {
      setCustomGlossary(sanitizeGlossaryEntries(savedSettings.customGlossary));
    }
    if (savedSettings.rxVoice) {
      setLiveVoice(savedSettings.rxVoice);
      try {
        localStorage.setItem('talksync_rx_voice', savedSettings.rxVoice);
      } catch {
        /* ignore */
      }
    }
    if (savedSettings.txVoice) {
      setTxVoice(savedSettings.txVoice);
      try {
        localStorage.setItem('talksync_tx_voice', savedSettings.txVoice);
      } catch {
        /* ignore */
      }
    }

    const [walletSnapshot, currentUser] = await Promise.all([refreshWallet(), getCurrentUser().catch(() => null)]);
    if (activeOwner.current !== uid || currentUser?.id !== uid) return;
    const managedAvailable = Boolean(walletSnapshot?.managedEnabled);

    const stored = getCachedApiKey(uid) ?? await loadDeviceKey(uid).catch(() => null);
    if (activeOwner.current !== uid) return;
    const value = getCachedApiKey(uid) ?? stored;
    if (value) {
      setCredential({ owner: uid, value });
    } else if (!managedAvailable) {
      setShowApiModal(true);
    }
  }, [refreshWallet]);

  useEffect(() => {
    let active = true;
    activeOwner.current = userId;

    const handleDeepLinkAuth = async (url: string, notifyToast = false) => {
      if (!url.startsWith('talksync://auth/')) return;
      const res = await processElectronAuthDeepLink(url);
      if (!active) return;

      if (res.signedIn) {
        setShowLoginModal(false);
        setLoginModalError(null);
        if (notifyToast) setLiveToast(isKoreanUi() ? '로그인되었습니다.' : 'Signed in successfully.');
        return;
      }

      if (res.fallbackProvider) {
        setShowLoginModal(true);
        setLoginModalError(
          isKoreanUi()
            ? '보안 확인을 위해 아래 버튼을 눌러 다시 한 번 로그인해 주세요.'
            : 'For security verification, please sign in once more using the button below.'
        );
        return;
      }

      if (res.error) {
        setShowLoginModal(true);
        setLoginModalError(res.error);
      }
    };

    let unsubDeepLink: (() => void) | undefined;
    if (window.electronAPI?.isElectron && window.electronAPI.onOAuthCallback) {
      unsubDeepLink = window.electronAPI.onOAuthCallback((url) => {
        void handleDeepLinkAuth(url, true);
      });
    }

    async function init() {
      if (window.electronAPI?.isElectron) {
        const pending = await consumePendingElectronDeepLinkOnce();
        if (pending && pending.startsWith('talksync://auth/')) {
          await handleDeepLinkAuth(pending, false);
        }
      }
      if (!active) return;
      if (userId) {
        await hydrateAuthenticatedUser(userId);
      } else {
        setShowLoginModal(true);
      }
    }

    void init();

    return () => {
      active = false;
      unsubDeepLink?.();
      activeOwner.current = '';
      clearCachedApiKey();
    };
  }, [hydrateAuthenticatedUser, userId]);

  // ── 자동 오디오 설정 결과 → device state 반영 ──────────
  // ready(TalkSync 전용)뿐 아니라 manual-review(VB-Cable 등)·no-cable에서도
  // 감지된 물리 마이크/이어폰/가상 출력을 즉시 반영해 MicTx 송출 및 수동 선택기가 동작하도록 한다.
  useEffect(() => {
    if (autoAudio.state === 'scanning' || autoAudio.state === 'error') return;
    const t = window.setTimeout(() => {
      setMicDeviceId(autoAudio.micId);
      setVirtualMicDeviceId(autoAudio.virtualMicId);
      setAppliedAutoVirtualMicId(autoAudio.virtualMicId);
      setEarphoneDeviceId(autoAudio.earphoneId);
      void setMicDevice(autoAudio.micId);
      void setVirtualMicDevice(autoAudio.virtualMicId);
      void setEarphoneDevice(autoAudio.earphoneId);
      if (autoAudio.state === 'ready') {
        setVirtualCableReady(true);
      }
      void refreshDevices();
    }, 0);
    return () => window.clearTimeout(t);
  }, [autoAudio.state, autoAudio.micId, autoAudio.virtualMicId, autoAudio.earphoneId, setMicDevice, setVirtualMicDevice, setEarphoneDevice, setVirtualCableReady, refreshDevices]);

  useEffect(() => {
    if (autoAudio.hasVirtualRoute) setVirtualCableReady(true);
  }, [autoAudio.hasVirtualRoute, setVirtualCableReady]);

  // ── 로그아웃 ────────────────────────────────
  async function handleLogout() {
    handleStopAll();
    clearCachedApiKey();
    activeOwner.current = '';
    setCredential(null);
    setShowSettingsModal(false);
    const supabase = getSupabaseClient();
    await supabase.auth.signOut();
    setShowLoginModal(true);
  }

  // ── Gemini Live Translate: TTS 출력 모드 전환 ─────────────────────────
  function handleCustomTTSToggle(enabled: boolean) {
    customTTS.setLiveCustomTTS(enabled);
    if (enabled) {
      geminiLive.enableCustomTTS(liveCustomTTSCallbackRef.current);
    } else {
      geminiLive.disableCustomTTS();
    }
  }

  // ── Gemini Live Translate: speaking 상태 폴링 (RAF) ───────────────
  // muteUntilRef는 렌더를 트리거하지 않으므로 RAF로 직접 polling — 값이 바뀔 때만 setState
  useEffect(() => {
    if (!liveActive) {
      queueMicrotask(() => setIsSpeakingLive(false));
      return;
    }
    const muteUntilRef = geminiLive.muteUntilRef;
    let rafId: number;
    let last: boolean | null = null;
    const poll = () => {
      const speaking = Date.now() < muteUntilRef.current;
      if (speaking !== last) {
        last = speaking;
        setIsSpeakingLive(speaking);
      }
      rafId = requestAnimationFrame(poll);
    };
    rafId = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(rafId);
  }, [liveActive, geminiLive.muteUntilRef]);

  // ── Gemini Live Translate Rx(상대 음성 → 내 이어폰): WS 상태 변화 감지 ──
  // 'ready' → 시스템 VAD 시작 / 'error' → 토스트 + 정리 / 예상치 못한 'disconnected' → 정리
  useEffect(() => {
    if (!liveStartedRef.current) return;

    if (geminiLive.state === 'ready' && !stopLiveSysVADRef.current) {
      liveWasReadyRef.current = true;
      const sysStream = getSysStream();
      if (pipeline.isSysActive && sysStream) {
        let cancelled = false;
        stopLiveSysVADRef.current = () => {
          cancelled = true;
        };
        attachDirectPcmStream(
          sysStream,
          {
            onAudioChunk: (base64) => geminiLive.sendAudioChunk(base64, 16000),
            onSpeechActivity: (active) => setIsVADProcessing(active),
          },
          {
            muteUntilRef: geminiLive.muteUntilRef,
            idleRmsThreshold: 0.0006,
            maxTrailingSilentFrames: 25,
            highPassHz: 80,
            suppressNoisePumping: true,
          }
        )
          .then((cleanup) => {
            if (cancelled) {
              cleanup();
              return;
            }
            stopLiveSysVADRef.current = cleanup;
          })
          .catch((err: Error) => {
            stopLiveSysVADRef.current = null;
            setLiveToast(
              isKo
                ? `시스템 오디오 스트리밍 실패: ${err.message}`
                : `System audio streaming failed: ${err.message}`
            );
            handleLiveStop();
          });
      } else {
        queueMicrotask(() => {
          setLiveToast(
            isKo
              ? '시스템 오디오 캡처가 비활성 상태입니다. 위 앱별 통역 패널을 권장합니다.'
              : 'System audio capture is inactive. We recommend using the App Audio Translation panel.'
          );
        });
      }
    }

    if (geminiLive.state === 'error') {
      const errMsg = geminiLive.error ?? GEMINI_LIVE_TRANSLATE_UNAVAILABLE_MESSAGE;
      queueMicrotask(() => {
        setLiveToast(errMsg);
        handleLiveStop();
      });
    }

    if (geminiLive.state === 'disconnected' && liveWasReadyRef.current) {
      liveWasReadyRef.current = false;
      liveStartedRef.current = false;
      stopLiveSysVADRef.current?.();
      stopLiveSysVADRef.current = null;
      queueMicrotask(() => {
        setLiveToast(
          isKo
            ? 'Gemini Live Translate 연결이 끊겼습니다. 다시 시작해 주세요.'
            : 'Gemini Live Translate connection closed. Please restart.'
        );
        setLiveActive(false);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geminiLive.state]);

  // ── Gemini Live Translate: 토스트 자동 소거 ────────────────────────
  useEffect(() => {
    if (!liveToast) return;
    const t = setTimeout(() => setLiveToast(null), 6000);
    return () => clearTimeout(t);
  }, [liveToast]);

  // ── P0 isolation hard-gate (device routing must protect AI-only claim)
  const buildIsolationGateInput = useCallback(
    () => ({
      scanState: autoAudio.state,
      bindingMode: autoAudio.bindingMode,
      inputs: pipeline.devices.inputs,
      outputs: pipeline.devices.outputs,
      micDeviceId,
      virtualMicDeviceId,
      earphoneDeviceId,
    }),
    [
      autoAudio.state,
      autoAudio.bindingMode,
      pipeline.devices.inputs,
      pipeline.devices.outputs,
      micDeviceId,
      virtualMicDeviceId,
      earphoneDeviceId,
    ]
  );
  const isolationGate = useMemo(
    () => evaluateIsolationHardGate(buildIsolationGateInput(), uiLang),
    [buildIsolationGateInput, uiLang]
  );

  function runWithAudioConsent(action: () => void) {
    if (presetBusyRef.current) return;
    if (hasStoredAudioConsent()) {
      action();
      return;
    }
    pendingConsentActionRef.current = action;
    setShowConsentModal(true);
  }

  async function acquireCredentials(
    channelId: ManagedChannelId,
    onRotateToken: (nextToken: string) => void,
    onForceStop: (reason: string) => void
  ): Promise<{ apiKey?: string; ephemeralToken?: string; model?: string } | null> {
    if (managed.authMode === 'managed' && managed.isManagedReady) {
      const res = await managed.acquireChannelSession(channelId, {
        onRotateToken,
        onForceStop,
      });
      if (!res) return null;
      if (res.fallbackToByok) {
        if (apiKey) {
          setLiveToast(
            isKo
              ? '서버 공용 GEMINI_API_KEY 시크릿 미설정 상태여서 개인 BYOK 키로 연결합니다.'
              : 'Server GEMINI_API_KEY is not configured; connecting with your personal BYOK key.'
          );
          return { apiKey };
        }
        setLiveToast(
          isKo
            ? '서버 공용 GEMINI_API_KEY 시크릿 설정 전입니다. 개인 Gemini API 키를 입력해 주세요.'
            : 'Server GEMINI_API_KEY is not configured yet. Please enter your personal Gemini API key.'
        );
        openApiKeyModal();
        return null;
      }
      const normalizedModel = res.liveModel.startsWith('models/')
        ? res.liveModel
        : `models/${res.liveModel}`;
      return { ephemeralToken: res.ephemeralToken, model: normalizedModel };
    }

    if (!apiKey) {
      if (!userId) {
        setShowLoginModal(true);
        return null;
      }
      openApiKeyModal();
      return null;
    }
    return { apiKey };
  }

  function markCountdownStart() {
    setCountdownSessionKey((k) => k + 1);
  }

  function handleStartMicTx() {
    selfTest.dismiss();
    runWithAudioConsent(() => {
      void startMicTxWithAuth();
    });
  }

  function handleStartSelfTest() {
    if (micTx.isRunning()) return;
    runWithAudioConsent(() => {
      void startSelfTestWithAuth();
    });
  }

  async function startSelfTestWithAuth() {
    if (micTx.isRunning()) return;

    const creds = await acquireCredentials(
      'tx',
      () => {},
      (reason) => {
        setLiveToast(reason);
        selfTest.dismiss();
        void managed.releaseChannelSession('tx');
      }
    );
    if (!creds) return;

    await selfTest.startTest({
      apiKey: creds.apiKey,
      ephemeralToken: creds.ephemeralToken,
      model: creds.model,
      sysLang,
      txVoice,
      micDeviceId,
      earphoneDeviceId,
      domainPreset,
      customGlossary,
      onSessionRelease: () => {
        void managed.releaseChannelSession('tx');
      },
    });
  }

  async function startMicTxWithAuth() {
    if (micTx.isRunning() || txAttempt.current) return;
    const attempt = txAttempt.current = Symbol();
    if (!preparingChannels.rx && !isRxActive) {
      markCountdownStart();
    }
    setPreparingChannels((prev) => ({ ...prev, tx: true }));

    try {
      if (isElectron) await targetAppCapture.prepareTeamsTx(micDeviceId);
      if (txAttempt.current !== attempt || !studioMountedRef.current) return;
      if (teamsCable.txId) setVirtualMicDeviceId(teamsCable.txId);
      const creds = await acquireCredentials(
        'tx',
        (nextToken) => micTx.rotateEphemeralToken(nextToken),
        (reason) => {
          setLiveToast(reason);
          micTx.stop();
          void managed.releaseChannelSession('tx');
        }
      );
      if (!creds) {
        setPreparingChannels((prev) => ({ ...prev, tx: false }));
        return;
      }

      if (txAttempt.current !== attempt || !studioMountedRef.current) {
        void managed.releaseChannelSession('tx');
        return;
      }
      const ok = await micTx.start({
        apiKey: creds.apiKey,
        ephemeralToken: creds.ephemeralToken,
        model: creds.model,
        sysLang,
        txVoice,
        micDeviceId,
        earphoneDeviceId,
        virtualMicDeviceId: teamsCable.txId ?? virtualMicDeviceId,
        domainPreset,
        customGlossary,
      });
      if (!ok) {
        void managed.releaseChannelSession('tx');
        setPreparingChannels((prev) => ({ ...prev, tx: false }));
      }
    } catch (error) {
      if (error instanceof Error && txAttempt.current === attempt) setLiveToast(error.message);
      setPreparingChannels((prev) => ({ ...prev, tx: false }));
    } finally {
      if (txAttempt.current === attempt) txAttempt.current = null;
      if (!micTx.isRunning() && teamsCable.txId) void teamsCable.stop('tx');
    }
  }

  // ── 원클릭 양방향 치환 시작 (Rx 상대 음성 더빙 + Tx 내 말 송출 분리 동시 기동) ──
  function handleLiveStart() {
    runWithAudioConsent(() => {
      void startLiveWithAuth();
    });
  }

  async function startLiveWithAuth() {
    if (browserTabRx.isRunning()) {
      setLiveToast(
        isKo
          ? 'Browser Tab Live Translate가 실행 중입니다. 먼저 중지해 주세요.'
          : 'Browser Tab Live Translate is running. Please stop it first.'
      );
      return;
    }

    if (targetAppRx.isRunning()) {
      setLiveToast(
        isKo
          ? '데스크톱 앱 통역이 실행 중입니다. 먼저 중지해 주세요.'
          : 'Desktop App Translation is running. Please stop it first.'
      );
      return;
    }

    const gate = evaluateIsolationHardGate(buildIsolationGateInput(), uiLang);
    if (!gate.ok) {
      setLiveToast(isolationGateDisabledReason(gate, uiLang));
      return;
    }

    if (!pipeline.isSysActive) {
      try {
        await pipeline.captureSystemAudio();
      } catch (e) {
        const msg = e instanceof Error ? e.message : isKo ? '시스템 오디오 캡처 실패' : 'System audio capture failed';
        setLiveToast(
          isKo
            ? `${msg} — 상대방 음성을 들으려면 데스크톱 앱별 통역 패널을 이용해 주세요.`
            : `${msg} — Please use the App Audio Translation panel to listen to counterpart speech.`
        );
        return;
      }
    }

    const rxCreds = await acquireCredentials(
      'rx',
      (nextToken) => geminiLive.rotateEphemeralToken(nextToken),
      (reason) => {
        setLiveToast(reason);
        handleLiveStop();
      }
    );
    if (!rxCreds) return;

    liveStartedRef.current = true;
    clearSubtitles();
    setLiveActive(true);
    setIsVADProcessing(false);

    if (liveCustomTTS) {
      geminiLive.enableCustomTTS(liveCustomTTSCallbackRef.current);
    } else {
      geminiLive.disableCustomTTS();
    }

    const targetLangEnglish =
      SUPPORTED_LANGUAGES.find((l) => l.code === micLang)?.englishName ?? 'English';
    const targetLanguageCode = toGeminiLiveTranslateLanguageCode(micLang);
    const systemInstruction = buildLiveTranslateInstruction(
      targetLangEnglish,
      domainPreset,
      customGlossary
    );

    // Rx 세션은 오직 상대방 음성을 내 이어폰(earphoneDeviceId)으로만 더빙 출력 (Tx 역류 차단)
    geminiLive.connect({
      apiKey: rxCreds.apiKey,
      ephemeralToken: rxCreds.ephemeralToken,
      model: rxCreds.model,
      voiceName: liveVoice,
      outputDeviceId: earphoneDeviceId,
      translationTargetLanguageCode: targetLanguageCode,
      ...(systemInstruction ? { systemInstruction } : {}),
    }).catch((err: Error) => {
      setLiveToast(isKo ? `수신(Rx) 연결 실패: ${err.message}` : `Rx connection failed: ${err.message}`);
      liveStartedRef.current = false;
      setLiveActive(false);
      void managed.releaseChannelSession('rx');
    });

    // Tx 세션(내 말 → 상대 언어 → 가상 마이크)이 꺼져 있으면 동일 홀드로 동시 시작
    if (!micTx.isRunning()) {
      void startMicTxWithAuth();
    }
  }

  // ── 양방향 치환 정지 ─────────────────────────────────────────────
  function handleLiveStop() {
    liveStartedRef.current = false;
    liveWasReadyRef.current = false;
    stopLiveSysVADRef.current?.();
    stopLiveSysVADRef.current = null;
    geminiLive.disconnect();
    geminiLive.disableCustomTTS();
    micTx.stop();
    setLiveActive(false);
    setIsVADProcessing(false);
    setIsSpeakingLive(false);
    void managed.endManagedSession();
  }

  function showDesktopSelectionRequired() {
    setLiveToast(
      isKo ? '먼저 통역할 앱을 선택해 주세요.' : 'Select an app to interpret first.'
    );
  }

  function handleStartTargetApp() {
    if (presetBusyRef.current) return;
    const selection = targetAppCapture.getSelection();
    if (!selection) {
      showDesktopSelectionRequired();
      return;
    }
    runWithAudioConsent(() => {
      void startTargetAppWithAuth(selection);
    });
  }

  async function startTargetAppWithAuth(selection: AppAudioSelection) {
    if (presetBusyRef.current) return;
    if (selection !== targetAppCapture.getSelection()) {
      showDesktopSelectionRequired();
      return;
    }
    if (liveActive) {
      setLiveToast(
        isKo
          ? '원클릭 양방향 치환이 실행 중입니다. 먼저 중지해 주세요.'
          : 'Bidirectional voice replacement is running. Please stop it first.'
      );
      return;
    }
    if (browserTabRx.isRunning()) {
      setLiveToast(
        isKo
          ? '브라우저/탭 오디오 통역이 실행 중입니다. 먼저 중지해 주세요.'
          : 'Browser Tab translation is running. Please stop it first.'
      );
      return;
    }

    if (!preparingChannels.tx && !isTxActive) {
      markCountdownStart();
    }
    setPreparingChannels((prev) => ({ ...prev, rx: true }));

    try {
      const captureReady = await targetAppRx.ensureCapture(selection, earphoneDeviceId);
      if (!captureReady) {
        setPreparingChannels((prev) => ({ ...prev, rx: false }));
        return;
      }

      const creds = await acquireCredentials(
        'rx',
        (nextToken) => targetAppRx.rotateEphemeralToken(nextToken),
        (reason) => {
          setLiveToast(reason);
          void targetAppRx.stopAll();
          void managed.releaseChannelSession('rx');
        }
      );
      if (!creds) {
        setPreparingChannels((prev) => ({ ...prev, rx: false }));
        return;
      }

      const ok = await targetAppRx.start({
        selection,
        apiKey: creds.apiKey,
        ephemeralToken: creds.ephemeralToken,
        model: creds.model,
        liveActive,
        browserTabActive: browserTabRx.isRunning(),
        micLang,
        liveVoice,
        earphoneDeviceId,
        domainPreset,
        customGlossary,
      });
      if (!ok) {
        void managed.releaseChannelSession('rx', true);
        setPreparingChannels((prev) => ({ ...prev, rx: false }));
      }
    } catch {
      setPreparingChannels((prev) => ({ ...prev, rx: false }));
    } finally {
      if (!targetAppRx.isRunning() && targetAppCapture.hasCapture(selection)) {
        void targetAppCapture.stopCapture();
      }
    }
  }

  function handleStartBrowserTab() {
    runWithAudioConsent(() => {
      void startBrowserTabWithAuth();
    });
  }

  async function startBrowserTabWithAuth() {
    if (targetAppRx.isRunning()) {
      setLiveToast(
        isKo
          ? '데스크톱 앱 통역이 실행 중입니다. 먼저 중지해 주세요.'
          : 'Desktop App Translation is running. Please stop it first.'
      );
      return;
    }
    if (liveActive) {
      setLiveToast(
        isKo
          ? '원클릭 양방향 치환이 실행 중입니다. 먼저 중지해 주세요.'
          : 'Bidirectional voice replacement is running. Please stop it first.'
      );
      return;
    }
    if (!browserTabRx.hasLiveTrack()) {
      setLiveToast(
        isKo
          ? '오디오 트랙이 없습니다. 먼저 브라우저/탭 오디오를 공유해 주세요.'
          : 'No audio track found. Please share browser/tab audio first.'
      );
      return;
    }

    if (!preparingChannels.tx && !isTxActive) {
      markCountdownStart();
    }
    setPreparingChannels((prev) => ({ ...prev, rx: true }));

    try {
      const creds = await acquireCredentials(
        'rx',
        (nextToken) => browserTabRx.rotateEphemeralToken(nextToken),
        (reason) => {
          setLiveToast(reason);
          browserTabRx.stop();
          void managed.releaseChannelSession('rx');
        }
      );
      if (!creds) {
        setPreparingChannels((prev) => ({ ...prev, rx: false }));
        return;
      }

      const ok = await browserTabRx.start({
        apiKey: creds.apiKey,
        ephemeralToken: creds.ephemeralToken,
        model: creds.model,
        liveActive,
        micLang,
        liveVoice,
        earphoneDeviceId,
        domainPreset,
        customGlossary,
      });
      if (!ok) {
        void managed.releaseChannelSession('rx', true);
        setPreparingChannels((prev) => ({ ...prev, rx: false }));
      }
    } catch {
      setPreparingChannels((prev) => ({ ...prev, rx: false }));
    }
  }

  function handleStartSimultaneous(preset?: MeetingPreset, matchedApp?: AppAudioSelection) {
    if (presetBusyRef.current) return;
    const desktopSelection = isElectron === true ? targetAppCapture.getSelection() : null;
    if (isElectron === true && !desktopSelection) {
      showDesktopSelectionRequired();
      return;
    }
    selfTest.dismiss();
    runWithAudioConsent(() => {
      void startSimultaneousWithAuth(desktopSelection, preset, matchedApp);
    });
  }

  async function startSimultaneousWithAuth(
    desktopSelection: AppAudioSelection | null,
    preset?: MeetingPreset,
    matchedApp?: AppAudioSelection
  ) {
    if (presetBusyRef.current || txAttempt.current || (isRxActive && isTxActive)) return;

    if (isElectron === true) {
      if (!desktopSelection || desktopSelection !== targetAppCapture.getSelection()) {
        showDesktopSelectionRequired();
        return;
      }
      if (preset) {
        presetBusyRef.current = true;
        try {
          const apps = await targetAppCapture.refreshApps();
          const stillMatches = matchedApp && apps?.some((app) =>
            app.pid === matchedApp.pid &&
            app.creationTime === matchedApp.creationTime &&
            Boolean(findMeetingPresetApp(preset, [app]))
          );
          if (!studioMountedRef.current) return;
          if (!matchedApp || desktopSelection.pid !== matchedApp.pid ||
              desktopSelection.creationTime !== matchedApp.creationTime ||
              desktopSelection !== targetAppCapture.getSelection() || !stillMatches) {
            setLiveToast(
              isKo ? '선택한 앱이 변경되었습니다. 프리셋을 다시 적용해 주세요.' : 'The selected app changed. Apply the preset again.'
            );
            return;
          }
        } finally {
          presetBusyRef.current = false;
        }
      }
    } else if (!browserTabRx.hasLiveTrack()) {
      setLiveToast(
        isKo
          ? '먼저 [탭 소리 연결]에서 통역할 탭을 공유해 주세요.'
          : 'Use [Connect Tab Audio] to share the tab you want to interpret first.'
      );
      return;
    }

    if (desktopSelection && isRxActive) return startMicTxWithAuth();
    if (desktopSelection && isTxActive) return startTargetAppWithAuth(desktopSelection);
    const attempt = txAttempt.current = Symbol();
    markCountdownStart();
    setPreparingChannels({ rx: true, tx: true });

    try {
      // Teams speaker consent must precede any metered session.
      if (desktopSelection && !(await targetAppRx.ensureCapture(desktopSelection, earphoneDeviceId, micDeviceId))) {
        if (desktopSelection !== targetAppCapture.getSelection()) showDesktopSelectionRequired();
        setPreparingChannels({ rx: false, tx: false });
        return;
      }
      if (attempt !== txAttempt.current || !studioMountedRef.current) return;
      if (teamsCable.txId) setVirtualMicDeviceId(teamsCable.txId);
      let rxCreds: { apiKey?: string; ephemeralToken?: string; model?: string } | null = null;
      let txCreds: { apiKey?: string; ephemeralToken?: string; model?: string } | null = null;

      if (managed.authMode === 'managed' && managed.isManagedReady) {
        const dual = await managed.acquireDualChannelSession(
          {
            onRotateToken: (nextToken) => {
              if (isElectron === true) {
                targetAppRx.rotateEphemeralToken(nextToken);
              } else {
                browserTabRx.rotateEphemeralToken(nextToken);
              }
            },
            onForceStop: (reason) => {
              setLiveToast(reason);
              if (isElectron === true) {
                void targetAppRx.stopAll();
              } else {
                browserTabRx.stop();
              }
              void managed.releaseChannelSession('rx');
            },
          },
          {
            onRotateToken: (nextToken) => micTx.rotateEphemeralToken(nextToken),
            onForceStop: (reason) => {
              setLiveToast(reason);
              micTx.stop();
              void managed.releaseChannelSession('tx');
            },
          }
        );

        if (!dual) {
          setPreparingChannels({ rx: false, tx: false });
          return;
        }
        if (dual.fallbackToByok) {
          if (apiKey) {
            rxCreds = { apiKey };
            txCreds = { apiKey };
          } else {
            openApiKeyModal();
            setPreparingChannels({ rx: false, tx: false });
            return;
          }
        } else {
          const normalizedModel = dual.liveModel.startsWith('models/')
            ? dual.liveModel
            : `models/${dual.liveModel}`;
          rxCreds = { ephemeralToken: dual.rxToken, model: normalizedModel };
          txCreds = { ephemeralToken: dual.txToken, model: normalizedModel };
        }
      } else {
        if (!apiKey) {
          if (!userId) setShowLoginModal(true);
          else openApiKeyModal();
          setPreparingChannels({ rx: false, tx: false });
          return;
        }
        rxCreds = { apiKey };
        txCreds = { apiKey };
      }

      if (attempt !== txAttempt.current || !studioMountedRef.current || (desktopSelection && !targetAppCapture.hasCapture(desktopSelection))) {
        setPreparingChannels({ rx: false, tx: false });
        if (!isRxActive) void managed.releaseChannelSession('rx', !isTxActive);
        if (!isTxActive) void managed.releaseChannelSession('tx', !isRxActive);
        return;
      }

      const startRxTask = async (): Promise<boolean> => {
        if (desktopSelection) {
          return targetAppRx.start({
            selection: desktopSelection,
            apiKey: rxCreds?.apiKey,
            ephemeralToken: rxCreds?.ephemeralToken,
            model: rxCreds?.model,
            liveActive,
            browserTabActive: browserTabRx.isRunning(),
            micLang,
            liveVoice,
            earphoneDeviceId,
            domainPreset,
            customGlossary,
          });
        }
        return browserTabRx.start({
          apiKey: rxCreds?.apiKey,
          ephemeralToken: rxCreds?.ephemeralToken,
          model: rxCreds?.model,
          liveActive,
          micLang,
          liveVoice,
          earphoneDeviceId,
          domainPreset,
          customGlossary,
        });
      };

      const startTxTask = async (): Promise<boolean> =>
        micTx.start({
          apiKey: txCreds?.apiKey,
          ephemeralToken: txCreds?.ephemeralToken,
          model: txCreds?.model,
          sysLang,
          txVoice,
          micDeviceId,
          earphoneDeviceId,
          virtualMicDeviceId: teamsCable.txId ?? virtualMicDeviceId,
          domainPreset,
          customGlossary,
        });

      const [rxOk, txOk] = await Promise.all([startRxTask(), startTxTask()]);
      if (!rxOk) {
        setPreparingChannels((prev) => ({ ...prev, rx: false }));
        void managed.releaseChannelSession('rx', !txOk);
      }
      if (!txOk) {
        setPreparingChannels((prev) => ({ ...prev, tx: false }));
        void managed.releaseChannelSession('tx', !rxOk);
      }
    } catch {
      setPreparingChannels({ rx: false, tx: false });
    } finally {
      if (txAttempt.current === attempt) txAttempt.current = null;
      if (!micTx.isRunning() && teamsCable.txId) void teamsCable.stop('tx');
      if (desktopSelection && !isRxActive && !targetAppRx.isRunning() && targetAppCapture.hasCapture(desktopSelection)) {
        void targetAppCapture.stopCapture();
      }
    }
  }

  function handleCancelPreparingOrConnecting() {
    txAttempt.current = null;
    void teamsCable.stop('tx');
    setPreparingChannels({ rx: false, tx: false });
    if (isElectron === true) {
      void targetAppRx.stopAll();
    } else {
      browserTabRx.stop();
    }
    micTx.stop();
    void managed.endManagedSession(true);
  }

  function handleStopAll() {
    txAttempt.current = null;
    void teamsCable.stop('tx');
    setPreparingChannels({ rx: false, tx: false });
    if (liveActive) {
      handleLiveStop();
      return;
    }
    if (isElectron === true) {
      void targetAppRx.stopAll();
    } else {
      browserTabRx.stop();
    }
    micTx.stop();
    void managed.endManagedSession();
  }

  async function closeMeetingSetup() {
    if (presetBusyRef.current || !studioMountedRef.current) return false;
    setShowMeetingMicModal(false);
    return true;
  }

  async function restoreMeetingPreset(mode: MeetingPreset): Promise<DesktopPresetApplyResult> {
    try {
      const result = await window.electronAPI?.restoreMeetingVoicePreset?.(mode);
      if (result?.ok && !result.active && !result.pending) {
        if (mode === 'teams') teamsCable.closeRecoveryMonitor('teams');
        return { ok: true };
      }
    } catch {
      // The main process retains the journal until both fields are accounted for.
    }
    const name = meetingAppNames[mode];
    return { ok: false, pending: true, recoveryMode: mode, message: isKo
      ? `${name} 설정 복원이 대기 중입니다. 앱을 열고 복원을 다시 시도해 주세요.`
      : `Open ${name} and retry settings restoration.` };
  }

  async function retryMeetingPreset(mode: MeetingPreset): Promise<DesktopPresetApplyResult> {
    if (presetBusyRef.current || anySessionActive || isPreparingOrConnecting ||
        ['starting', 'capturing'].includes(targetAppCapture.state) ||
        ['connecting', 'recording', 'synthesizing', 'playing'].includes(selfTest.state)) {
      return { ok: false, pending: true, message: isKo
        ? '현재 오디오 작업을 마친 후 복원을 다시 시도해 주세요.'
        : 'Finish the current audio operation before retrying restoration.' };
    }
    presetBusyRef.current = true;
    try { return await restoreMeetingPreset(mode); }
    finally { presetBusyRef.current = false; }
  }

  async function handleApplyDesktopPreset(preset: MeetingPreset): Promise<DesktopPresetApplyResult> {
    const failure = (ko: string, en: string): DesktopPresetApplyResult => ({
      ok: false, message: isKo ? ko : en,
    });
    const api = window.electronAPI;
    if (!isElectron || !api?.applyMeetingVoicePreset || !api.restoreMeetingVoicePreset) {
      return failure('Windows 데스크톱 앱에서 설정해 주세요.', 'Open the Windows desktop app to apply this preset.');
    }
    if (meetingPresetAudioLoading) {
      return failure('오디오 장치를 확인하는 중입니다. 잠시 기다려 주세요.', 'Checking audio devices. Please wait.');
    }
    if (presetBusyRef.current || anySessionActive || isPreparingOrConnecting ||
        showConsentModal || ['starting', 'capturing'].includes(targetAppCapture.state) ||
        ['connecting', 'recording', 'synthesizing', 'playing'].includes(selfTest.state)) {
      return failure('현재 오디오 작업을 마친 후 다시 선택해 주세요.', 'Finish the current audio operation before applying a preset.');
    }
    presetBusyRef.current = true;
    const interrupted = () => failure('설정이 중단되었습니다.', 'Setup was interrupted.');
    try {
      const apps = await targetAppCapture.refreshApps();
      if (!studioMountedRef.current) return interrupted();
      if (!apps) return failure('실행 중인 앱을 조회하지 못했습니다.', 'Could not list running apps.');
      const currentSelection = targetAppCapture.getSelection();
      const selected = currentSelection && apps.find((app) =>
        app.pid === currentSelection.pid && app.creationTime === currentSelection.creationTime
      );
      const matched = (selected && findMeetingPresetApp(preset, [selected])) || findMeetingPresetApp(preset, apps);
      if (!matched?.creationTime) return failure('선택한 앱을 실행한 후 다시 적용해 주세요.', 'Open the selected desktop app and apply the preset again.');
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (!studioMountedRef.current) return interrupted();
      const pair = preset === 'teams' ? resolveTeamsCables(devices) : null;
      if (pair === 'incomplete') return failure('CABLE-A와 B의 연결을 확인하세요.', 'Check CABLE-A and B.');
      let output = pair?.tx.render ?? devices.find((device) => device.kind === 'audiooutput' && device.deviceId === virtualMicDeviceId);
      if (!findMeetingPresetVirtualInput(output, devices)) {
        const candidates = devices.filter((device) => device.kind === 'audiooutput' && findMeetingPresetVirtualInput(device, devices));
        if (candidates.length === 1) output = candidates[0];
      }
      const pairedInput = findMeetingPresetVirtualInput(output, devices);
      if (!output || !pairedInput) {
        return failure('오디오 설정에서 가상 장치 설치 및 송출 장치 선택을 확인해 주세요.', 'Check the virtual driver installation and select its output in Audio settings.');
      }

      for (const other of meetingPresets) {
        if (other === preset) continue;
        const restored = await restoreMeetingPreset(other);
        if (!restored.ok) return restored;
      }
      if (!studioMountedRef.current) return interrupted();
      const name = meetingAppNames[preset];
      const result = await api.applyMeetingVoicePreset(preset, pairedInput.label, matched.pid);
      if (!result.ok || !result.active || result.pending) {
        const pending = result.pending || result.active;
        const message = pending
          ? (isKo ? `${name} 설정 복원이 대기 중입니다. 앱을 열고 복원을 다시 시도해 주세요.` : `Open ${name} and retry settings restoration.`)
          : (isKo ? `${name} 오디오 설정을 확인하지 못했습니다. 앱의 오디오 설정을 열고 다시 시도해 주세요.` : `Open the audio settings in ${name} and try again.`);
        return { ok: false, pending, recoveryMode: preset, message };
      }
      if (!studioMountedRef.current) return interrupted();
      setVirtualMicDeviceId(output.deviceId);
      void setVirtualMicDevice(output.deviceId);
      return { ok: true, matchedPid: matched.pid, matchedCreationTime: matched.creationTime, matchedAppName: name,
        virtualMicName: pairedInput.label, outputDeviceId: output.deviceId };
    } catch {
      return { ok: false, pending: true, recoveryMode: preset, message: isKo
        ? '오디오 설정을 확인할 수 없습니다. 사용 중인 앱을 열고 복구 상태를 확인해 주세요.'
        : 'Open the app you are using and check its audio recovery status.' };
    } finally {
      presetBusyRef.current = false;
    }
  }

  // Isolation hard-gate is source of truth; virtualCableReady remains for banner timing only
  const fullVoiceReplacementReady = isolationGate.ok && virtualCableReady !== false;
  const isolationDisabledReason =
    isolationGateDisabledReason(isolationGate, uiLang) ||
    (isKo ? '양방향 치환 모드는 드라이버 필요' : 'Driver required for bidirectional mode');
  const livePhase: LivePhase =
    isSpeakingLive   ? 'speaking'
    : isVADProcessing  ? 'processing'
    :                   'listening';
  const isBrowserTabActive =
    browserTabRx.panelLiveState === 'connecting' || browserTabRx.panelLiveState === 'translating';
  const isTargetAppActive =
    targetAppRx.panelLiveState === 'connecting' || targetAppRx.panelLiveState === 'translating';
  const isRxActive = liveActive || isBrowserTabActive || isTargetAppActive;
  const isTxActive = micTx.txState === 'connecting' || micTx.txState === 'transmitting';
  const anySessionActive = isRxActive || isTxActive;
  const isRxPreparingOrConnecting =
    preparingChannels.rx ||
    browserTabRx.panelLiveState === 'connecting' ||
    targetAppRx.panelLiveState === 'connecting';
  const isTxPreparingOrConnecting =
    preparingChannels.tx || micTx.txState === 'connecting';
  const isRxTranslatingReady =
    browserTabRx.panelLiveState === 'translating' ||
    targetAppRx.panelLiveState === 'translating' ||
    (liveActive && geminiLive.state === 'ready');
  const isTxTransmittingReady = micTx.txState === 'transmitting';
  const isPreparingOrConnecting = isRxPreparingOrConnecting || isTxPreparingOrConnecting;
  const isAnyChannelReady = isRxTranslatingReady || isTxTransmittingReady;
  const hasSharedTabAudio = browserTabAudio.state === 'sharing' && browserTabAudio.hasAudioTrack;
  const isSelectingTab = browserTabAudio.state === 'selecting';
  const canShareTabAudio = isElectron === false && typeof navigator.mediaDevices?.getDisplayMedia === 'function';
  const tabShareAction = hasSharedTabAudio
    ? isKo ? '탭 변경' : 'Change Tab'
    : isKo ? '탭 소리 연결' : 'Connect Tab Audio';
  const tabSourceStatus = isSelectingTab
    ? isKo ? '브라우저 공유 창에서 선택을 기다리는 중입니다.' : 'Waiting for your selection in the browser share dialog.'
    : !canShareTabAudio
      ? isKo ? '이 브라우저에서는 탭 오디오 공유를 사용할 수 없습니다.' : 'Tab audio sharing is unavailable in this browser.'
      : hasSharedTabAudio
        ? isKo ? '오디오가 연결되었습니다.' : 'Audio connected.'
        : isKo
          ? '브라우저 공유 창에서 탭을 고르고 ‘탭 오디오 공유’를 켜 주세요.'
          : 'In the browser share dialog, select a tab and turn on Share tab audio.';
  const tabShareDisabled =
    isSelectingTab || isRxActive || isRxPreparingOrConnecting || browserTabRx.panelLiveState === 'stopping';

  const wasRxActiveRef = useRef(false);
  const wasTxActiveRef = useRef(false);
  const prevPreparingRef = useRef(false);
  const { releaseChannelSession, markSessionReady } = managed;

  useEffect(() => {
    anySessionActiveRef.current = anySessionActive;
  }, [anySessionActive]);

  useEffect(() => {
    const clearRx =
      preparingChannels.rx &&
      browserTabRx.panelLiveState !== 'connecting' &&
      targetAppRx.panelLiveState !== 'connecting' &&
      (isRxTranslatingReady ||
        browserTabRx.panelLiveState === 'error' ||
        targetAppRx.panelLiveState === 'error' ||
        browserTabRx.panelLiveState === 'stopped' ||
        targetAppRx.panelLiveState === 'stopped');
    const clearTx =
      preparingChannels.tx &&
      micTx.txState !== 'connecting' &&
      (isTxTransmittingReady || micTx.txState === 'error');
    if (!clearRx && !clearTx) return;
    const t = window.setTimeout(() => {
      setPreparingChannels((prev) => ({
        rx: clearRx ? false : prev.rx,
        tx: clearTx ? false : prev.tx,
      }));
    }, 0);
    return () => window.clearTimeout(t);
  }, [
    preparingChannels.rx,
    preparingChannels.tx,
    browserTabRx.panelLiveState,
    targetAppRx.panelLiveState,
    micTx.txState,
    isRxTranslatingReady,
    isTxTransmittingReady,
  ]);

  useEffect(() => {
    const wasPreparing = prevPreparingRef.current;
    prevPreparingRef.current = isPreparingOrConnecting;
    if (wasPreparing && !isPreparingOrConnecting && isAnyChannelReady) {
      const showTimer = window.setTimeout(() => {
        setReadyBanner(
          isKo ? '✓ 통역 준비 완료! 지금 말씀하세요' : '✓ Translation Ready! Speak now'
        );
      }, 0);
      const hideTimer = window.setTimeout(() => {
        setReadyBanner(null);
      }, 2000);
      return () => {
        window.clearTimeout(showTimer);
        window.clearTimeout(hideTimer);
      };
    }
  }, [isPreparingOrConnecting, isAnyChannelReady, isKo]);

  useEffect(() => {
    const anyReady =
      (liveActive && geminiLive.state === 'ready') ||
      browserTabRx.panelLiveState === 'translating' ||
      targetAppRx.panelLiveState === 'translating' ||
      micTx.txState === 'transmitting';
    if (anyReady) {
      markSessionReady();
    }
  }, [
    liveActive,
    geminiLive.state,
    browserTabRx.panelLiveState,
    targetAppRx.panelLiveState,
    micTx.txState,
    markSessionReady,
  ]);

  useEffect(() => {
    if (wasRxActiveRef.current && !isRxActive) {
      void releaseChannelSession('rx');
    }
    wasRxActiveRef.current = isRxActive;
  }, [isRxActive, releaseChannelSession]);

  useEffect(() => {
    if (wasTxActiveRef.current && !isTxActive) {
      void releaseChannelSession('tx');
      if (teamsCable.txId) void teamsCable.stop('tx');
    }
    wasTxActiveRef.current = isTxActive;
  }, [isTxActive, releaseChannelSession, teamsCable]);

  useEffect(() => {
    if (isTxActive && teamsCable.txId && micTx.txWarning) {
      txAttempt.current = null;
      setPreparingChannels(prev => ({ ...prev, tx: false }));
      setLiveToast(micTx.txWarning);
      micTx.stop();
    }
  }, [isTxActive, teamsCable, micTx.txWarning, micTx.stop]);

  const selectedVirtualMicLabel =
    pipeline.devices.outputs.find((d) => d.deviceId === virtualMicDeviceId)?.label ||
    autoAudio.labels.virtualMic ||
    '';
  const meetingPresetOutput = pipeline.devices.outputs.find((device) => device.deviceId === virtualMicDeviceId);
  const meetingPresetInput = findMeetingPresetVirtualInput(meetingPresetOutput, [...pipeline.devices.inputs, ...pipeline.devices.outputs]);
  const txRoutingActiveRef = useRef(false);

  const pairedMicLabel = meetingPresetInput?.label;
  // The main process owns the restore journal, including after the renderer closes.
  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;

    if (isTxActive && pairedMicLabel && !teamsCable.txId) {
      if (!txRoutingActiveRef.current) {
        txRoutingActiveRef.current = true;
        void api.activateTxAudioRouting?.(pairedMicLabel, pairedMicLabel).catch(() => {
          if (studioMountedRef.current) setLiveToast(isKo ? '사용 중인 앱의 마이크 입력을 확인해 주세요.' : 'Check the microphone input in the app you are using.');
        });
      }
      return;
    }

    if (txRoutingActiveRef.current) {
      txRoutingActiveRef.current = false;
      void api.restoreAudioRouting?.().then((status) => {
        if (status.txSwitchedActive && studioMountedRef.current) setLiveToast(isKo ? '원래 마이크를 연결해 주세요. 복원이 대기 중입니다.' : 'Reconnect the original microphone. Restoration is pending.');
      }).catch(() => {
        if (studioMountedRef.current) setLiveToast(isKo ? 'Windows 마이크 복원이 대기 중입니다.' : 'Windows microphone restoration is pending.');
      });
    }
  }, [isTxActive, pairedMicLabel, isKo, teamsCable]);

  useEffect(() => {
    studioMountedRef.current = true;
    return () => {
      studioMountedRef.current = false;
      if (txRoutingActiveRef.current) {
        txRoutingActiveRef.current = false;
        void window.electronAPI?.restoreAudioRouting?.().catch(() => {});
      }
    };
  }, []);

  const isManagedMode = managed.authMode === 'managed' && managed.isManagedReady;
  const authReady = isManagedMode ? managed.canStartManaged : Boolean(apiKey);
  const authMissingLabel =
    !userId && !apiKey
      ? isKo
        ? '로그인 필요'
        : 'Sign In'
      : isManagedMode
        ? isKo
          ? '시간 충전 필요'
          : 'Top Up'
        : isKo
          ? 'API 키 필요'
          : 'Set Key';
  const feedPhase: LivePhase = liveActive
    ? livePhase
    : isPreparingOrConnecting
      ? 'processing'
      : 'listening';

  useEffect(() => {
    window.electronAPI?.pushOverlaySubtitles?.({
      subtitles: liveSubtitles,
      active: anySessionActive,
      targetLabel: listenLanguageLabel,
    });
  }, [liveSubtitles, anySessionActive, listenLanguageLabel]);

  const activePreset = getDomainPresetText(domainPreset, uiLang);

  const summaryTurns: TranscriptTurnInput[] = useMemo(
    () =>
      liveSubtitles
        .filter((s) => Boolean(s.sourceText?.trim()) || Boolean(s.text?.trim()))
        .map((s) => ({
          speaker: s.speaker === 'tx' ? 'tx' : 'rx',
          speakerLabel: s.speakerLabel,
          sourceText: s.sourceText,
          translatedText: s.text,
          timestamp: s.timestamp,
        })),
    [liveSubtitles]
  );

  function handleDomainPresetChange(nextPreset: DomainPresetId) {
    setDomainPreset(nextPreset);
    if (userId) saveUserSettings(userId, { domainPreset: nextPreset });
  }

  const handleRxVoiceChange = useCallback(
    (nextVoice: string) => {
      setLiveVoice(nextVoice);
      try {
        localStorage.setItem('talksync_rx_voice', nextVoice);
      } catch {
        /* ignore */
      }
      if (userId) saveUserSettings(userId, { rxVoice: nextVoice });
    },
    [userId]
  );

  const handleTxVoiceChange = useCallback(
    (nextVoice: string) => {
      setTxVoice(nextVoice);
      try {
        localStorage.setItem('talksync_tx_voice', nextVoice);
      } catch {
        /* ignore */
      }
      if (userId) saveUserSettings(userId, { txVoice: nextVoice });
    },
    [userId]
  );

  function handleSaveGlossary(nextEntries: GlossaryEntry[]) {
    const clean = sanitizeGlossaryEntries(nextEntries);
    setCustomGlossary(clean);
    if (userId) saveUserSettings(userId, { customGlossary: clean });
  }

  async function runGenerateSummary() {
    if (summaryTurns.length === 0) {
      setSummaryError(
        isKo
          ? '요약할 통역 대본이 없습니다. 먼저 대화를 진행해 주세요.'
          : 'No transcript turns to summarize yet. Run a session first.'
      );
      return;
    }
    setSummaryLoading(true);
    setSummaryError(null);

    const res = await requestMeetingSummary({
      turns: summaryTurns,
      outputLanguageLabel: listenLanguageLabel,
      domainLabel: activePreset.shortLabel,
      authMode: isManagedMode ? 'managed' : 'byok',
      apiKey,
    });

    setSummaryLoading(false);
    if (!res.ok) {
      setSummaryError(res.error);
      return;
    }
    setSummaryMarkdown(res.summary);
    setSummaryModel(res.model);
    setSummaryVia(res.via);
  }

  function handleOpenSummary() {
    setShowSummaryModal(true);
    if (!summaryMarkdown && !summaryLoading && summaryTurns.length > 0) {
      void runGenerateSummary();
    }
  }

  function handleDownloadTranscript() {
    const md = formatTranscriptMarkdown(summaryTurns, {
      domainLabel: activePreset.shortLabel,
      myLangLabel: listenLanguageLabel,
      peerLangLabel: meetingVoiceLanguageLabel,
      summaryMarkdown: summaryMarkdown || undefined,
      uiLang,
    });
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    a.href = url;
    a.download = `talksync-meeting-${dateStamp}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setLiveToast(
      isKo ? '📥 회의 대본(.md)을 다운로드했습니다.' : '📥 Downloaded meeting transcript (.md).'
    );
  }

  async function handleCopyTranscript() {
    const md = formatTranscriptMarkdown(summaryTurns, {
      domainLabel: activePreset.shortLabel,
      myLangLabel: listenLanguageLabel,
      peerLangLabel: meetingVoiceLanguageLabel,
      summaryMarkdown: summaryMarkdown || undefined,
      uiLang,
    });
    try {
      await navigator.clipboard.writeText(md);
      setLiveToast(
        isKo ? '회의 대본을 클립보드에 복사했습니다.' : 'Copied meeting transcript to clipboard.'
      );
    } catch {
      setLiveToast(
        isKo ? '클립보드 복사에 실패했습니다.' : 'Failed to copy to clipboard.'
      );
    }
  }

  const displayAppVersion = isElectron === true ? desktopCurrentVersion : APP_VERSION;

  const isSuccessToast = Boolean(
    liveToast &&
      (liveToast.includes('복사') ||
        liveToast.includes('완료') ||
        liveToast.includes('로그인되었습니다') ||
        liveToast.includes('다운로드') ||
        liveToast.includes('Copied') ||
        liveToast.includes('Downloaded') ||
        liveToast.includes('Signed in') ||
        liveToast.includes('updated'))
  );

  return (
    <>
      {/* Gemini Live Translate 상태 / 알림 토스트 */}
      {liveToast && (
        <div className="fixed top-4 right-4 z-[150] bg-zinc-900/95 backdrop-blur-md border border-white/10 text-white px-4 py-3 rounded-2xl shadow-2xl text-sm flex items-center gap-2.5 max-w-xs animate-in slide-in-from-right-4">
          <span
            className={`shrink-0 w-5 h-5 rounded-full flex items-center justify-center ${
              isSuccessToast ? 'bg-emerald-500 text-white' : 'bg-rose-500 text-white'
            }`}
          >
            {isSuccessToast ? <CheckIcon size={12} /> : <AlertIcon size={12} />}
          </span>
          <span className="leading-relaxed">{liveToast}</span>
        </div>
      )}

      {/* 인앱 로그인 모달 (미로그인 실행 또는 로그아웃 시 표시) */}
      {showLoginModal && (
        <StudioLoginModal
          initialError={loginModalError}
          onClose={() => {
            setShowLoginModal(false);
            setLoginModalError(null);
          }}
        />
      )}

      {/* 회의 앱 마이크 설정 */}
      {showMeetingMicModal && (
        <MeetingMicSetupModal
          isElectron={isElectron === true}
          audioDevicesLoading={meetingPresetAudioLoading}
          hasVirtualMic={Boolean(meetingPresetInput)}
          virtualMicOutputId={meetingPresetInput ? virtualMicDeviceId : ''}
          pairedMicName={meetingPresetInput?.label}
          sharedSourceLabel={isElectron === true ? undefined : browserTabAudio.sourceLabel}
          runningApps={targetAppCapture.apps}
          selectedApp={targetAppCapture.selectedApp}
          onSelectListenOnly={() => {
            if (isElectron === true) {
              handleStartTargetApp();
            } else {
              handleStartBrowserTab();
            }
          }}
          onApplyDesktopPreset={handleApplyDesktopPreset}
          onRestoreMeetingPreset={retryMeetingPreset}
          onStartSimultaneous={handleStartSimultaneous}
          onLaunchDesktopApp={
            isElectron === false
              ? () => void launchDesktopAppWithHandoff({ onNotice: setLiveToast })
              : undefined
          }
          onOpenAudioSettings={() => {
            setSettingsTab('audio');
            setShowSettingsModal(true);
          }}
          onClose={closeMeetingSetup}
        />
      )}

      {/* API 키 모달 */}
      {showApiModal && (
        <ApiKeyModal
          key={userId}
          userId={userId || null}
          hasExistingKey={Boolean(apiKey)}
          onSave={(owner, value, persisted) => {
            if (activeOwner.current !== owner) return;
            cacheApiKeyInSession(owner, value);
            setCredential({ owner, value });
            setShowApiModal(false);
            if (!persisted) setLiveToast(isKo ? '이 기기의 저장소를 사용할 수 없어 이번 세션에서만 키를 사용합니다.' : 'Device storage is unavailable. Your key will be used for this session.');
          }}
          onClose={() => setShowApiModal(false)}
        />
      )}

      {/* 최소 버전 미달 데스크톱 앱 필수 업데이트 모달 */}
      {forceDesktopUpdate && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="force-update-title"
        >
          <div className="bg-white border border-slate-200 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                <DownloadIcon size={20} />
              </div>
              <div>
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-indigo-600 text-white mb-1.5">
                  Required Update
                </span>
                <h2 id="force-update-title" className="text-base font-bold text-slate-900">
                  {isKo
                    ? `최신 버전(v${forcedUpdateTargetVersion}) 업데이트가 필요합니다`
                    : `Update Required (v${forcedUpdateTargetVersion})`}
                </h2>
                <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                  {isKo ? (
                    <>
                      현재 실행 중인 앱(<strong>v{desktopCurrentVersion}</strong>)은 보안 및 서버 프로토콜 최소 요구 버전(
                      <strong>v{minRequiredDesktopVersion}</strong>)보다 낮아 안전하게 계속 사용하려면 업데이트가 필요합니다.
                    </>
                  ) : (
                    <>
                      Your installed app (<strong>v{desktopCurrentVersion}</strong>) is older than the minimum required version (
                      <strong>v{minRequiredDesktopVersion}</strong>). Please update to continue safely.
                    </>
                  )}
                </p>
              </div>
            </div>

            {updateProgress?.stage === 'error' && updateProgress.message && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                {updateProgress.message}
              </div>
            )}

            <div className="flex flex-col gap-2 pt-1">
              {(() => {
                const isUpdating =
                  updateProgress?.stage === 'downloading' ||
                  updateProgress?.stage === 'verifying' ||
                  updateProgress?.stage === 'installing';
                const label =
                  updateProgress?.stage === 'downloading'
                    ? isKo
                      ? `업데이트 다운로드 중...${typeof updateProgress.percent === 'number' ? ` ${updateProgress.percent}%` : ''}`
                      : `Downloading update...${typeof updateProgress.percent === 'number' ? ` ${updateProgress.percent}%` : ''}`
                    : updateProgress?.stage === 'verifying'
                      ? isKo
                        ? '전자서명 검증 중...'
                        : 'Verifying digital signature...'
                      : updateProgress?.stage === 'installing'
                        ? isKo
                          ? '설치 및 재시작 중...'
                          : 'Installing & restarting...'
                        : isKo
                          ? `v${forcedUpdateTargetVersion} 지금 바로 자동 업데이트`
                          : `Auto-Update to v${forcedUpdateTargetVersion}`;
                return (
                  <button
                    type="button"
                    disabled={isUpdating}
                    onClick={() => void handleInstallAppUpdate(forcedUpdateDownloadUrl)}
                    className="w-full py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white text-sm font-semibold flex items-center justify-center gap-2 transition"
                  >
                    <DownloadIcon size={15} />
                    <span>{label}</span>
                  </button>
                );
              })()}
              <button
                type="button"
                onClick={() => openExternal(forcedUpdateDownloadUrl)}
                className="w-full py-2.5 rounded-2xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
              >
                <span>{isKo ? '설치 파일 직접 다운로드 (.exe)' : 'Download Installer Manually (.exe)'}</span>
                <ExternalLinkIcon size={12} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 최초 1회 실시간 AI 통역 동의 모달 */}
      {showConsentModal && (
        <AudioConsentModal
          onAccept={() => {
            storeAudioConsent();
            setShowConsentModal(false);
            const action = pendingConsentActionRef.current;
            pendingConsentActionRef.current = null;
            action?.();
          }}
          onCancel={() => {
            pendingConsentActionRef.current = null;
            setShowConsentModal(false);
          }}
        />
      )}

      {/* 고유명사·부품 단어장 모달 */}
      {showGlossaryModal && (
        <GlossaryModal
          entries={customGlossary}
          onSave={handleSaveGlossary}
          onClose={() => setShowGlossaryModal(false)}
        />
      )}

      {/* AI 회의록 요약 & 대본 내보내기 모달 */}
      {showSummaryModal && (
        <MeetingSummaryModal
          turns={summaryTurns}
          domainLabel={activePreset.shortLabel}
          myLangLabel={listenLanguageLabel}
          peerLangLabel={meetingVoiceLanguageLabel}
          summary={summaryMarkdown}
          summaryModel={summaryModel}
          summaryVia={summaryVia}
          loading={summaryLoading}
          error={summaryError}
          onGenerate={() => void runGenerateSummary()}
          onClose={() => setShowSummaryModal(false)}
        />
      )}

      {/* 스튜디오 설정 모달 (프리셋 · 단어장 · 오디오 장치 · 고급 모드 · 세팅 가이드) */}
      {showSettingsModal && (
        <StudioSettingsModal
          key={settingsTab}
          initialTab={settingsTab}
          anySessionActive={anySessionActive}
          domainPreset={domainPreset}
          glossaryCount={customGlossary.length}
          authMode={managed.authMode}
          isManagedReady={managed.isManagedReady}
          balanceSeconds={managed.displayBalanceSeconds}
          apiKey={apiKey}
          isAdmin={Boolean(managed.wallet?.isAdmin)}
          isElectron={isElectron === true}
          appVersion={displayAppVersion}
          accountProfile={managed.authProfile}
          audioSetupContent={
            <AudioSetupPanel
              autoAudio={autoAudio}
              onRequestMicDeviceLabels={isElectron === false ? async () => {
                await autoAudio.requestMicDeviceLabels();
                await refreshDevices().catch(() => {});
              } : undefined}
              manualSelectors={
                <ManualDeviceSelectors
                  inputs={pipeline.devices.inputs}
                  outputs={pipeline.devices.outputs}
                  micDeviceId={micDeviceId}
                  virtualMicDeviceId={virtualMicDeviceId}
                  earphoneDeviceId={earphoneDeviceId}
                  onMicChange={(id) => { setMicDeviceId(id); setMicDevice(id); }}
                  onVirtualMicChange={(id) => { setVirtualMicDeviceId(id); setVirtualMicDevice(id); }}
                  onEarphoneChange={(id) => { setEarphoneDeviceId(id); setEarphoneDevice(id); }}
                />
              }
            />
          }
          advancedContent={
            isElectron === true ? (
              <>
                <BrowserTabTranslatePanel
                  state={browserTabAudio.state}
                  sourceLabel={browserTabAudio.sourceLabel}
                  error={browserTabAudio.error}
                  level={browserTabAudio.level}
                  hasAudioTrack={browserTabAudio.hasAudioTrack}
                  targetLanguageLabel={listenLanguageLabel}
                  txLanguageLabel={meetingVoiceLanguageLabel}
                  liveState={browserTabRx.panelLiveState}
                  liveError={browserTabRx.error}
                  apiKeyReady={authReady}
                  authMissingLabel={authMissingLabel}
                  dubbingEnabled={browserTabRx.dubbingEnabled}
                  liveVoice={liveVoice}
                  sourceVolumePercent={sourceVolumePercent}
                  sourceMuted={sourceMuted}
                  canControlSourceVolume={browserTabAudio.canControlSourceVolume}
                  onVoiceChange={handleRxVoiceChange}
                  onToggleDubbing={browserTabRx.setDubbingEnabled}
                  onToggleSourceMute={handleToggleSourceMute}
                  onSourceVolumeChange={handleSourceVolumeChange}
                  onStartCapture={browserTabRx.startCapture}
                  onStopCapture={browserTabRx.stopCapture}
                  onStartTranslate={handleStartBrowserTab}
                  onStopTranslate={browserTabRx.stop}
                />
                <GeminiLivePanel
                  wsState={geminiLive.state}
                  liveActive={liveActive}
                  livePhase={livePhase}
                  liveVoice={liveVoice}
                  liveError={null}
                  txWarning={geminiLive.txError}
                  liveCustomTTS={liveCustomTTS}
                  disabled={!fullVoiceReplacementReady}
                  disabledReason={isolationDisabledReason}
                  onStart={handleLiveStart}
                  onStop={handleLiveStop}
                  onVoiceChange={handleRxVoiceChange}
                  onCustomTTSChange={handleCustomTTSToggle}
                  vadSpeed={vadSpeed}
                  onVadSpeedChange={setVadSpeed}
                />
                <IsolationChecklist gate={isolationGate} />
              </>
            ) : undefined
          }
          onDomainPresetChange={handleDomainPresetChange}
          onOpenGlossary={() => setShowGlossaryModal(true)}
          onOpenBilling={managed.openBillingPage}
          onToggleAuthMode={() =>
            managed.setAuthMode((prev) => (prev === 'managed' ? 'byok' : 'managed'))
          }
          onOpenApiKey={openApiKeyModal}
          onLogout={handleLogout}
          onClose={() => setShowSettingsModal(false)}
        />
      )}

      <div className="flex flex-col h-screen bg-[#f4f5f7]">
        {/* ── 스튜디오 헤더 ── */}
        <StudioHeader
          liveActive={liveActive}
          anySessionActive={anySessionActive}
          domainPreset={domainPreset}
          glossaryCount={customGlossary.length}
          apiKey={apiKey}
          isAuthenticated={Boolean(userId)}
          authMode={managed.authMode}
          isManagedReady={managed.isManagedReady}
          balanceSeconds={managed.displayBalanceSeconds}
          managedSessionActive={managed.sessionActive}
          isElectron={Boolean(isElectron)}
          appVersion={displayAppVersion}
          overlayOpen={overlayState.open}
          overlayClickThrough={overlayState.clickThrough}
          overlayTranscriptOpen={Boolean(overlayState.transcriptOpen)}
          hasVirtualMic={virtualMicDeviceId !== 'default'}
          onOpenMeetingMicModal={() => setShowMeetingMicModal(true)}
          onToggleOverlay={() => void window.electronAPI?.toggleOverlay()}
          onToggleTranscriptOverlay={() => void window.electronAPI?.toggleTranscriptOverlay?.()}
          onUnlockOverlay={() => void window.electronAPI?.setOverlayClickThrough(false)}
          onOpenBilling={managed.openBillingPage}
          onOpenLogin={() => setShowLoginModal(true)}
          onOpenApiKey={openApiKeyModal}
          onOpenSettings={() => {
            setSettingsTab('general');
            setShowSettingsModal(true);
          }}
        />

        {/* 데스크톱 앱 새 버전 알림 배너 */}
        {isElectron === true && appUpdateInfo && !dismissedUpdate && (
          <div className="px-5 py-2 bg-emerald-50/90 border-b border-emerald-200/90 flex items-center justify-between gap-3 flex-wrap text-xs text-emerald-900">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-bold tracking-wide">
                NEW
              </span>
              <span>
                {isKo ? (
                  <>
                    새 버전 <strong>TalkSync v{appUpdateInfo.latestVersion}</strong> 이 출시되었습니다. (현재 v{appUpdateInfo.currentVersion})
                  </>
                ) : (
                  <>
                    <strong>TalkSync v{appUpdateInfo.latestVersion}</strong> is available (current: v{appUpdateInfo.currentVersion}).
                  </>
                )}
              </span>
              {updateProgress?.stage === 'error' && updateProgress.message && (
                <span className="text-red-700 font-medium">· {updateProgress.message}</span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {(() => {
                const isUpdating =
                  updateProgress?.stage === 'downloading' ||
                  updateProgress?.stage === 'verifying' ||
                  updateProgress?.stage === 'installing';
                const buttonLabel =
                  updateProgress?.stage === 'downloading'
                    ? isKo
                      ? `다운로드 중...${typeof updateProgress.percent === 'number' ? ` ${updateProgress.percent}%` : ''}`
                      : `Downloading...${typeof updateProgress.percent === 'number' ? ` ${updateProgress.percent}%` : ''}`
                    : updateProgress?.stage === 'verifying'
                      ? isKo
                        ? '전자서명 검증 중...'
                        : 'Verifying...'
                      : updateProgress?.stage === 'installing'
                        ? isKo
                          ? '설치 및 재시작 중...'
                          : 'Installing...'
                        : isKo
                          ? '지금 바로 업데이트'
                          : 'Update Now';
                return (
                  <>
                    <button
                      type="button"
                      disabled={isUpdating}
                      onClick={() => void handleInstallAppUpdate()}
                      className="ts-btn ts-btn-emerald font-semibold px-3 py-1 rounded-lg disabled:cursor-wait"
                    >
                      <DownloadIcon size={12} />
                      <span>{buttonLabel}</span>
                    </button>
                    {!isUpdating && (
                      <>
                        <button
                          type="button"
                          onClick={() => window.electronAPI?.openExternal(appUpdateInfo.downloadUrl)}
                          className="ts-btn ts-btn-tinted-emerald font-semibold px-2.5 py-1 rounded-lg"
                        >
                          <span>{isKo ? '수동 다운로드' : 'Manual Download'}</span>
                          <ExternalLinkIcon size={11} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDismissedUpdate(true)}
                          className="ts-btn ts-btn-surface px-2.5 py-1 rounded-lg font-medium"
                        >
                          {isKo ? '닫기' : 'Dismiss'}
                        </button>
                      </>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        )}

        {/* ── 2박스 통합 워크스페이스: 왼쪽 [상대방 듣기 RX] + 언어 | 오른쪽 [내 말 보내기 TX] + 언어 ── */}
        <main className="flex-1 min-h-0 px-4 sm:px-6 pt-3 pb-2 flex flex-col">
          <div className="max-w-6xl w-full mx-auto flex-1 min-h-0 flex flex-col gap-2">
            {isElectron === true && (
              <DesktopMeetingAppPicker
                apps={targetAppCapture.apps}
                selectedPid={targetAppCapture.selectedPid}
                isScanning={targetAppCapture.isScanning}
                isBusy={isRxActive || isRxPreparingOrConnecting || isTxPreparingOrConnecting || (isTxActive && !!teamsCable.txId)}
                onSelect={(pid) =>
                  targetAppCapture.setSelectedApp(targetAppCapture.apps.find((app) => app.pid === pid) ?? null)
                }
                onRefresh={() => void targetAppCapture.refreshApps()}
              />
            )}
            {chromeSelected && (
              <div className="flex flex-wrap justify-center items-center gap-2 text-xs">
                <label className="inline-flex items-center gap-1 font-semibold">
                  <input type="checkbox" checked={targetAppCapture.goToMode}
                    disabled={isPreparingOrConnecting || anySessionActive}
                    onChange={e => {
                      targetAppCapture.setGoToMode(e.target.checked);
                      targetAppCapture.setManualCable(false);
                    }} />
                  GoTo Meeting · {isKo ? 'A/B 자동 설정' : 'Auto-route A/B'}
                </label>
                {targetAppCapture.goToMode
                  ? (isKo ? 'Chrome에서 GoTo 회의 탭의 오디오 설정을 열어 두세요.' : 'Keep GoTo audio settings open in the active Chrome tab.')
                  : (isKo ? '일반 캡처에는 다른 탭 소리도 포함될 수 있습니다.' : 'Other Chrome tabs may also be captured.')}
              </div>
            )}
            {(gotoRecovery || (chromeSelected && targetAppCapture.goToMode && !anySessionActive)) && (
              <div className="text-xs text-center">
                <button type="button" className="underline" disabled={isPreparingOrConnecting || anySessionActive}
                  onClick={async () => {
                    const res = await window.electronAPI?.restoreMeetingVoicePreset?.('goto').catch(() => undefined);
                    const ok = res?.ok && !res.active && !res.pending;
                    setGotoRecovery(!ok);
                    if (ok) teamsCable.closeRecoveryMonitor('goto');
                    setLiveToast(ok ? (isKo ? 'GoTo 복원 완료' : 'GoTo restored')
                      : (isKo ? '기존 GoTo 창에서 오디오 설정을 열고 다시 시도하세요.' : 'Reopen audio settings in the original GoTo window.'));
                  }}>{isKo ? 'GoTo 설정 복원' : 'Restore GoTo settings'}</button>
              </div>
            )}
            {targetAppCapture.recoveryMonitor && (
              <div role="alert" className="text-sm text-center">
                {isKo ? 'B 원음만 재생 중입니다. Teams는 통화 설정을 닫고 기본 창에서, GoTo는 기존 탭에서 복원을 다시 시도하세요.' : 'Device restoration pending. Only B monitoring is active. Retry in meeting settings.'}
                <button type="button" className="ml-2 underline" onClick={() => teamsCable.closeRecoveryMonitor()}>
                  {isKo ? '원음 재생 종료' : 'Stop monitoring'}
                </button>
              </div>
            )}
            {cableApp && (teamsRoute || chromeSelected) && (
              <div className="flex flex-wrap justify-center items-center gap-3 text-xs">
                {!teamsRoute || teamsRoute === 'incomplete'
                  ? (isKo ? 'CABLE-A와 B의 연결을 확인하세요.' : 'Check CABLE-A and B.')
                  : <>
                    <span role="status">
                      {cableApp} · {isKo ? '마이크' : 'Mic'} {/cable-a/i.test(teamsRoute.tx.render.label) ? 'CABLE-A' : 'CABLE'} Output
                      {' / '}{isKo ? '스피커' : 'Speaker'} CABLE-B Input
                    </span>
                    <label className="inline-flex items-center gap-1 font-semibold">
                      <input type="checkbox" checked={targetAppCapture.manualCable}
                        disabled={isPreparingOrConnecting || (isRxActive && isTxActive)}
                        onChange={e => targetAppCapture.setManualCable(e.target.checked)} />
                      {isKo ? '직접 설정함' : 'Already configured'}
                    </label>
                    {targetAppCapture.manualCable
                      ? (isKo ? '다음 시작 시 장치를 바꾸지 않고 연결합니다.' : 'Connect without changing devices on the next start.')
                      : (isKo ? '자동 변경한 장치는 중지하면 복원됩니다.' : 'Auto-selected devices are restored on stop.')}
                  </>}
              </div>
            )}
            {isElectron === false && (
              <section aria-labelledby="studio-tab-source-heading" className={sourcePickerStyles.picker}>
                <div className={sourcePickerStyles.webHeader}>
                  <div className={sourcePickerStyles.heading}>
                    <span className={sourcePickerStyles.headingIcon} aria-hidden="true">
                      <HeadphonesWaveIcon size={21} />
                    </span>
                    <div className="min-w-0">
                      <h2 id="studio-tab-source-heading">{isKo ? '통역할 탭' : 'Tab to interpret'}</h2>
                      <p id="studio-tab-source-status" role="status">{tabSourceStatus}</p>
                    </div>
                  </div>
                  {hasSharedTabAudio && (
                    <div className={sourcePickerStyles.controls}>
                      <button
                        type="button"
                        onClick={browserTabRx.stopCapture}
                        disabled={tabShareDisabled}
                        className={sourcePickerStyles.webStop}
                      >
                        {isKo ? '탭 공유 해제' : 'Stop Tab Sharing'}
                      </button>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={browserTabRx.startCapture}
                  disabled={tabShareDisabled || !canShareTabAudio}
                  aria-labelledby="studio-tab-source-action"
                  aria-describedby="studio-tab-source-status studio-tab-source-details"
                  className={`${sourcePickerStyles.card} ${sourcePickerStyles.webCard}`}
                  data-connected={hasSharedTabAudio || undefined}
                  aria-busy={isSelectingTab}
                >
                  <span className={sourcePickerStyles.check} aria-hidden="true"><CheckIcon size={11} /></span>
                  <span className={sourcePickerStyles.appHead}>
                    <span className={sourcePickerStyles.logo} aria-hidden="true"><WindowOverlayIcon size={22} /></span>
                    <span className={sourcePickerStyles.appIdentity}>
                      <strong>
                        {hasSharedTabAudio && browserTabAudio.isSystemLoopback
                          ? isKo ? '공유 오디오' : 'Shared audio'
                          : isKo ? '브라우저 탭' : 'Browser tab'}
                      </strong>
                      <small id="studio-tab-source-action">{tabShareAction}</small>
                    </span>
                  </span>
                  <span className={sourcePickerStyles.caption}>
                    <span
                      id="studio-tab-source-details"
                      className={sourcePickerStyles.windowTitle}
                      title={hasSharedTabAudio ? browserTabAudio.sourceLabel : undefined}
                    >
                      {hasSharedTabAudio
                        ? browserTabAudio.sourceLabel || (isKo ? '공유 오디오' : 'Shared audio')
                        : isKo ? '연결된 탭 없음' : 'No tab connected'}
                    </span>
                  </span>
                </button>
                {browserTabAudio.error && (
                  <p role="alert" className="mt-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-800">
                    {browserTabAudio.error}
                  </p>
                )}
              </section>
            )}
            <UnifiedStudioWorkspace
              isElectron={isElectron === true}
              subtitles={liveSubtitles}
              phase={feedPhase}
              readyBanner={readyBanner}
              micLang={micLang}
              sysLang={sysLang}
              rxLangLabel={listenLanguageLabel}
              txLangLabel={meetingVoiceLanguageLabel}
              onMicLangChange={handleMicLangChange}
              onSysLangChange={handleSysLangChange}
              apiKeyReady={authReady}
              authMissingLabel={authMissingLabel}
              glossaryCount={customGlossary.length}
              hasRxSource={
                isElectron === true
                  ? targetAppCapture.selectedApp !== null
                  : hasSharedTabAudio
              }
              hasDesktopApps={targetAppCapture.apps.length > 0}
              isScanningDesktopApps={targetAppCapture.isScanning}
              rxLevel={isElectron === true ? targetAppCapture.level : browserTabAudio.level}
              isRxActive={isRxActive}
              isRxPreparing={preparingChannels.rx}
              isRxConnecting={
                isElectron === true
                  ? targetAppRx.panelLiveState === 'connecting'
                  : browserTabRx.panelLiveState === 'connecting'
              }
              isRxStopping={
                isElectron === true
                  ? targetAppRx.panelLiveState === 'stopping'
                  : browserTabRx.panelLiveState === 'stopping'
              }
              dubbingEnabled={
                isElectron === true ? targetAppRx.dubbingEnabled : browserTabRx.dubbingEnabled
              }
              liveVoice={liveVoice}
              sourceVolumePercent={sourceVolumePercent}
              sourceMuted={sourceMuted}
              rxUnsupportedVolumeHint={
                isElectron === false &&
                browserTabAudio.state === 'sharing' &&
                !browserTabAudio.canControlSourceVolume
                  ? isKo
                    ? '[Chrome 탭] 단위로 공유하면 원음 음소거·볼륨 조절을 사용할 수 있습니다.'
                    : 'Share a single Chrome Tab (not entire screen) to mute or adjust original volume.'
                  : undefined
              }
              rxError={
                isElectron === true
                  ? targetAppRx.error
                  : browserTabRx.error
              }
              onVoiceChange={handleRxVoiceChange}
              onToggleDubbing={
                isElectron === true ? targetAppRx.setDubbingEnabled : browserTabRx.setDubbingEnabled
              }
              onToggleSourceMute={handleToggleSourceMute}
              onSourceVolumeChange={handleSourceVolumeChange}
              onStartRx={isElectron === true ? handleStartTargetApp : handleStartBrowserTab}
              onStopRx={() => {
                setPreparingChannels((prev) => ({ ...prev, rx: false }));
                if (isElectron === true) {
                  void targetAppRx.stopAll();
                } else {
                  browserTabRx.stop();
                }
              }}
              hasVirtualMic={virtualMicDeviceId !== 'default'}
              virtualMicLabel={selectedVirtualMicLabel || 'TalkSync Virtual Microphone'}
              micDeviceLabel={pipeline.devices.inputs.find((device) => device.deviceId === micDeviceId)?.label || autoAudio.labels.mic || (isKo ? '기본 마이크' : 'Default microphone')}
              txVoice={txVoice}
              previewInEarphone={micTx.previewInEarphone}
              isTxActive={isTxActive}
              isTxPreparing={preparingChannels.tx}
              isTxConnecting={micTx.txState === 'connecting'}
              txError={micTx.txError}
              txWarning={micTx.txWarning}
              getMicLevel={getMicLevel}
              selfTestState={selfTest.state}
              selfTestRemainingMs={selfTest.remainingMs}
              selfTestSourceText={selfTest.sourceText}
              selfTestTranslatedText={selfTest.translatedText}
              selfTestError={selfTest.error}
              onTxVoiceChange={handleTxVoiceChange}
              onTogglePreview={micTx.setPreviewInEarphone}
              onStartTx={handleStartMicTx}
              onStopTx={() => {
                txAttempt.current = null;
                void teamsCable.stop('tx');
                setPreparingChannels((prev) => ({ ...prev, tx: false }));
                micTx.stop();
              }}
              onStartSelfTest={handleStartSelfTest}
              onFinishSelfTestEarly={selfTest.finishEarly}
              onReplaySelfTest={selfTest.replay}
              onStopSelfTestPlayback={selfTest.stopPlayback}
              onDismissSelfTest={selfTest.dismiss}
              rxCountdownKey={countdownSessionKey}
              txCountdownKey={countdownSessionKey}
              onStartSimultaneous={() => handleStartSimultaneous()}
              onStopAll={handleStopAll}
              onCancelPreparing={handleCancelPreparingOrConnecting}
              onOpenMeetingMicModal={() => setShowMeetingMicModal(true)}
              onOpenAudioSettings={() => {
                setSettingsTab('audio');
                setShowSettingsModal(true);
              }}
              onOpenGlossary={() => setShowGlossaryModal(true)}
              onOpenGuide={() => {
                setSettingsTab('guide');
                setShowSettingsModal(true);
              }}
              onClearSubtitles={clearSubtitles}
              onOpenSummary={handleOpenSummary}
              onDownloadTranscript={handleDownloadTranscript}
              onCopyTranscript={() => void handleCopyTranscript()}
            />

            <div className="flex items-center justify-between text-[11px] text-zinc-500 flex-wrap gap-2 px-1 shrink-0">
              <span>
                {isKo
                  ? '상대방 듣기 + 내 말 보내기 동시 사용 시에도 시간 이용권은 1배율로만 차감됩니다.'
                  : 'Running both Listen (Rx) and Speak (Tx) simultaneously still bills at 1x rate.'}
              </span>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {isElectron === false && (
                  <>
                    {userId && (
                      <button
                        type="button"
                        onClick={() => void launchDesktopAppWithHandoff({ onNotice: setLiveToast })}
                        className="ts-btn ts-btn-surface rounded-md px-2 py-1 text-indigo-700"
                      >
                        {isKo ? '데스크톱 앱으로 열기 (로그인 유지)' : 'Open Desktop App (Keep Sign-In)'}
                      </button>
                    )}
                    <a
                      href={WINDOWS_INSTALLER_URL}
                      className="ts-btn ts-btn-surface rounded-md px-2 py-1 text-indigo-700"
                    >
                      <DownloadIcon size={12} />
                      <span>{isKo ? 'Windows 앱 다운로드' : 'Download Windows App'}</span>
                    </a>
                  </>
                )}
                <span className="font-mono tabular-nums text-zinc-400">
                  TalkSync v{displayAppVersion}
                </span>
                <button
                  type="button"
                  onClick={() => openExternal('https://eston.co.kr')}
                  className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-800 transition cursor-pointer"
                >
                  <span>{isKo ? '견적온 자매 서비스' : 'Eston Sister Service'}</span>
                  <ExternalLinkIcon size={11} />
                </button>
              </div>
            </div>
          </div>
        </main>
      </div>
    </>
  );
}
