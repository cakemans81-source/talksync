import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getDictionary, hasLocale, type Locale } from './dictionaries';
import { LanguageSwitcher } from '@/components/landing/LanguageSwitcher';
import { DesktopLaunchButton } from '@/components/landing/DesktopLaunchButton';
import { LandingIcon } from '@/components/landing/LandingIcon';
import { LocalizedTrustSection } from '@/components/landing/TrustSection';

import { BUSINESS_INFO } from '@/lib/businessInfo';
import { WINDOWS_INSTALLER_URL as DOWNLOAD_URL } from '@/lib/release';

const LOCALE_META: Record<
  Locale,
  { title: string; description: string; ogLocale: string }
> = {
  ko: {
    title: 'TalkSync | 실시간 AI 양방향 음성 통역 · 목소리 복제',
    description:
      '언어의 경계 없이, 대화하다. 70개 이상 언어를 2초 미만 지연과 본인 음색 복제로 통역하는 WeChat·Teams·Zoom·웹 동시통역 스튜디오.',
    ogLocale: 'ko_KR',
  },
  en: {
    title: 'TalkSync | Real-time AI Bidirectional Voice Translation',
    description:
      'Converse beyond language. Sub-2s real-time speech-to-speech translation with instant voice replication for WeChat, Teams, Zoom, and Web.',
    ogLocale: 'en_US',
  },
  ja: {
    title: 'TalkSync | リアルタイムAI双方向音声通訳・声質再現',
    description:
      '言葉の壁を越えて、語り合う。70以上の言語を2秒未満の超低遅延と本人声質の即時再現で通訳するWeChat・Teams・Zoom対応スタジオ。',
    ogLocale: 'ja_JP',
  },
  zh: {
    title: 'TalkSync | 实时 AI 双向语音同声传译 · 音色复刻',
    description:
      '跨越语言，自由对话。支持 70+ 种语言的 2 秒内超低延迟实时语音互译与本人音色还原，适用于 WeChat、Teams 与 Zoom。',
    ogLocale: 'zh_CN',
  },
  'zh-TW': {
    title: 'TalkSync | 即時 AI 雙向語音口譯・原聲重現',
    description:
      '跨越語言，自在對話。支援 70+ 種語言的 2 秒內超低延遲即時語音翻譯與本人音色還原，適用於 WeChat、Teams 與 Zoom。',
    ogLocale: 'zh_TW',
  },
  vi: {
    title: 'TalkSync | Thông dịch giọng nói AI hai chiều theo thời gian thực',
    description:
      'Trò chuyện vượt rào cản ngôn ngữ. Dịch giọng nói dưới 2 giây với sao chép chất giọng tức thì cho WeChat, Teams, Zoom và Web.',
    ogLocale: 'vi_VN',
  },
  th: {
    title: 'TalkSync | ล่ามแปลเสียง AI สองทางแบบเรียลไทม์',
    description:
      'สนทนาไร้พรมแดนทางภาษา แปลเสียงพร้อมกันต่ำกว่า 2 วินาทีพร้อมจำลองน้ำเสียงจริง รองรับ WeChat, Teams, Zoom และเว็บ',
    ogLocale: 'th_TH',
  },
  id: {
    title: 'TalkSync | Terjemahan Suara AI Dua Arah Real-time',
    description:
      'Bicara melampaui batas bahasa. Penerjemahan suara simultan di bawah 2 detik dengan replikasi suara instan untuk WeChat, Teams, Zoom, dan Web.',
    ogLocale: 'id_ID',
  },
  es: {
    title: 'TalkSync | Traducción de voz IA bidireccional en tiempo real',
    description:
      'Conversa más allá del idioma. Interpretación simultánea en menos de 2 segundos con replicación instantánea de tu voz para WeChat, Teams, Zoom y Web.',
    ogLocale: 'es_ES',
  },
  fr: {
    title: 'TalkSync | Traduction vocale IA bidirectionnelle en temps réel',
    description:
      'Dialoguez sans barrière linguistique. Interprétation simultanée sous 2 secondes avec réplication vocale instantanée pour WeChat, Teams, Zoom et Web.',
    ogLocale: 'fr_FR',
  },
  de: {
    title: 'TalkSync | KI-Echtzeit-Sprachübersetzung & Stimmreplikation',
    description:
      'Reden ohne Sprachgrenzen. Bidirektionale Live-Sprachübersetzung unter 2 Sekunden mit Echtzeit-Stimmreplikation für WeChat, Teams und Zoom.',
    ogLocale: 'de_DE',
  },
  pt: {
    title: 'TalkSync | Tradução de voz por IA bidirecional em tempo real',
    description:
      'Converse além das fronteiras do idioma. Tradução simultânea abaixo de 2 segundos com replicação instantânea da sua voz para WeChat, Teams, Zoom e Web.',
    ogLocale: 'pt_BR',
  },
  ru: {
    title: 'TalkSync | Двусторонний голосовой ИИ-перевод в реальном времени',
    description:
      'Общайтесь без языковых границ. Синхронный перевод с задержкой менее 2 секунд и мгновенной репликацией голоса для WeChat, Teams, Zoom и веб-студии.',
    ogLocale: 'ru_RU',
  },
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(locale)) return {};
  const meta = LOCALE_META[locale];
  return {
    title: { absolute: meta.title },
    description: meta.description,
    alternates: {
      canonical: `/${locale}`,
      languages: {
        ko: '/ko',
        en: '/en',
        ja: '/ja',
        zh: '/zh',
        'zh-TW': '/zh-TW',
        vi: '/vi',
        th: '/th',
        id: '/id',
        es: '/es',
        fr: '/fr',
        de: '/de',
        pt: '/pt',
        ru: '/ru',
        'x-default': '/en',
      },
    },
    openGraph: {
      type: 'website',
      siteName: 'TalkSync',
      locale: meta.ogLocale,
      url: `/${locale}`,
      title: meta.title,
      description: meta.description,
      images: [
        {
          url: '/og-image.png',
          width: 1200,
          height: 630,
          alt: 'TalkSync — Real-time AI Voice Translation',
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: meta.title,
      description: meta.description,
      images: ['/og-image.png'],
    },
  };
}

export default async function LocalePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!hasLocale(locale)) notFound();

  const d = getDictionary(locale);
  const loc = locale as Locale;

  return (
    <div className="bg-surface text-on-background font-body selection:bg-primary-container selection:text-on-primary-container">

      {/* Nav */}
      <nav className="sticky w-full top-0 z-50 bg-white border-b border-[#E5E5E5]">
        <div className="flex justify-between items-center w-full px-8 py-6 max-w-[1440px] mx-auto">
          <div className="text-2xl font-semibold tracking-tight text-zinc-950 uppercase font-headline">
            TalkSync
          </div>
          <div className="hidden md:flex items-center gap-12 font-headline font-medium tracking-tight text-sm">
            <a className="text-zinc-950 font-semibold border-b-2 border-zinc-950 pb-1" href="#features">Features</a>
            <Link className="text-zinc-700 hover:text-zinc-950 transition-colors" href="/studio">{d.nav.studio}</Link>
            <Link className="text-zinc-700 hover:text-zinc-950 transition-colors" href="/billing">{d.nav.pricing}</Link>
          </div>
          <div className="flex items-center gap-3 sm:gap-6">
            <LanguageSwitcher current={loc} />
            <DesktopLaunchButton />
            <a href={DOWNLOAD_URL} className="bg-primary text-on-primary px-6 py-2 text-sm font-medium hover:opacity-90 active:scale-[0.99] transition-all">
              {d.nav.download}
            </a>
          </div>
        </div>
      </nav>

      <main>

        {/* Hero */}
        <section className="relative pt-32 pb-20 px-8 max-w-[1440px] mx-auto overflow-hidden">
          <div className="flex flex-col items-center text-center mb-20">
            <h1 className="font-headline text-[4rem] md:text-[6.5rem] leading-[1.1] font-extralight text-on-background text-kern-tight mb-4">
              {d.hero.headline}
            </h1>
            <p className="font-label text-sm uppercase tracking-[0.3em] text-outline mb-12">
              {d.hero.subtitle}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-4">
              <a
                href={DOWNLOAD_URL}
                className="bg-on-background text-surface px-10 py-4 rounded-full font-medium hover:opacity-90 transition-all text-sm tracking-wider flex items-center gap-2"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>
                </svg>
                {d.hero.cta}
              </a>
              <Link
                href="/studio"
                className="border border-zinc-300 bg-white text-on-background px-9 py-4 rounded-full font-medium hover:border-zinc-900 transition-all text-sm tracking-wider"
              >
                {d.hero.webCta}
              </Link>
            </div>
          </div>
          <div className="relative w-full aspect-[21/9] bg-surface-container-low overflow-hidden group">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              alt="Two high-fashion figures in silhouette facing each other"
              className="w-full h-full object-cover grayscale contrast-125 opacity-90 group-hover:scale-105 transition-transform duration-1000"
              src="/images/hero-editorial.png"
              loading="eager"
              decoding="async"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-surface via-transparent to-transparent opacity-40" />
            <div className="absolute bottom-8 left-8 flex items-end gap-1">
              {[4, 12, 8, 16, 6, 20, 10, 4].map((h, i) => (
                <div key={i} className="w-[1px] bg-primary" style={{ height: `${h * 4}px` }} />
              ))}
            </div>
          </div>
        </section>

        {/* Feature Cards */}
        <section id="features" className="py-24 px-8 max-w-[1440px] mx-auto grid grid-cols-1 md:grid-cols-4 gap-0 border-t border-[#E5E5E5]">
          {d.features.map((card, i) => (
            <div key={i} className="p-10 border-r border-[#E5E5E5] last:border-r-0 hover:bg-white transition-colors">
              <LandingIcon name={card.icon} className="w-6 h-6 text-primary mb-8 block" />
              <h3 className="font-headline text-lg font-normal mb-4">{card.title}</h3>
              <p className="font-body text-sm text-outline leading-relaxed">{card.desc}</p>
            </div>
          ))}
        </section>

        {/* How It Works */}
        <section className="py-32 px-8 max-w-[1440px] mx-auto bg-surface-container-lowest">
          <div className="mb-24 flex justify-between items-end">
            <h2 className="font-headline text-4xl font-extralight tracking-tight">{d.process.label}</h2>
            <div className="w-1/3 h-[1px] bg-outline-variant opacity-30 mb-2" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-20">
            {d.process.steps.map((step) => (
              <div key={step.num} className="flex flex-col gap-6">
                <span className="font-headline text-6xl text-outline-variant opacity-20 font-extralight">{step.num}</span>
                <LandingIcon name={step.icon} className="w-8 h-8 text-on-background" />
                <h4 className="font-headline text-xl font-light">{step.title}</h4>
                <p className="text-sm text-outline leading-relaxed max-w-xs">{step.desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Free Promise */}
        <section className="py-32 px-8 max-w-[1440px] mx-auto">
          <div className="text-center mb-20">
            <p className="font-label text-xs tracking-widest text-primary mb-4 uppercase">{d.free.eyebrow}</p>
            <h2 className="font-headline text-[3rem] font-extralight tracking-tight mb-6">{d.free.headline}</h2>
            <p className="font-body text-sm text-outline leading-relaxed max-w-xl mx-auto whitespace-pre-line">
              {d.free.desc}
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-0 border border-[#E5E5E5] mb-20">
            {d.free.items.map((item, i) => (
              <div key={i} className="p-10 border-r border-[#E5E5E5] last:border-r-0 flex flex-col gap-4">
                <LandingIcon name={item.icon} className="w-8 h-8 text-primary" />
                <h3 className="font-headline text-lg font-normal">{item.title}</h3>
                <p className="font-body text-sm text-outline leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
          <div className="w-full border border-[#E5E5E5] bg-white px-8 py-7 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div>
              <p className="font-label text-[11px] uppercase tracking-widest text-primary mb-1.5">{d.free.bannerEyebrow}</p>
              <p className="font-body text-sm text-zinc-700">{d.free.bannerTitle}</p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <Link
                href="/studio"
                className="bg-on-background text-surface px-6 py-2.5 text-xs font-medium tracking-wider uppercase hover:opacity-90 transition-all"
              >
                {d.free.ctaStudio}
              </Link>
              <Link
                href="/billing"
                className="border border-zinc-300 text-on-background px-6 py-2.5 text-xs font-medium tracking-wider uppercase hover:border-zinc-900 transition-all"
              >
                {d.free.ctaBilling}
              </Link>
            </div>
          </div>
        </section>

        {/* Trust & Security */}
        <LocalizedTrustSection dict={d.trust} />

        {/* Interstitial */}
        <section className="py-40 flex flex-col items-center justify-center bg-zinc-950 text-surface overflow-hidden relative">
          <div className="absolute inset-0 opacity-10 pointer-events-none">
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[800px] h-[400px] bg-primary blur-[120px] rounded-full" />
          </div>
          <h2 className="font-headline text-[3.5rem] md:text-[5rem] font-extralight leading-none text-center mb-8 relative z-10 whitespace-pre-line">
            {d.interstitial.headline}
          </h2>
          <div className="h-10 w-[1px] bg-primary mb-8 relative z-10" />
          <p className="font-label text-[10px] tracking-[0.4em] uppercase text-outline relative z-10">{d.interstitial.sub}</p>
        </section>

      </main>

      {/* Footer */}
      <footer className="w-full py-12 px-8 border-t border-[#E5E5E5] bg-[#f9f9f9]">
        <div className="flex flex-col md:flex-row justify-between items-center gap-8 w-full max-w-[1440px] mx-auto">
          <div>
            <span className="text-lg font-bold text-[#111111] font-headline">TalkSync</span>
            <p className="font-headline font-medium tracking-[0.08rem] text-xs uppercase text-zinc-600 mt-2">
              {d.footer.tagline}
            </p>
            <p className="text-xs font-medium text-zinc-700 mt-1.5">
              {BUSINESS_INFO.companyName} · {BUSINESS_INFO.pgProvider} · {BUSINESS_INFO.mailOrderStatus}
            </p>
          </div>
          <div className="flex gap-8 items-center flex-wrap">
            <LanguageSwitcher current={loc} />
            <Link className="font-headline font-medium tracking-[0.05rem] text-xs uppercase text-zinc-700 hover:text-[#5d3fe0] transition-colors duration-200" href="/studio">
              Studio
            </Link>
            <Link className="font-headline font-medium tracking-[0.05rem] text-xs uppercase text-zinc-700 hover:text-[#5d3fe0] transition-colors duration-200" href="/billing">
              Pricing
            </Link>
            <Link className="font-headline font-medium tracking-[0.05rem] text-xs uppercase text-zinc-700 hover:text-[#5d3fe0] transition-colors duration-200" href="/terms">
              Terms
            </Link>
            <Link className="font-headline font-medium tracking-[0.05rem] text-xs uppercase text-zinc-700 hover:text-[#5d3fe0] transition-colors duration-200" href="/privacy">
              Privacy
            </Link>
            <Link className="font-headline font-medium tracking-[0.05rem] text-xs uppercase text-zinc-700 hover:text-[#5d3fe0] transition-colors duration-200" href="/refund">
              Refund
            </Link>
            <a
              className="font-headline font-medium tracking-[0.05rem] text-xs uppercase text-zinc-700 hover:text-[#5d3fe0] transition-colors duration-200"
              href="https://eston.co.kr"
              target="_blank"
              rel="noopener noreferrer"
            >
              견적온 ↗
            </a>
          </div>
        </div>
      </footer>

    </div>
  );
}
