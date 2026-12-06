/**
 * domainPresets.ts — 실시간 통역 전문 분야(제조/도면/견적온 · 위챗 소싱 · 일반 · IT) 프리셋
 *
 * CommonJS 테스트 하네스 호환을 위해 경로 별칭(@/) 없이 작성합니다.
 */

export type DomainPresetId = 'manufacturing' | 'sourcing' | 'general' | 'tech';

export type DomainPreset = {
  id: DomainPresetId;
  label: string;
  shortLabel: string;
  badge: string | null;
  description: string;
  promptHint: string;
};

export const DOMAIN_PRESETS: readonly DomainPreset[] = [
  {
    id: 'manufacturing',
    label: '⚙️ 제조·도면·견적 (견적온 특화)',
    shortLabel: '제조·도면·견적',
    badge: '견적온 특화',
    description: 'CNC 가공 · 판금 · 금형 · 공차(GD&T) · 표면처리 · MOQ · 납기 용어 정확도 강화',
    promptHint:
      'Context: B2B manufacturing, CNC machining (milling, lathe/turning), sheet metal bending/laser cutting, 3D CAD/STEP drawings, dimensional & geometric tolerances (GD&T), surface finishes (anodizing, plating, bead blast), materials (AL6061, SUS304, S45C), tooling, MOQ, lead time, and unit price quotations.',
  },
  {
    id: 'sourcing',
    label: '📦 위챗 해외소싱·무역',
    shortLabel: '위챗 소싱·무역',
    badge: '위챗 추천',
    description: '중국 공장/바이어 협상 · 샘플 QC · 포장 · 인코텀즈(FOB/CIF) · 통관 납기 대응',
    promptHint:
      'Context: cross-border sourcing, supplier negotiation, sample QC inspection, packaging, MOQ, FOB/CIF/EXW Incoterms, customs clearance, and production schedule.',
  },
  {
    id: 'general',
    label: '🌐 일반 비즈니스 회의',
    shortLabel: '일반 회의',
    badge: null,
    description: '범용 비즈니스 화상회의, 팀 미팅, 일상 대화',
    promptHint: '',
  },
  {
    id: 'tech',
    label: '💻 IT·개발 미팅',
    shortLabel: 'IT·개발',
    badge: null,
    description: '소프트웨어 아키텍처, API 스펙, 클라우드 인프라, 스프린트 리뷰',
    promptHint:
      'Context: software engineering, API specifications, cloud infrastructure, product roadmap, and sprint reviews.',
  },
] as const;

export function getDomainPreset(id?: string | null): DomainPreset {
  return DOMAIN_PRESETS.find((preset) => preset.id === id) ?? DOMAIN_PRESETS[2];
}
