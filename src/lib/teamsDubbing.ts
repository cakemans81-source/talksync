// Only used for Teams RX while local dubbing is enabled. Keep the transcript
// intact. A repeated source AND translation can indicate a self-sustaining loop.
function repeatsAtEnd(text: string): boolean {
  const tail = text.slice(-600).toLowerCase().replace(/[\s\p{P}]/gu, '');
  // Three long phrases or at least eight identical short fragments. Check
  // rotations of the suffix too, so streamed text need not align to words.
  for (let width = 1; width <= Math.min(96, Math.floor(tail.length / 3)); width++) {
    const copies = width < 8 ? 8 : 3;
    if (tail.length < copies * width) continue;
    const unit = tail.slice(-width);
    if (!/\p{L}/u.test(unit)) continue;
    if (!tail.endsWith(unit.repeat(copies))) continue;
    // A short unit repeated inside a larger one must meet the short-unit limit.
    const period = (unit + unit).indexOf(unit, 1);
    if (period < 8 && !tail.endsWith(unit.slice(0, period).repeat(8))) continue;
    return true;
  }
  return false;
}

export function isTeamsDubbingLoop(source: string, translation: string): boolean {
  return repeatsAtEnd(source) && repeatsAtEnd(translation);
}

// Keep a bounded, in-memory suffix of completed turns for this capture only.
export function createTeamsDubbingGuard() {
  let source = '';
  let translation = '';
  let lastFinal = 0;
  return (event: { sourceText: string; translatedText: string; isFinal: boolean }, now: number) => {
    if (now - lastFinal > 12000) {
      source = '';
      translation = '';
    }
    const nextSource = source + event.sourceText;
    const nextTranslation = translation + event.translatedText;
    if (event.isFinal) {
      lastFinal = now;
      source = nextSource.slice(-600);
      translation = nextTranslation.slice(-600);
    }
    return isTeamsDubbingLoop(nextSource, nextTranslation);
  };
}
