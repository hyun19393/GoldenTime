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
