/**
 * customGlossary.ts — 사용자 맞춤형 고유명사 · 부품 · 전문용어 단어장
 *
 * CommonJS 테스트 하네스 호환을 위해 경로 별칭(@/) 없이 작성합니다.
 */

export type GlossaryEntry = {
  id: string;
  source: string;
  target?: string;
};

export const MAX_GLOSSARY_ENTRIES = 30;
export const MAX_TERM_LENGTH = 60;

export const PARTSTREAM_SAMPLE_GLOSSARY: readonly { source: string; target?: string }[] = [
  { source: '견적온', target: 'Eston' },
  { source: 'AL6061-T6' },
  { source: 'SUS304' },
  { source: '초도품 샘플', target: 'First Article Sample (FAI)' },
  { source: '금형 수정', target: 'Tooling Modification / 改模' },
];

export function sanitizeGlossaryTerm(raw: string): string {
  return String(raw ?? '')
    .replace(/[\r\n\t\u0000-\u001f\u007f"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TERM_LENGTH);
}

export function sanitizeGlossaryEntries(raw: unknown): GlossaryEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: GlossaryEntry[] = [];

  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as { id?: unknown; source?: unknown; target?: unknown };
    const source = sanitizeGlossaryTerm(typeof rec.source === 'string' ? rec.source : '');
    if (!source) continue;

    const dedupeKey = source.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const target = sanitizeGlossaryTerm(typeof rec.target === 'string' ? rec.target : '');
    const id =
      typeof rec.id === 'string' && rec.id.trim()
        ? rec.id.trim().slice(0, 64)
        : `gl-${i + 1}-${dedupeKey.replace(/[^a-z0-9]/g, '').slice(0, 12) || 'term'}`;

    result.push(target ? { id, source, target } : { id, source });
    if (result.length >= MAX_GLOSSARY_ENTRIES) break;
  }

  return result;
}

export function parseGlossaryBulkText(text: string): Array<{ source: string; target?: string }> {
  if (!text) return [];
  const lines = String(text).split(/\r?\n/);
  const parsed: Array<{ source: string; target?: string }> = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const arrowIdx = line.indexOf('→');
    const asciiArrowIdx = line.indexOf('->');
    const eqIdx = line.indexOf('=');

    let rawSource = line;
    let rawTarget = '';

    if (arrowIdx >= 0) {
      rawSource = line.slice(0, arrowIdx);
      rawTarget = line.slice(arrowIdx + 1);
    } else if (asciiArrowIdx >= 0) {
      rawSource = line.slice(0, asciiArrowIdx);
      rawTarget = line.slice(asciiArrowIdx + 2);
    } else if (eqIdx >= 0) {
      rawSource = line.slice(0, eqIdx);
      rawTarget = line.slice(eqIdx + 1);
    }

    const source = sanitizeGlossaryTerm(rawSource);
    if (!source) continue;

    const target = sanitizeGlossaryTerm(rawTarget);
    parsed.push(target ? { source, target } : { source });
  }

  return parsed;
}

export function buildGlossaryPromptSuffix(entries?: readonly GlossaryEntry[]): string {
  const sanitized = sanitizeGlossaryEntries(entries);
  if (sanitized.length === 0) return '';

  const preserved: string[] = [];
  const mapped: string[] = [];

  for (const entry of sanitized) {
    if (entry.target) {
      mapped.push(`"${entry.source}" -> "${entry.target}"`);
    } else {
      preserved.push(entry.source);
    }
  }

  const parts: string[] = [];
  if (preserved.length > 0) {
    parts.push(`Keep these exact brand/part/model names untranslated: ${preserved.join(', ')}.`);
  }
  if (mapped.length > 0) {
    parts.push(`Preferred terminology mappings: ${mapped.join(', ')}.`);
  }

  return parts.join(' ');
}
