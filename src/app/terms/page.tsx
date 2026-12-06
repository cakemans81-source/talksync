'use client';

import Link from 'next/link';
import { BusinessFooter } from '@/components/common/BusinessFooter';

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 py-12 px-6">
      <div className="max-w-3xl mx-auto bg-white border border-zinc-200 rounded-3xl p-8 md:p-10 shadow-sm space-y-6">
        <div className="flex items-center justify-between border-b border-zinc-100 pb-4">
          <h1 className="text-2xl font-bold tracking-tight">TalkSync 서비스 이용약관</h1>
          <Link href="/billing" className="text-xs text-indigo-600 hover:underline">
            시간 이용권 페이지 →
          </Link>
        </div>

        <section className="space-y-2 text-sm text-zinc-600 leading-relaxed">
          <h2 className="text-base font-semibold text-zinc-900">제1조 (목적 및 서비스 내용)</h2>
          <p>
            TalkSync(이하 &ldquo;서비스&rdquo;)는 회원의 PC 또는 브라우저에서 발생하는 음성을 실시간 AI로 통역하여
            자막 및 음성으로 제공하는 소프트웨어 및 클라우드 통역 서비스입니다.
          </p>
        </section>

        <section className="space-y-2 text-sm text-zinc-600 leading-relaxed">
          <h2 className="text-base font-semibold text-zinc-900">제2조 (무료 체험 및 시간 이용권 차감 기준)</h2>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>신규 가입 회원에게는 최초 1회 10분(600초)의 무료 체험 통역 시간이 자동 지급됩니다.</li>
            <li>실시간 AI 통역 세션 시작 시 최대 5분(잔여 시간이 5분 미만일 경우 보유 잔액 전체, 최소 10초)이 선점(홀드)되며, 세션 종료 시 실제 사용 시간만큼 1초 단위로 정산 후 미사용 시간은 즉시 계정에 환급됩니다.</li>
            <li>연결 후 5초 미만 내 종료되거나 AI 토큰 발급 실패 시 이용 시간은 전혀 차감되지 않고 전액 복구됩니다.</li>
            <li>구매한 시간 이용권의 사용 유효기간은 결제 완료일로부터 1년입니다.</li>
            <li>연속 통역 1회 최대 세션 시간은 안정성 보호를 위해 2시간(120분)으로 제한되며, 종료 후 잔여 시간이 있으면 즉시 새 세션을 시작할 수 있습니다.</li>
          </ul>
        </section>

        <section className="space-y-2 text-sm text-zinc-600 leading-relaxed">
          <h2 className="text-base font-semibold text-zinc-900">제3조 (회원의 의무 및 적법 사용)</h2>
          <p>
            회원은 회의·통화·방송 등에서 TalkSync를 사용할 때 관련 법령 및 대화 상대방에 대한 통역/음성 처리 고지 의무를 준수해야 합니다.
            타인의 저작권, 초상권, 통신비밀보호법 등을 침해하는 용도로 서비스를 이용할 수 없습니다.
          </p>
        </section>

        <section className="space-y-2 text-sm text-zinc-600 leading-relaxed">
          <h2 className="text-base font-semibold text-zinc-900">제4조 (AI 통역 품질 및 면책)</h2>
          <p>
            실시간 음성 인식 및 번역 결과는 외부 생성형 AI 모델 특성상 오역 또는 누락이 발생할 수 있으며,
            법률·의료·금융 등 중대한 의사결정에는 반드시 별도 검증을 거쳐야 합니다.
          </p>
        </section>

        <div className="pt-4 border-t border-zinc-100 flex items-center gap-4 text-xs text-zinc-400">
          <span>시행일: 2026년 12월 6일</span>
          <Link href="/privacy" className="underline hover:text-zinc-700">개인정보처리방침</Link>
          <Link href="/refund" className="underline hover:text-zinc-700">환불정책</Link>
        </div>
      </div>
      <BusinessFooter />
    </div>
  );
}
