'use client';

import { useState } from 'react';
import { CheckIcon, CloseIcon, KeyIcon, LockIcon } from './StudioIcons';
import { useStudioI18n } from './StudioI18nProvider';
import { validateGeminiKey } from '@/lib/gemini';
import { saveDeviceKey } from '@/lib/crypto';
import { getCurrentUser } from '@/lib/supabase';

// ── API 키 설정 모달 ──────────────────────────
export function ApiKeyModal({
  userId, hasExistingKey, onSave, onClose,
}: {
  userId: string | null;
  hasExistingKey: boolean;
  onSave: (owner: string, key: string, persisted: boolean) => void;
  onClose: () => void;
}) {
  const { isKo } = useStudioI18n();
  const [apiKey, setApiKey] = useState('');
  const [loading, setLoading] = useState(false);
  const [validated, setValidated] = useState(false);
  const [error, setError] = useState('');

  async function handleValidate() {
    if (!apiKey.trim()) return;
    setLoading(true);
    setError('');
    try {
      const valid = await validateGeminiKey(apiKey.trim());
      if (!valid) {
        throw new Error(
          isKo
            ? '유효하지 않은 키입니다. Google AI Studio에서 다시 확인해주세요.'
            : 'Invalid API key. Please check your key in Google AI Studio.'
        );
      }
      setValidated(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : isKo ? '검증 실패' : 'Validation failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleSave() {
    setLoading(true);
    try {
      const user = await getCurrentUser();
      if (!userId || user?.id !== userId) {
        throw new Error(isKo ? '현재 로그인 계정을 다시 확인해주세요.' : 'Please confirm your signed-in account.');
      }
      const value = apiKey.trim();
      let persisted = true;
      try {
        await saveDeviceKey(userId, value);
      } catch {
        persisted = false;
      }
      onSave(userId, value, persisted);
    } catch (err) {
      setError(err instanceof Error ? err.message : JSON.stringify(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-[220] flex items-center justify-center p-4">
      <div className="ts-modal-panel relative rounded-3xl w-full max-w-lg p-8">
        <button
          type="button"
          onClick={onClose}
          disabled={loading}
          aria-label={isKo ? 'API 키 설정 닫기' : 'Close API key setup'}
          className="ts-btn ts-btn-surface absolute right-5 top-5 w-8 h-8 rounded-full text-zinc-500 disabled:opacity-40"
        >
          <CloseIcon size={14} />
        </button>

        {/* 헤더 */}
        <div className="flex items-start gap-4 mb-7">
          <div className="w-12 h-12 bg-zinc-900 rounded-2xl flex items-center justify-center flex-shrink-0 text-white shadow-sm">
            <KeyIcon size={20} />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-zinc-900">
              {isKo ? 'Gemini API 키 설정' : 'Gemini API Key Setup'}
            </h2>
            <p className="text-sm text-zinc-400 mt-0.5">
              {isKo
                ? '통역에 사용할 API 키를 입력해주세요'
                : 'Enter your personal Gemini API key (BYOK)'}
            </p>
          </div>
        </div>

        {hasExistingKey && (
          <div className="mb-4 p-3 bg-green-50 border border-green-100 rounded-xl text-sm text-green-700">
            {isKo
              ? '저장된 Gemini API 키가 있습니다. 새 키를 저장하면 기존 키가 교체됩니다.'
              : 'You already have a saved Gemini API key. Saving a new key will replace it.'}
          </div>
        )}

        {/* API 가이드 */}
        <div className="bg-zinc-50 rounded-2xl p-4 mb-6 border border-zinc-100">
          <p className="text-xs font-medium text-zinc-700 mb-3">
            {isKo ? '[1분 완성] 무료 API 키 발급' : '[1-Minute Setup] Get a Gemini API Key'}
          </p>
          <div className="space-y-2">
            {(isKo
              ? [
                  { n: '1', text: 'aistudio.google.com 접속 →', link: 'https://aistudio.google.com/app/apikey' },
                  { n: '2', text: '"Create API key" 클릭' },
                  { n: '3', text: '"AIza..."로 시작하는 키 복사 후 아래 입력' },
                ]
              : [
                  { n: '1', text: 'Visit aistudio.google.com →', link: 'https://aistudio.google.com/app/apikey' },
                  { n: '2', text: 'Click "Create API key"' },
                  { n: '3', text: 'Copy the key starting with "AIza..." and paste below' },
                ]
            ).map(({ n, text, link }) => (
              <div key={n} className="flex items-center gap-2.5">
                <span className="w-5 h-5 bg-zinc-900 text-white text-xs rounded-full flex items-center justify-center flex-shrink-0 font-bold">{n}</span>
                {link ? (
                  <a href={link} target="_blank" rel="noopener noreferrer"
                    className="text-xs text-blue-600 hover:underline">{text}</a>
                ) : (
                  <span className="text-xs text-zinc-600">{text}</span>
                )}
              </div>
            ))}
          </div>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-red-50 border border-red-100 rounded-xl text-sm text-red-600">{error}</div>
        )}

        {/* 입력 */}
        <div className="relative mb-4">
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={apiKey}
            onChange={(e) => { setApiKey(e.target.value); setValidated(false); setError(''); }}
            placeholder="AIzaSy..."
            className="w-full px-4 py-3 bg-zinc-50 border border-zinc-200 rounded-xl text-sm font-mono text-zinc-900 placeholder-zinc-300 focus:outline-none focus:ring-2 focus:ring-zinc-900/20 focus:border-zinc-400 transition pr-20"
          />
          {validated && (
            <span className="absolute right-3 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 text-xs bg-emerald-50 text-emerald-700 font-semibold px-2 py-1 rounded-lg border border-emerald-200">
              <CheckIcon size={12} />
              <span>{isKo ? '유효' : 'Valid'}</span>
            </span>
          )}
        </div>

        {/* 버튼 */}
        {!validated ? (
          <button
            type="button"
            onClick={handleValidate}
            disabled={loading || !apiKey.trim()}
            className="ts-btn ts-btn-surface w-full py-3 font-semibold rounded-2xl text-sm"
          >
            {loading ? (isKo ? '확인 중...' : 'Validating...') : isKo ? '키 유효성 확인' : 'Validate Key'}
          </button>
        ) : (
          <button
            type="button"
            onClick={handleSave}
            disabled={loading}
            className="ts-btn ts-btn-dark w-full py-3 font-semibold rounded-2xl text-sm"
          >
            {loading
              ? isKo
                ? '저장 중...'
                : 'Saving...'
              : isKo
                ? '저장하고 통역 시작하기 →'
                : 'Save & Start Translating →'}
          </button>
        )}

        <p className="inline-flex items-center justify-center gap-1.5 w-full text-xs text-zinc-400 mt-4">
          <LockIcon size={12} />
          <span>
            {isKo
              ? '이 기기에만 암호화해 저장합니다. 이전 버전에 저장한 키는 한 번 다시 입력해주세요.'
              : 'Stored encrypted on this device. Enter keys saved by earlier versions once more.'}
          </span>
        </p>
      </div>
    </div>
  );
}
