# TalkSync 운영 배포 및 출근 후 5분 출시 체크리스트

웹 앱과 Supabase 백엔드는 이미 실서버에 배포되어 있으며, 아래 절차만 완료하면 **시간 이용권 유료 운영 + EV 서명 데스크톱 설치 파일 배포**가 즉시 시작됩니다.

---

## ✅ 현재 실서버 배포 완료 현황

- **웹 앱 (Vercel Production)**: [`https://talksync-nu.vercel.app`](https://talksync-nu.vercel.app)
  - 주요 경로: `/`, `/studio`, `/login`, `/billing`, `/admin`, `/terms`, `/privacy`, `/refund`
- **Supabase 프로젝트 (`qmobfjkchewqpvbcxvij`)**:
  - 마이그레이션 적용 완료 (`billing_ledger`, `admin_console`, `gemini-4-live-translate` 기본 모델 설정)
  - Edge Functions `ACTIVE`: `mint-live-token`, `settle-live-session`, `toss-confirm`, `toss-webhook`, `admin-console`
- **Windows 데스크톱 인스톨러 로컬 패키징 완료 (미서명 로컬 빌드)**:
  - `dist-electron/TalkSync-Setup.exe` (`v0.2.0`, 미서명 상태이므로 GitHub Releases 업로드는 EV 서명 후 진행)

---

## 🔑 1. 출근 후 `/admin` 콘솔에서 API 키 등록 (가장 먼저)

별도 CLI 명령어 없이 웹 관리자 콘솔에서 암호화 금고(`admin_secrets`, AES-256-GCM)에 즉시 저장할 수 있습니다.

1. 관리자 계정으로 [`https://talksync-nu.vercel.app/login`](https://talksync-nu.vercel.app/login) 로그인 후 [`https://talksync-nu.vercel.app/admin`](https://talksync-nu.vercel.app/admin) 접속
   *(최초 관리자 승격이 필요하면 Supabase SQL Editor에서 1회 실행: `insert into public.admin_users (user_id, role) values ('<내_UUID>', 'super_admin') on conflict (user_id) do nothing;`)*
2. `/admin` 금고에 3개 키 등록:
   - `GEMINI_API_KEY`: Google AI Studio 유료 결제 활성 키 (`AIza...`)
   - `TOSS_CLIENT_KEY`: 토스페이먼츠 API 개별 연동 키 (`test_ck_...` 또는 `live_ck_...`) — *주의: 위젯용 `test_gck_` 아님*
   - `TOSS_SECRET_KEY`: 토스페이먼츠 시크릿 키 (`test_sk_...` 또는 `live_sk_...`)
3. 저장 후 `/admin` 내 **[연결 점검]** 버튼으로 Gemini 4 모델 응답 및 금고 복호화 상태를 1클릭 확인

*(참고: `GEMINI_API_KEY` 등록 전까지는 클라이언트가 `GEMINI_KEY_MISSING`을 감지해 개인 BYOK 모드로 자동 폴백합니다.)*

---

## 🔗 2. Supabase Auth OAuth & 토스페이먼츠 웹훅 URL 확인

### Supabase Dashboard (`qmobfjkchewqpvbcxvij`)
1. **Authentication → URL Configuration → Redirect URLs**에 아래 2개 URL 등록:
   - `https://talksync-nu.vercel.app/auth/callback`
   - `talksync://auth/callback`
2. **Kakao Developers / Authentication → Providers**:
   - Redirect URI: `https://qmobfjkchewqpvbcxvij.supabase.co/auth/v1/callback`
   - Kakao 동의항목: 닉네임, 카카오계정(이메일)

### 토스페이먼츠 개발자센터
1. **웹훅(Webhook)** 등록:
   - URL: `https://qmobfjkchewqpvbcxvij.supabase.co/functions/v1/toss-webhook`
   - 이벤트: `PAYMENT_STATUS_CHANGED`
2. **카드사 심사 페이지 확인** (정적·SSR 모두 반영 완료):
   - 이용약관: `https://talksync-nu.vercel.app/terms`
   - 개인정보처리방침: `https://talksync-nu.vercel.app/privacy`
   - 환불정책: `https://talksync-nu.vercel.app/refund` *(하단 사업자 정보란에 실제 상호·사업자등록번호·통신판매업 신고번호 기입 확인)*

---

## 💻 3. 사무실 PC에서 EV 서명 + GitHub Releases 업로드 (명령어 2줄)

USB EV 토큰이 꽂혀 있는 PC에서 아래 **2개 명령어만 순서대로** 실행하세요. *(반드시 EV 서명된 파일만 배포합니다.)*

```powershell
# 1) 클린 빌드 + EV 인증서 자동 서명(TalkSync.exe, talksync-audio-capture.exe, TalkSync-Setup.exe) + 서명 검증
npm run build:win-release -- -Thumbprint "<EV_CERT_THUMBPRINT>"

# 2) GitHub Releases 최신 다운로드 링크(WINDOWS_INSTALLER_URL)에 맞춰 v0.2.2 릴리스 게시
gh release create v0.2.2 dist-electron/TalkSync-Setup.exe --title "TalkSync v0.2.2" --notes "Gemini 4 Live Translate (Instant Voice Replication) + Dual-Channel WeChat/Teams + Security Hardening"
```

> 지문(Thumbprint) 확인 명령어: `Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.HasPrivateKey } | Select-Object Subject, Thumbprint, NotAfter`
> (USB 토큰 PIN은 SafeNet 창에서만 직접 입력하며 스크립트·환경변수에 남기지 않습니다.)
