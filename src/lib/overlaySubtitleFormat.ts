/**
 * overlaySubtitleFormat.ts — 데스크톱 플로팅 자막창용 롤링 2~3줄 텍스트 추출 유틸
 *
 * CommonJS 테스트 하네스 호환을 위해 경로 별칭(@/) 없이 작성합니다.
 */

export type SubtitleChannelSpeaker = 'rx' | 'tx';

export function isRxSubtitleItem(
  item: { speaker?: SubtitleChannelSpeaker } | null | undefined
): boolean {
  return Boolean(item) && item?.speaker !== 'tx';
}

export function pickLatestRxSubtitle<T extends { speaker?: SubtitleChannelSpeaker }>(
  items: readonly T[]
): T | null {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (isRxSubtitleItem(item)) {
      return item;
    }
  }
  return null;
}

export function splitSubtitlesByChannel<T extends { speaker?: SubtitleChannelSpeaker }>(
  items: readonly T[]
): { rx: T[]; tx: T[] } {
  const rx: T[] = [];
  const tx: T[] = [];
  for (const item of items) {
    if (item.speaker === 'tx') {
      tx.push(item);
    } else {
      rx.push(item);
    }
  }
  return { rx, tx };
}

export function extractRollingSubtitleTail(rawText: string, maxChars = 160): string {
  const normalized = String(rawText ?? '').replace(/\s+/g, ' ').trim();
  if (!normalized || normalized.length <= maxChars) {
    return normalized;
  }

  const tail = normalized.slice(-maxChars);

  // 문장 부호가 앞쪽 45% 구간에 있으면 문장 시작 지점부터 자연스럽게 표시
  const sentenceCutoff = Math.floor(tail.length * 0.45);
  const sentenceRegex = /[.?!。？！]\s*/g;
  let sentenceEndIdx = -1;
  let match: RegExpExecArray | null;
  while ((match = sentenceRegex.exec(tail)) !== null) {
    const endPos = match.index + match[0].length;
    if (endPos > 0 && endPos <= sentenceCutoff && endPos < tail.length - 12) {
      sentenceEndIdx = endPos;
    }
  }
  if (sentenceEndIdx > 0) {
    return tail.slice(sentenceEndIdx).trim();
  }

  // 공백으로 단어가 구분되는 언어(한국어/영어 등)는 첫 어절이 잘리지 않도록 공백 뒤부터 시작
  if (tail.includes(' ')) {
    const firstSpace = tail.indexOf(' ');
    if (firstSpace >= 0 && firstSpace <= Math.min(28, tail.length - 12)) {
      return tail.slice(firstSpace + 1).trim();
    }
  }

  // 태국어·일본어·중국어처럼 공백 없는 연속 스크립트는 최신 tail 그대로 유지
  return tail;
}
