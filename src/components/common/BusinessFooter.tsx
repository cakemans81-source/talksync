import Link from 'next/link';
import { BUSINESS_INFO } from '@/lib/businessInfo';

export function BusinessFooter() {
  return (
    <footer className="border-t border-zinc-200 bg-zinc-50/80 py-8 px-6 mt-12">
      <div className="max-w-4xl mx-auto flex flex-col gap-3 text-xs text-zinc-700">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-zinc-800">{BUSINESS_INFO.serviceName}</span>
            <span>·</span>
            <span>운영사: {BUSINESS_INFO.companyName}</span>
            <span>·</span>
            <a
              href={BUSINESS_INFO.sisterServiceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-zinc-800 underline"
            >
              {BUSINESS_INFO.sisterServiceName} 자매 서비스 ↗
            </a>
          </div>
          <div className="flex items-center gap-4 flex-wrap font-medium text-zinc-700">
            <Link href="/billing" className="hover:text-zinc-950 underline">
              시간 이용권
            </Link>
            <Link href="/terms" className="hover:text-zinc-950 underline">
              이용약관
            </Link>
            <Link href="/privacy" className="hover:text-zinc-950 underline">
              개인정보처리방침
            </Link>
            <Link href="/refund" className="hover:text-zinc-950 underline">
              환불정책
            </Link>
          </div>
        </div>
        <p className="text-xs text-zinc-600 leading-relaxed">
          결제대행사: {BUSINESS_INFO.pgProvider} · {BUSINESS_INFO.mailOrderStatus} · {BUSINESS_INFO.supportGuide}
        </p>
      </div>
    </footer>
  );
}
