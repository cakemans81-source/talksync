'use client';

import Link from 'next/link';
import { BusinessFooter } from '@/components/common/BusinessFooter';

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 py-12 px-6">
      <div className="max-w-3xl mx-auto bg-white border border-zinc-200 rounded-3xl p-8 md:p-10 shadow-sm space-y-6">
        <div className="flex items-center justify-between border-b border-zinc-100 pb-4">
          <h1 className="text-2xl font-bold tracking-tight">TalkSync 개인정보처리방침</h1>
          <Link href="/billing" className="text-xs text-indigo-600 hover:underline">
            시간 이용권 페이지 →
          </Link>
        </div>

        <section className="space-y-2 text-sm text-zinc-600 leading-relaxed">
          <h2 className="text-base font-semibold text-zinc-900">1. 수집하는 개인정보 항목 및 목적</h2>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>소셜 로그인(카카오 · Google): 사용자 식별자(UUID), 이메일 주소, 닉네임 — 계정 인증 및 시간권 잔액 관리</li>
            <li>결제 및 원장 기록: 토스페이먼츠 주문번호, 결제키, 승인 일시, 이용 시간 차감/환급 이력 — 이용권 적립 및 환불 처리</li>
          </ul>
        </section>

        <section className="space-y-2 text-sm text-zinc-600 leading-relaxed">
          <h2 className="text-base font-semibold text-zinc-900">2. 실시간 음성 데이터의 외부 AI 전송 및 비저장 원칙</h2>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>
              <strong>처리 위탁 및 국외 이전 고지:</strong> 실시간 통역 실행 시 마이크 또는 선택된 앱/브라우저 탭 오디오 스트림은
              Google LLC의 <strong>Gemini Live Paid Tier API</strong> 서버(미국 등 글로벌 리전)로 암호화(WSS/TLS) 전송됩니다.
            </li>
            <li>
              <strong>모델 학습 미사용:</strong> 유료(Paid Tier) API 엔드포인트를 사용하므로 전송된 음성 및 자막 데이터는 Google AI 모델 학습에 사용되지 않습니다.
            </li>
            <li>
              <strong>서버 비저장:</strong> TalkSync 운영 서버는 회원의 실시간 통화 음성이나 번역 텍스트를 영구 저장하지 않으며,
              세션 종료 시 클라이언트 메모리에서도 파기됩니다(회원이 직접 WAV 녹음 저장을 활성화한 경우 본인 PC 다운로드 폴더에만 저장).
            </li>
          </ul>
        </section>

        <section className="space-y-2 text-sm text-zinc-600 leading-relaxed">
          <h2 className="text-base font-semibold text-zinc-900">3. 보유 및 파기 기간</h2>
          <p>
            회원 탈퇴 시 계정 정보는 지체 없이 파기됩니다. 단, 전자상거래 등에서의 소비자보호에 관한 법률에 따라
            대금결제 및 재화 등의 공급에 관한 기록은 5년간, 소비자 불만 또는 분쟁처리에 관한 기록은 3년간 보관 후 파기합니다.
          </p>
        </section>

        <div className="pt-4 border-t border-zinc-100 flex items-center gap-4 text-xs text-zinc-400">
          <span>시행일: 2026년 12월 6일</span>
          <Link href="/terms" className="underline hover:text-zinc-700">이용약관</Link>
          <Link href="/refund" className="underline hover:text-zinc-700">환불정책</Link>
        </div>
      </div>
      <BusinessFooter />
    </div>
  );
}
