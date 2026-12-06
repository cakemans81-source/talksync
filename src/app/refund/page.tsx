'use client';

import Link from 'next/link';
import { BusinessFooter } from '@/components/common/BusinessFooter';
import { BUSINESS_INFO } from '@/lib/businessInfo';

export default function RefundPage() {
  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 py-12 px-6">
      <div className="max-w-3xl mx-auto bg-white border border-zinc-200 rounded-3xl p-8 md:p-10 shadow-sm space-y-6">
        <div className="flex items-center justify-between border-b border-zinc-100 pb-4">
          <h1 className="text-2xl font-bold tracking-tight">시간 이용권 환불 및 청약철회 정책</h1>
          <Link href="/billing" className="text-xs text-indigo-600 hover:underline">
            시간 이용권 페이지 →
          </Link>
        </div>

        <section className="space-y-2 text-sm text-zinc-600 leading-relaxed">
          <h2 className="text-base font-semibold text-zinc-900">1. 전액 환불 (청약철회)</h2>
          <p>
            시간 이용권 결제 완료일로부터 <strong>7일 이내</strong>에 해당 결제분에서 단 1분도 통역을 사용하지 않은 경우,
            결제 수단(토스페이먼츠 카드/간편결제 승인 취소)을 통해 <strong>100% 전액 환불</strong>해 드립니다.
          </p>
        </section>

        <section className="space-y-2 text-sm text-zinc-600 leading-relaxed">
          <h2 className="text-base font-semibold text-zinc-900">2. 일부 사용 후 부분 환불</h2>
          <p>
            구매한 이용권을 일부 사용한 경우, 사용된 시간(할인 전 기준 분당 83원 또는 통상 시간당 정가 4,950원 기준 일할 계산)을
            공제한 잔여 금액에 대해 환불이 가능합니다. (단, 잔여 환불 금액이 결제 수수료 미만인 1,000원 이하인 경우 제외)
          </p>
        </section>

        <section className="space-y-2 text-sm text-zinc-600 leading-relaxed">
          <h2 className="text-base font-semibold text-zinc-900">3. 무료 체험 및 장애 보상</h2>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>신규 가입 시 무상으로 지급된 10분 무료 체험 시간 및 이벤트 지급 시간은 현금 환불 대상에 포함되지 않습니다.</li>
            <li>서비스 장애(AI 토큰 발급 실패 또는 5초 미만 즉시 연결 끊김)로 소진되지 않은 홀드 시간은 시스템이 즉시 자동 환급합니다.</li>
          </ul>
        </section>

        <section className="bg-zinc-50 border border-zinc-200 rounded-2xl p-5 space-y-1.5 text-xs text-zinc-500">
          <h2 className="text-sm font-semibold text-zinc-800 mb-2">사업자 정보 및 고객센터 안내</h2>
          <p>서비스명: {BUSINESS_INFO.serviceName} · 운영사: {BUSINESS_INFO.companyName} · 결제대행사: {BUSINESS_INFO.pgProvider}</p>
          <p>통신판매업 현황: {BUSINESS_INFO.mailOrderStatus}</p>
          <p>{BUSINESS_INFO.supportGuide}</p>
        </section>

        <div className="pt-4 border-t border-zinc-100 flex items-center gap-4 text-xs text-zinc-400">
          <span>시행일: 2026년 12월 6일</span>
          <Link href="/terms" className="underline hover:text-zinc-700">이용약관</Link>
          <Link href="/privacy" className="underline hover:text-zinc-700">개인정보처리방침</Link>
        </div>
      </div>
      <BusinessFooter />
    </div>
  );
}
