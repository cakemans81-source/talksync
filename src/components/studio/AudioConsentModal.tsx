'use client';

import Link from 'next/link';
import { ShieldCheckIcon } from './StudioIcons';
import { useStudioI18n } from './StudioI18nProvider';

export const AUDIO_CONSENT_STORAGE_KEY = 'talksync_audio_consent_v1';

export function hasStoredAudioConsent(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(AUDIO_CONSENT_STORAGE_KEY) === 'accepted';
  } catch {
    return false;
  }
}

export function storeAudioConsent(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AUDIO_CONSENT_STORAGE_KEY, 'accepted');
  } catch {
    // ignore storage errors
  }
}

export function AudioConsentModal({
  onAccept,
  onCancel,
}: {
  onAccept: () => void;
  onCancel: () => void;
}) {
  const { isKo } = useStudioI18n();
  return (
    <div className="fixed inset-0 z-[200] bg-zinc-950/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="ts-modal-panel w-full max-w-md rounded-3xl p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-200/80 text-indigo-600 flex items-center justify-center shrink-0">
            <ShieldCheckIcon size={20} />
          </div>
          <div>
            <h2 className="text-base font-bold text-zinc-900">
              {isKo ? '실시간 AI 통역 이용 안내' : 'Real-Time AI Audio Processing Notice'}
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              {isKo
                ? '최초 1회 동의 후 이후 통역부터는 바로 시작됩니다.'
                : 'One-time confirmation — future sessions will start immediately.'}
            </p>
          </div>
        </div>

        <ul className="space-y-2.5 text-xs text-zinc-600 bg-zinc-50 border border-zinc-200 rounded-2xl p-4 leading-relaxed">
          <li className="flex items-start gap-2">
            <span className="text-indigo-600 font-bold">1.</span>
            <span>
              {isKo ? (
                <>
                  실시간 통역을 위해 선택된 오디오가 Google Gemini 유료(Paid Tier) 서버로 암호화 전송되며,{' '}
                  <strong className="text-zinc-800">AI 모델 학습에 사용되거나 서버에 녹음 파일로 저장되지 않습니다.</strong>
                </>
              ) : (
                <>
                  Selected audio is streamed encrypted to Google Gemini Paid Tier solely for live translation and{' '}
                  <strong className="text-zinc-800">is never stored as recordings or used for AI model training.</strong>
                </>
              )}
            </span>
          </li>
          <li className="flex items-start gap-2">
            <span className="text-indigo-600 font-bold">2.</span>
            <span>
              {isKo ? (
                <>
                  이용 시간은 실제 사용한 시간만큼 1초 단위로 정산되며, <strong className="text-zinc-800">연결 후 5초 미만 종료 시 자동 전액 환급</strong>됩니다.
                </>
              ) : (
                <>
                  Time pass balance is billed to the exact second used, and{' '}
                  <strong className="text-zinc-800">sessions ended under 5 seconds are automatically refunded.</strong>
                </>
              )}
            </span>
          </li>
          <li className="flex items-start gap-2">
            <span className="text-indigo-600 font-bold">3.</span>
            <span>
              {isKo
                ? '통화·회의 상대방에게 AI 실시간 통역 사용 여부를 안내하는 등 관련 법령 준수 책임은 이용자에게 있습니다.'
                : 'You are responsible for complying with applicable laws and notifying call participants where required.'}
            </span>
          </li>
        </ul>

        <p className="text-[11px] text-zinc-400">
          {isKo ? (
            <>
              세부 내용은{' '}
              <Link href="/privacy" target="_blank" className="underline hover:text-zinc-700">
                개인정보처리방침
              </Link>{' '}
              및{' '}
              <Link href="/terms" target="_blank" className="underline hover:text-zinc-700">
                이용약관
              </Link>
              에서 확인할 수 있습니다.
            </>
          ) : (
            <>
              Details are available in our{' '}
              <Link href="/privacy" target="_blank" className="underline hover:text-zinc-700">
                Privacy Policy
              </Link>{' '}
              and{' '}
              <Link href="/terms" target="_blank" className="underline hover:text-zinc-700">
                Terms of Service
              </Link>
              .
            </>
          )}
        </p>

        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="ts-btn ts-btn-surface flex-1 py-2.5 rounded-2xl text-xs font-semibold"
          >
            {isKo ? '취소' : 'Cancel'}
          </button>
          <button
            type="button"
            onClick={onAccept}
            className="ts-btn ts-btn-primary flex-[1.5] py-2.5 rounded-2xl text-xs font-semibold"
          >
            {isKo ? '동의하고 통역 시작' : 'Agree & Start Translation'}
          </button>
        </div>
      </div>
    </div>
  );
}
