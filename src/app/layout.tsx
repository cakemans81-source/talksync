import type { Metadata } from "next";
import { Manrope, Be_Vietnam_Pro } from "next/font/google";
import "./globals.css";

const manrope = Manrope({
  variable: "--font-manrope",
  subsets: ["latin", "latin-ext", "vietnamese", "cyrillic"],
  weight: ["200", "300", "400", "500", "600", "700", "800"],
});

const beVietnamPro = Be_Vietnam_Pro({
  variable: "--font-be-vietnam-pro",
  subsets: ["latin", "latin-ext", "vietnamese"],
  weight: ["100", "300", "400", "500", "700"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://talksync-nu.vercel.app"),
  applicationName: "TalkSync",
  title: {
    default: "TalkSync | 실시간 AI 양방향 음성 통역 · 목소리 복제",
    template: "%s | TalkSync",
  },
  description:
    "언어의 경계 없이, 대화하다. WeChat · Teams · Zoom · 웹을 위한 실시간 AI 양방향 동시통역 & 본인 목소리 복제 스튜디오.",
  alternates: {
    canonical: "/",
    languages: {
      ko: "/ko",
      en: "/en",
      ja: "/ja",
      zh: "/zh",
      "zh-TW": "/zh-TW",
      vi: "/vi",
      th: "/th",
      id: "/id",
      es: "/es",
      fr: "/fr",
      de: "/de",
      pt: "/pt",
      ru: "/ru",
      "x-default": "/en",
    },
  },
  openGraph: {
    type: "website",
    siteName: "TalkSync",
    locale: "ko_KR",
    url: "/",
    title: "TalkSync | 실시간 AI 양방향 음성 통역 · 목소리 복제",
    description:
      "언어의 경계 없이, 대화하다. 70개 이상 언어를 2초 미만 지연과 본인 음색 복제로 통역합니다.",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "TalkSync — Real-time AI Voice Translation",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "TalkSync | 실시간 AI 양방향 음성 통역 · 목소리 복제",
    description:
      "WeChat · Teams · Zoom · 웹을 위한 실시간 AI 양방향 동시통역 & 본인 목소리 복제 스튜디오.",
    images: ["/og-image.png"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="ko"
      className={`${manrope.variable} ${beVietnamPro.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-surface text-on-background font-body">
        {children}
      </body>
    </html>
  );
}
