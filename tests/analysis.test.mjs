import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRng, dayBootstrap, tally, quantile, weekIndex, kstDayStart } from '../engine/analysis.mjs';

test('날짜 부트스트랩: 비율·구간·같은 난수면 같은 결과', () => {
  const m = new Map();
  for (let d = 1; d <= 20; d++) for (let i = 0; i < 100; i++) tally(m, 'g', `2026-11-${String(d).padStart(2, '0')}`, i < d ? 1 : 0);
  const a = dayBootstrap(m.get('g'), { rng: makeRng(1) }), b = dayBootstrap(m.get('g'), { rng: makeRng(1) });
  assert.equal(a.p, 210 / 2000);
  assert.ok(a.lo <= a.p && a.p <= a.hi && a.lo > 0 && a.hi < 0.2);
  assert.deepEqual(a, b);
  assert.equal(a.days, 20);
  assert.equal(dayBootstrap(new Map()), null);
});

test('분위수·주 번호', () => {
  assert.equal(quantile([1, 2, 3, 4], 0.5), 3);
  assert.equal(quantile([], 0.5), null);
  assert.equal(weekIndex(kstDayStart('2026-10-26')), 0);
  assert.equal(weekIndex(kstDayStart('2026-11-01') + 86399e3), 0);
  assert.equal(weekIndex(kstDayStart('2026-11-02')), 1);
  assert.equal(weekIndex(kstDayStart('2026-10-25')), -1);
});

test('계절: 기상청 기준, 겨울은 12월이 속한 해', async () => {
  const { seasonOf } = await import('../engine/analysis.mjs');
  const at = (d) => seasonOf(Date.parse(`${d}T12:00:00+09:00`));
  assert.equal(at('2026-11-30').name, '가을');
  assert.equal(at('2026-12-01').name, '겨울');
  assert.equal(at('2027-02-28').key, '2026-3');
  assert.equal(at('2027-03-01').name, '봄');
  assert.equal(at('2027-08-31').name, '여름');
  assert.equal(seasonOf(Date.parse('2026-11-30T23:30:00+09:00')).name, '가을'); // 한국 시간 기준
});

test('사유 낱말 규칙 (2026-12-26 고침): 직접 분류와 맞춘 예', async () => {
  const { reasonsOf } = await import('../scripts/analysis-restrict.mjs');
  const has = (t, k) => reasonsOf(t).includes(k);
  // 수술·처치 중: 진행중·예정·OP·단독 '수술'
  assert.ok(has('CAG 진행중', '수술·처치 중'));
  assert.ok(has('신경외과 시술예정으로 신환수용 불가', '수술·처치 중'));
  assert.ok(has('응급OP로 진료가능한 의료진 부족', '수술·처치 중'));
  assert.ok(has('수술', '수술·처치 중'));
  // 내시경·혈관조영·CRRT는 장비가 아니라 진료 이름
  assert.ok(!has('진료과 사정으로 뇌혈관조영술 불가', '장비·시설'));
  assert.ok(!has('진료과 사정으로 응급기관지내시경 불가', '장비·시설'));
  assert.ok(has('CRRT 가용 기기 부재로 수용 불가', '장비·시설'));
  // NICU는 ICU(병상)로 세지 않는다. 부재는 시설, full은 병상
  assert.ok(has('NICU 부재, 고위험산모실 부재 등으로 모든 산모 수용불가', '장비·시설'));
  assert.ok(!has('NICU 부재, 고위험산모실 부재 등으로 모든 산모 수용불가', '병상·과밀'));
  assert.ok(has('NICU full bed', '병상·과밀'));
  // 조건: 기존 진료 환자·만 가능·제외
  assert.ok(has('CPR 가능, f/u 환자 사전 연락 필요', '시간·대상 조건'));
  assert.ok(has('CPR 제외 수용불가', '시간·대상 조건'));
  // 낱말 경계: '사전문의'는 전문의가 아니고, '1 시설'은 시각이 아님
  assert.ok(!has('중환자실 병실 부족으로 중환자 사전문의 부탁드리겠습니다.', '인력'));
  assert.ok(!has('외과계중환자실1 시설 및 의료장비 정기점검으로 운영중단', '시간·대상 조건'));
  assert.deepEqual(reasonsOf('불가능메세지등록'), ['사유 적지 않음']);
});
