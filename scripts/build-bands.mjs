// 시간대(심야·새벽아침·낮·저녁) × 평일/주말·공휴일로 나눈 통계(docs/bands.json) — 하루 한 번(자정 뒤 첫 수집 때)
//   full: 꽉 찬 비율(남은 병상 0 이하, 병원 입력 60분 안의 기록만)  sev: 27개 질환별 '가능'·'불가능' 병원 수의 평균  dayOnly: 낮에는 '가능', 심야에는 아닌 병원
//   어제 24시까지의 기록만 쓴다. 질환별 수는 세 시도를 모두 모으기 시작한 다음 날(2026-11-02)부터, 실시간 병상을 알리는 응급실만.
// 사용: node scripts/build-bands.mjs --data data --status docs/status.json --out docs/bands.json [--daily]
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadSnapshots } from './load.mjs';
import { readColumns } from '../engine/csv.mjs';
import { STALE_MIN } from '../engine/model.mjs';
import { kstDate } from '../engine/time.mjs';
import { isOff, bandOf } from '../engine/bands.mjs';

const a = process.argv.slice(2), arg = (k, d) => (a.includes('--' + k) ? a[a.indexOf('--' + k) + 1] : d);
const data = arg('data', 'data'), out = arg('out', 'docs/bands.json'), today = arg('today', kstDate(Date.now()));
if (a.includes('--daily') && existsSync(out)) { try { if (JSON.parse(readFileSync(out, 'utf8')).day === today) { console.log('시간대 통계: 오늘 것이 이미 있음'); process.exit(0); } } catch {} }
const H = new Map(JSON.parse(readFileSync(arg('status', 'docs/status.json'), 'utf8')).hospitals.map((h) => [h.hpid, h])), SEV_FROM = '2026-11-02', N = 27;
const cell = () => Array.from({ length: 8 }, () => [0, 0]), at = (hour, off) => bandOf(hour) * 2 + (off ? 1 : 0), KST = 9 * 3600e3;

const full = { all: cell() }; let from = null, to = null;
for (const r of loadSnapshots(join(data, 'beds')).rows) {
  if (!Number.isFinite(r.hvec) || !(r.ageMin <= STALE_MIN) || !H.has(r.hpid)) continue;
  const d = new Date(r.t + KST).toISOString(), day = d.slice(0, 10); if (day >= today) continue;
  const i = at(+d.slice(11, 13), isOff(day)), y = r.hvec <= 0 ? 1 : 0, s = H.get(r.hpid).sido; from ??= day; to = day;
  for (const k of ['all', s]) { const c = (full[k] ??= cell())[i]; c[0] += y; c[1]++; }
}
const sev = { all: [] }, snaps = new Set(), snapN = Array(8).fill(0), per = new Map(); let sevTo = null;
for (const f of readdirSync(join(data, 'severe')).filter((x) => /^\d{4}-\d\d-\d\d\.csv$/.test(x) && x >= SEV_FROM && x.slice(0, 10) < today).sort()) {
  const day = f.slice(0, 10), off = isOff(day); sevTo = day;
  for (const r of readColumns(readFileSync(join(data, 'severe', f), 'utf8'), ['collected_at', 'hpid', ...Array.from({ length: N }, (_, i) => `MKioskTy${i + 1}`)])) {
    if (!H.has(r.hpid)) continue;
    const i = at(+r.collected_at.slice(11, 13), off); if (!snaps.has(r.collected_at)) { snaps.add(r.collected_at); snapN[i]++; }
    const s = H.get(r.hpid).sido; let p = per.get(r.hpid); if (!p) per.set(r.hpid, (p = { n: Array(8).fill(0), y: Array.from({ length: N }, () => Array(8).fill(0)) })); p.n[i]++;
    for (let k = 0; k < N; k++) { const v = r[`MKioskTy${k + 1}`], q = v === 'Y' ? 0 : v === '불가능' || v === 'N' ? 1 : -1; if (q < 0) continue; if (!q) p.y[k][i]++; for (const key of ['all', s]) ((sev[key] ??= [])[k] ??= cell())[i][q]++; }
  }
}
const r1 = (x) => Math.round(x * 10) / 10, sevOut = {};
for (const [k, v] of Object.entries(sev)) sevOut[k] = Array.from({ length: N }, (_, i) => (v[i] ?? cell()).map(([y, n], j) => (snapN[j] ? [r1(y / snapN[j]), r1(n / snapN[j])] : null)));
// 낮(평일) 기록의 90% 이상이 '가능'이고 심야 기록의 10% 이하만 '가능'인 항목
const dayOnly = {}; for (const [id, p] of per) { const D = at(12, false), q = []; for (let k = 0; k < N; k++) { const nn = p.n[0] + p.n[1]; if (p.n[D] && nn && p.y[k][D] / p.n[D] >= 0.9 && (p.y[k][0] + p.y[k][1]) / nn <= 0.1) q.push(k + 1); } if (q.length) dayOnly[id] = q; }
writeFileSync(out, JSON.stringify({ day: today, from, to, sevFrom: SEV_FROM, sevTo, snaps: snapN, full, sev: sevOut, dayOnly }));
console.log(`시간대 통계: ${from} ~ ${to}, 질환 수집 ${snaps.size}번, 낮에만 '가능' 표시 병원 ${Object.keys(dayOnly).length}곳`);
