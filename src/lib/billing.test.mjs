/**
 * Billing & ledger unit tests against the REAL production module (`src/lib/billing.ts`).
 * Run: node src/lib/billing.test.mjs
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const outDir = mkdtempSync(join(tmpdir(), 'billing-test-'));
let failed = 0;

function assert(name, cond) {
  if (!cond) {
    console.error('FAIL:', name);
    failed += 1;
  } else {
    console.log('PASS:', name);
  }
}

try {
  execFileSync(
    process.execPath,
    [
      require.resolve('typescript/bin/tsc'),
      join(__dirname, 'billing.ts'),
      '--outDir',
      outDir,
      '--module',
      'commonjs',
      '--target',
      'es2020',
      '--lib',
      'es2020,dom',
      '--skipLibCheck',
      '--esModuleInterop',
    ],
    { stdio: 'pipe' }
  );

  const billing = require(join(outDir, 'billing.js'));
  const {
    TRIAL_GRANT_SECONDS,
    TOKEN_HOLD_SECONDS,
    TIME_PASS_PLANS,
    getTimePassPlan,
    buildTossOrderId,
    parsePlanIdFromOrderId,
    computeHoldAllocation,
    computeTokenExpireSeconds,
    computeHoldSettlement,
    formatRemainingTime,
    formatCountdownMmSs,
    evaluateBalanceAlert,
  } = billing;

  // 1. 카탈로그 무결성
  assert('신규 가입 무료 체험은 600초(10분)', TRIAL_GRANT_SECONDS === 600);
  assert('상품 3종 존재 (2h, 6h, 15h)', TIME_PASS_PLANS.length === 3);
  assert('6시간 이용권 가격 24,900원 / 21,600초', getTimePassPlan('pass_6h')?.priceKrw === 24900 && getTimePassPlan('pass_6h')?.seconds === 21600);
  assert('존재하지 않는 상품 null 반환', getTimePassPlan('pass_99h') === null);

  // 2. 토스 orderId 규격 및 왕복 파싱
  const orderId = buildTossOrderId('pass_15h', 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', 1765000000000, 'abc123');
  assert('orderId 토스 정규식/길이 규격 준수 (6~64자)', /^[A-Za-z0-9_-]{6,64}$/.test(orderId));
  assert('orderId에서 planId 추출 성공', parsePlanIdFromOrderId(orderId) === 'pass_15h');
  assert('조작된 orderId 파싱 거부', parsePlanIdFromOrderId('INVALID_ORDER') === null);

  // 3. 홀드 할당 계산
  assert('잔액 60초 미만이면 홀드 불가 (0)', computeHoldAllocation(59) === 0);
  assert('잔액 600초 -> 최대 300초 홀드', computeHoldAllocation(600, TOKEN_HOLD_SECONDS) === 300);
  assert('잔액 185초 -> 분 단위 절사 180초 부분 홀드', computeHoldAllocation(185, TOKEN_HOLD_SECONDS) === 180);
  assert('토큰 만료 여유는 홀드 + 120초 버퍼', computeTokenExpireSeconds(300) === 420);

  // 4. 정산 수식 & 5초 유예 & 불변식
  const graceRefund = computeHoldSettlement(300, 4999);
  assert('5초 미만(4999ms) 종료 시 0초 차감 전액 환불', graceRefund.chargedSeconds === 0 && graceRefund.refundedSeconds === 300);

  const forceRefund = computeHoldSettlement(300, 120000, true);
  assert('토큰 발급 실패 강제 환불 시 0초 차감 전액 환불', forceRefund.chargedSeconds === 0 && forceRefund.refundedSeconds === 300);

  const oneMin = computeHoldSettlement(300, 5000);
  assert('5초 경과 시 1분(60초) 차감 / 240초 환불', oneMin.chargedSeconds === 60 && oneMin.refundedSeconds === 240);

  // 5. 6분 20초 연속 세션 시뮬레이션 (5분 만기 정산 + 2차 80초 정산 = 정확히 7분 차감)
  let balance = 600;
  const hold1 = computeHoldAllocation(balance);
  balance -= hold1; // 300
  const settle1 = computeHoldSettlement(hold1, 300150); // 5분 직후 갱신 -> 상한 hold1=300초만 차감
  balance += settle1.refundedSeconds; // 300
  const hold2 = computeHoldAllocation(balance);
  balance -= hold2; // 0
  const settle2 = computeHoldSettlement(hold2, 80000); // 잔여 1분 20초 -> 2분(120초) 차감, 180초 환불
  balance += settle2.refundedSeconds; // 180
  assert('6분 20초 사용 시 총 420초 차감, 잔액 180초 (중복 과금 없음)', balance === 180 && settle1.chargedSeconds === 300 && settle2.chargedSeconds === 120);

  // 6. 전 구간 불변식 체크
  for (const held of [60, 180, 300]) {
    for (const ms of [0, 4999, 5000, 60000, 60001, 299999, 300000, 350000]) {
      const res = computeHoldSettlement(held, ms);
      assert(
        `정산 불변식 (held=${held}, ms=${ms})`,
        res.chargedSeconds >= 0 &&
          res.refundedSeconds >= 0 &&
          res.chargedSeconds + res.refundedSeconds === held
      );
    }
  }

  // 7. 포맷 및 경고 임계값
  assert('formatRemainingTime(0) === "0분"', formatRemainingTime(0) === '0분');
  assert('formatRemainingTime(45) === "1분 미만"', formatRemainingTime(45) === '1분 미만');
  assert('formatRemainingTime(600) === "10분"', formatRemainingTime(600) === '10분');
  assert('formatRemainingTime(7500) === "2시간 5분"', formatRemainingTime(7500) === '2시간 5분');
  assert('formatCountdownMmSs(600) === "10:00"', formatCountdownMmSs(600) === '10:00');
  assert('formatCountdownMmSs(3665) === "1:01:05"', formatCountdownMmSs(3665) === '1:01:05');
  assert('evaluateBalanceAlert 경계값', evaluateBalanceAlert(59) === 'exhausted' && evaluateBalanceAlert(60) === 'critical_1m' && evaluateBalanceAlert(180) === 'low_3m' && evaluateBalanceAlert(181) === 'ok');

  if (failed > 0) {
    console.error(`\n${failed} test(s) FAILED.`);
    process.exit(1);
  }
  console.log('\nAll billing tests PASSED.');
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
