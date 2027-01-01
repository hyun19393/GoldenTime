import test from 'node:test'; import assert from 'node:assert/strict';
import { BANDS, HOLIDAYS, bandOf, isOff, bandIndex } from '../engine/bands.mjs';
test('시간대 4구간은 0~24시를 빈틈없이 나눈다', () => { assert.deepEqual([0, 5, 6, 8, 9, 17, 18, 23].map(bandOf), [0, 0, 1, 1, 2, 2, 3, 3]); assert.equal(BANDS[0][0], 0); assert.equal(BANDS.at(-1)[1], 24); });
test('주말과 공휴일', () => { assert.ok(isOff('2027-01-02')); assert.ok(isOff('2027-02-09')); assert.ok(!isOff('2027-01-04')); assert.equal(bandIndex('2027-01-04', 3), 0); assert.equal(bandIndex('2027-01-03', 20), 7); for (const d of HOLIDAYS) { const w = new Date(d + 'T00:00:00Z').getUTCDay(); assert.ok(w > 0 && w < 6, d); } });
