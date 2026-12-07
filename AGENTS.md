<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# TalkSync Project Rules — Supabase & Knowledge Storage

- **정본 지식 위키(IRU Context) 저장소**: IRU Context는 유료 Supabase 프로젝트 **`jium-labs`**(project ref `bmvrblnsqpusebbcftux`, `ap-northeast-2`)에 저장하며, `iru-context` MCP 위키 도구(`wiki_search`, `wiki_read_page`, `wiki_ingest` 등) 호출 시 `projectSlug: "talksync"`를 사용합니다.
  - 구 `IRU-CONTEXT`(`vaymcszaotkejnzvhzje`) 프로젝트는 2026-12-01 이관 완료로 비정본이며, Obsidian은 과거 이력/출처 아카이브 전용입니다.
- **TalkSync 서비스 운영 DB**: 인증·1초 과금 원장(`wallets`, `usage_ledger`, `live_session_holds`)·토스 결제·8종 Edge Functions 운영 프로젝트는 **`TalkSync`**(project ref `qmobfjkchewqpvbcxvij`, `ap-northeast-2`)입니다.
- **보안 경계**: 평문 API 키·`service_role` 키·DB 접속 자격 증명은 코드·문서·채팅·Git에 절대 출력하거나 커밋하지 않습니다.

