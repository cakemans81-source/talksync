// node --experimental-strip-types src/lib/teamsDubbing.test.mjs
import assert from 'node:assert/strict';
import { createTeamsDubbingGuard, isTeamsDubbingLoop } from './teamsDubbing.ts';

const source = '다음 회의는 금요일입니다. ';
const translated = 'The next meeting is on Friday. ';
assert.equal(isTeamsDubbingLoop(source.repeat(3), translated.repeat(3)), true);
assert.equal(isTeamsDubbingLoop(source.repeat(3) + '다음', translated.repeat(3) + 'The'), true);
assert.equal(isTeamsDubbingLoop('네 '.repeat(9), 'Yes, '.repeat(9)), true);
assert.equal(isTeamsDubbingLoop('네 네 네', 'yes yes yes'), false);
assert.equal(isTeamsDubbingLoop(source.repeat(2), translated.repeat(2)), false);
assert.equal(isTeamsDubbingLoop(source, translated.repeat(4)), false);
assert.equal(isTeamsDubbingLoop(source.repeat(4), translated), false);
assert.equal(isTeamsDubbingLoop('100 '.repeat(16), '100 '.repeat(16)), false);
assert.equal(isTeamsDubbingLoop(source.repeat(3) + '오늘', translated.repeat(3) + 'Today'), false);
assert.equal(isTeamsDubbingLoop('가나다라'.repeat(6), 'test'.repeat(6)), false);
const guard = createTeamsDubbingGuard();
const event = { sourceText: source, translatedText: translated, isFinal: true };
for (let i = 0; i < 5; i++) assert.equal(guard({ ...event, isFinal: false }, i), false);
assert.equal(guard(event, 1000), false);
assert.equal(guard(event, 3000), false);
assert.equal(guard(event, 5000), true);
assert.equal(guard(event, 18000), false);
console.log('PASS Teams repeat detection: streaming, short fragments, bilingual evidence, natural repeats and numbers');
