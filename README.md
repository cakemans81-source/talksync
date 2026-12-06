# TalkSync

Windows 회의 앱(WeChat, Microsoft Teams, Zoom 등)·브라우저 탭 오디오와 사용자 음성을 실시간 양방향으로 통역하고 본인 음색을 복제 송출하는 데스크톱 & 웹 스튜디오입니다.

## 주요 기술 스택

- **Web / UI**: Next.js 16.5.0 (App Router + React 19 Compiler), Tailwind CSS 4, 자체 다국어 딕셔너리(`messages/{ko,en,zh,de}.json`)
- **Desktop**: Electron 44 (`electron-builder` unpacked + Inno Setup 6 + SafeNet EV 코드 서명), Windows WASAPI 프로세스(PID) 분리 루프백 캡처 C++ 헬퍼(`electron-bin/talksync-audio-capture.exe`)
- **AI & 오디오**: Gemini 3.5 Live Translate WebSocket (본인 음색 실시간 복제), 핸드오버 오디오 링 버퍼(토큰 갱신/GoAway 무손실 전환), Silero VAD + RMS VAD 폴백, P0 원음 누수 차단 격리 게이트
- **Backend / 과금**: Supabase Auth(Kakao/Google + `talksync://` 데스크톱 핸드오프) + 1초 정밀 시간권 원장 + 8종 Edge Functions (`mint-live-token`, `settle-live-session`, `toss-confirm`, `toss-refund`, `toss-webhook`, `summarize-transcript`, `desktop-handoff`, `admin-console`)

## 주요 스크립트

| 명령 | 설명 |
| --- | --- |
| `npm run dev` | Next.js 개발 서버 (`http://localhost:3000`) |
| `npm run electron:dev` | 개발 서버 + Electron 데스크톱 동시 실행 |
| `npm run lint` | ESLint (React 19 Compiler 규칙 포함) |
| `npm test` | 단위 테스트 스위트 + `test:bench` 실행 |
| `npm run test:bench` | STT/번역/지연 벤치마크 하네스 단위 테스트 (31건) |
| `npm run build` | Vercel / 웹 프로덕션 빌드 (`.next/`) |
| `npm run build:app` | Electron용 정적 export(`out/`) + 네이티브 캡처/메인 컴파일(`electron-dist/`) |
| `npm run build:win-release` | EV 코드 서명 + Inno Setup 인스톨러(`TalkSync-Setup-v<version>.exe`) 생성 및 서명 검증 |

## 디렉터리 구조

```text
electron/             Electron 메인 · 프리로드 · 보안 정책 · 앱 오디오 매니저 · 업데이터
electron-native/      Windows WASAPI 프로세스별 오디오 루프백 캡처 C++ 소스
src/app/              Next.js App Router (랜딩 [locale], studio, billing, admin, auth, overlay, 약관)
src/hooks/            오디오 라우터 · Gemini Live 소켓 · 매니지드 시간권 세션 훅
src/lib/              과금/원장 · 프로토콜/핸드오버 버퍼 · 원음 격리 게이트 · 릴리스 버전 · 보안 유틸
src/components/       오디오 패널 · 스튜디오 UI · 자체 SVG 랜딩 컴포넌트
supabase/             PostgreSQL 마이그레이션 및 8종 Deno Edge Functions
messages/             랜딩 다국어 카탈로그 (ko, en, zh, de)
scripts/              Windows EV 서명, Inno Setup 빌드, 네이티브 C++ 빌드 스크립트
installer/            Inno Setup 6 스크립트 (`talksync.iss`)
docs/                 릴리스 및 서명 문서 (`docs/release/`)
```
