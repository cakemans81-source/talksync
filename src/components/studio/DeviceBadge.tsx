import type { ReactNode } from 'react';

// ── 장치 뱃지 (자동 설정 완료 시 표시) ─────────
export function DeviceBadge({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-zinc-200/90 rounded-lg shadow-2xs">
      <span className="text-zinc-500 flex items-center">{icon}</span>
      <span className="text-[10px] font-medium text-zinc-400">{label}</span>
      <span className="text-[11px] font-semibold text-zinc-700 max-w-[140px] truncate">{value}</span>
    </div>
  );
}
