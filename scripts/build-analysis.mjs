// 현황판 '분석' 탭 파일(docs/analysis.json) 만들기 — 하루 한 번(한국 시간 자정 뒤 첫 수집 때) (2026-12-14)
//   ① 꽉 찬 비율(시간대·요일·주·시도·종류·시군구·병원) ② 병원 입력 지연 ③ 수용 불가 메시지 ④ 거절 확률 예측 검증(나눔 4번)
//   데이터는 '어제 24시까지'만 쓴다(오늘은 하루가 다 차지 않아서). 지역 격차(도로 시간)는 사용자 결정으로 보류(12-14).
//
// 사용법: node scripts/build-analysis.mjs --data data --status docs/status.json --out docs/analysis.json [--daily]
//   --daily: 오늘 날짜로 이미 만들어 두었으면 건너뛴다(10분마다 도는 수집에서 하루 한 번만 만들게).
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadSnapshots } from './load.mjs';
import { parseCSV } from '../engine/csv.mjs';
import { buildModel, makeRejectProb, makeAverageOnlyProb, isRejectState, STALE_MIN } from '../engine/model.mjs';
import { kstHour, kstDate, formatKST, parseKST } from '../engine/time.mjs';
import { makeRng, dayBootstrap, tally, quantile, kstDayStart, weekIndex, WEEK0, seasonOf } from '../engine/analysis.mjs';
import { restrictStats } from './analysis-restrict.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => (a.startsWith('--') ? [...acc, [a.slice(2), arr[i + 1]?.startsWith('--') ? true : arr[i + 1] ?? true]] : acc), []));
const dataDir = args.data ?? 'data', outFile = args.out ?? 'docs/analysis.json';
const today = kstDate(Date.now());
if (args.daily && existsSync(outFile)) {
  try { if (JSON.parse(readFileSync(outFile, 'utf8')).day === today) { console.log(`분석: 오늘(${today}) 것이 이미 있어 건너뜀`); process.exit(0); } } catch {}
}
const t0 = Date.now();
const cutoff = kstDayStart(today); // 오늘 0시(한국 시간) 전까지
const status = JSON.parse(readFileSync(args.status ?? 'docs/status.json', 'utf8'));
const H = new Map(status.hospitals.map((h) => [h.hpid, h]));
const rng = makeRng();
const ci = (m) => dayBootstrap(m, { rng });
const WD = ['일', '월', '화', '수', '목', '금', '토'];

const { rows } = loadSnapshots(join(dataDir, 'beds'));
const all = rows.filter((r) => Number.isFinite(r.t) && r.t < cutoff);
const valid = all.filter((r) => H.has(r.hpid));
let T0 = Infinity, T1 = -Infinity;
for (const r of valid) { if (r.t < T0) T0 = r.t; if (r.t > T1) T1 = r.t; }
if (!valid.length) { console.log('분석: 어제까지의 기록이 없음'); process.exit(0); }

// ---------- ② 입력 지연
const lagFin = valid.map((r) => r.ageMin).filter(Number.isFinite).sort((a, b) => a - b);
const staleAll = new Map(), staleHosp = new Map();
for (const r of valid) { const day = kstDate(r.t), y = r.ageMin > STALE_MIN ? 1 : 0; tally(staleAll, 'all', day, y); tally(staleHosp, r.hpid, day, y); }
const lag = {
  median: quantile(lagFin, 0.5), p90: quantile(lagFin, 0.9), p99: quantile(lagFin, 0.99),
  negRows: lagFin.filter((x) => x < 0).length, unknownRows: valid.length - lagFin.length,
  stale: ci(staleAll.get('all')),
  staleTop: [...staleHosp].map(([id, d]) => ({ name: H.get(id).name, si: H.get(id).si, ...ci(d) })).sort((a, b) => b.p - a.p).slice(0, 10),
};

// ---------- ① 꽉 찬 비율 (hvec ≤ 0, 입력이 60분 넘게 지난 기록은 '모름'이라 뺌)
const g = { all: new Map(), hour: new Map(), wd: new Map(), week: new Map(), season: new Map(), sido: new Map(), cls: new Map(), si: new Map(), hosp: new Map() };
let known = 0;
const seasonSpan = new Map(); // 계절 → 기록이 있는 첫날·마지막 날 (기록은 시간 순서)
for (const r of valid) {
  if (!Number.isFinite(r.hvec) || r.ageMin > STALE_MIN) continue;
  known++;
  const day = kstDate(r.t), y = isRejectState(r) ? 1 : 0, h = H.get(r.hpid);
  tally(g.all, 'all', day, y); tally(g.hour, kstHour(r.t), day, y); tally(g.wd, new Date(r.t + 9 * 3600e3).getUTCDay(), day, y);
  const se = seasonOf(r.t); tally(g.season, se.key, day, y); seasonSpan.set(se.key, { ...se, from: seasonSpan.get(se.key)?.from ?? day, to: day });
  tally(g.week, weekIndex(r.t), day, y); tally(g.sido, h.sido, day, y); tally(g.cls, h.cls, day, y); tally(g.si, h.si, day, y); tally(g.hosp, r.hpid, day, y);
}
const weekStart = (w) => kstDate(kstDayStart(WEEK0) + w * 7 * 86400e3);
const full = {
  knownRows: known,
  all: ci(g.all.get('all')),
  byHour: [...g.hour].sort((a, b) => a[0] - b[0]).map(([h, d]) => ({ h, ...ci(d) })),
  byWeekday: [1, 2, 3, 4, 5, 6, 0].filter((w) => g.wd.has(w)).map((w) => ({ wd: WD[w], ...ci(g.wd.get(w)) })),
  bySeason: [...g.season].map(([k, d]) => ({ ...seasonSpan.get(k), ...ci(d) })).sort((a, b) => a.order - b.order),
  byWeek: [...g.week].sort((a, b) => a[0] - b[0]).map(([w, d]) => ({ week: w, from: w < 0 ? kstDate(T0) : weekStart(w), ...ci(d) })),
  bySido: [...g.sido].map(([s, d]) => ({ sido: s, ...ci(d) })).sort((a, b) => b.p - a.p),
  byClass: [...g.cls].map(([s, d]) => ({ cls: s, ...ci(d) })).sort((a, b) => b.p - a.p),
  bySiTop: [...g.si].map(([s, d]) => ({ si: s, ...ci(d) })).sort((a, b) => b.p - a.p).slice(0, 10),
  hospTop: [...g.hosp].map(([id, d]) => ({ name: H.get(id).name, si: H.get(id).si, cls: H.get(id).cls, ...ci(d) })).sort((a, b) => b.p - a.p).slice(0, 15),
  hospNever: [...g.hosp.values()].filter((d) => [...d.values()].every((c) => c.k === 0)).length,
  hospCount: g.hosp.size,
};

// ---------- ③ 수용 불가 메시지 (새 메시지 = 첫 수집 날에 이미 걸려 있던 것을 뺀 것)
const MSG_KEY = ['hpid', 'symTypCod', 'symBlkMsgTyp', 'symBlkSttDtm', 'symBlkEndDtm', 'symBlkMsg', 'symOutDspYon'];
const key = (m) => MSG_KEY.map((k) => m[k] ?? '').join('|');
const readDir = (d) => (existsSync(d) ? readdirSync(d).filter((f) => /^\d{4}-\d{2}-\d{2}\.csv$/.test(f)).sort().flatMap((f) => parseCSV(readFileSync(join(d, f), 'utf8'))) : []);
const msgs = readDir(join(dataDir, 'messages')).filter((m) => parseKST(m.collected_at) < cutoff);
const goneAt = new Map(readDir(join(dataDir, 'messages_gone')).filter((m) => parseKST(m.collected_at) < cutoff).map((m) => [key(m), m.last_seen]));
const first = new Map(); for (const m of msgs) { const k = key(m); if (!first.has(k)) first.set(k, m); }
const firstDay = msgs[0]?.collected_at.slice(0, 10);
const weekly = new Map(), kind = {}, dept = new Map(), sev = new Map(), dur = { 응급: [], 중증: [] };
let active = 0, total = 0;
const inc = (m, k) => m.set(k, (m.get(k) ?? 0) + 1);
for (const [k, m] of first) {
  if (m.collected_at.slice(0, 10) === firstDay) continue;
  total++;
  inc(weekly, weekIndex(parseKST(m.collected_at)));
  kind[m.symBlkMsgTyp] = (kind[m.symBlkMsgTyp] ?? 0) + 1;
  if (m.trtPrtCodMag) inc(dept, m.trtPrtCodMag);
  if (m.symBlkMsgTyp === '중증') inc(sev, m.symTypCodMag);
  const end = goneAt.get(k);
  if (end) dur[m.symBlkMsgTyp]?.push((parseKST(end) - parseKST(m.collected_at)) / 3600e3); else active++;
}
const spread = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? { n: s.length, median: quantile(s, 0.5), p25: quantile(s, 0.25), p75: quantile(s, 0.75) } : null; };
const top = (m, n = 10) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n);
const msg = {
  from: msgs.find((m) => m.collected_at.slice(0, 10) !== firstDay)?.collected_at ?? null, newCount: total, stillActive: active, kind,
  weekly: [...weekly].sort((a, b) => a[0] - b[0]).map(([w, n]) => ({ week: w, from: weekStart(w), n })),
  deptTop: top(dept), severeTop: top(sev), hoursToClear: { 중증: spread(dur.중증), 응급: spread(dur.응급) },
};

// ---------- ④ 예측 검증: 앞 기간으로만 통계표 → 뒤 기간의 '20분 뒤 꽉 찼나'로 채점 (나눔 4번)
const forModel = all.filter((r) => Number.isFinite(r.hvec));
let F0 = Infinity, F1 = -Infinity; for (const r of forModel) { if (r.t < F0) F0 = r.t; if (r.t > F1) F1 = r.t; }
const LEAD = 20, TOL = 3 * 60e3, EDGES = [0, 0.05, 0.15, 0.3, 0.5, 0.7, 0.9, 1];
const valid4 = [];
for (const split of [0.5, 0.6, 0.7, 0.8]) {
  const cut = F0 + split * (F1 - F0);
  const model = buildModel(forModel.filter((r) => r.t < cut));
  const ours = makeRejectProb(model), avg = makeAverageOnlyProb(model);
  const series = new Map();
  for (const r of forModel) if (r.t >= cut) { if (!series.has(r.hpid)) series.set(r.hpid, []); series.get(r.hpid).push(r); }
  const perDay = new Map(), cal = EDGES.slice(0, -1).map((lo, i) => ({ lo, hi: EDGES[i + 1], n: 0, p: 0, k: 0 })), miss = { n: 0, k: 0, p: 0 };
  for (const s of series.values()) {
    s.sort((a, b) => a.t - b.t);
    for (let i = 0, j = 0; i < s.length; i++) {
      const now = s[i]; if (now.ageMin > STALE_MIN) continue;
      const target = now.t + LEAD * 60e3; if (j < i + 1) j = i + 1;
      while (j < s.length - 1 && s[j].t < target) j++;
      if (j >= s.length) continue;
      let jj = j; if (jj > i + 1 && Math.abs(s[jj - 1].t - target) <= Math.abs(s[jj].t - target)) jj--;
      if (Math.abs(s[jj].t - target) > TOL) continue;
      const y = isRejectState(s[jj]) ? 1 : 0, hour = kstHour(now.t);
      const po = ours({ hpid: now.hpid, hvec: now.hvec, ageMin: now.ageMin, leadMin: LEAD, hourKST: hour }).p, pn = now.hvec <= 0 ? 1 : 0, pa = avg({ hpid: now.hpid, hourKST: hour }).p;
      const day = kstDate(now.t), d = perDay.get(day) ?? { n: 0, o: 0, nw: 0, a: 0 };
      d.n++; d.o += (po - y) ** 2; d.nw += (pn - y) ** 2; d.a += (pa - y) ** 2; perDay.set(day, d);
      const c = cal.find((c, x) => po >= c.lo && (po < c.hi || x === cal.length - 1)); c.n++; c.p += po; c.k += y;
      if (now.hvec >= 1) { miss.n++; miss.k += y; miss.p += po; }
    }
  }
  const days = [...perDay.values()], S = (f) => days.reduce((a, d) => a + f(d), 0), N = S((d) => d.n);
  if (!N) continue;
  const sims = [];
  for (let b = 0; b < 1000; b++) { let o = 0, nw = 0; for (let i = 0; i < days.length; i++) { const d = days[(rng() * days.length) | 0]; o += d.o; nw += d.nw; } if (nw) sims.push((nw - o) / nw); }
  sims.sort((a, b) => a - b);
  valid4.push({
    split, cutoff: formatKST(cut), testDays: days.length, n: N,
    brier: { ours: S((d) => d.o) / N, nowOnly: S((d) => d.nw) / N, avgOnly: S((d) => d.a) / N },
    gain: { p: (S((d) => d.nw) - S((d) => d.o)) / S((d) => d.nw), lo: sims[Math.floor(0.025 * sims.length)], hi: sims[Math.ceil(0.975 * sims.length) - 1] },
    calib: cal.map((c) => ({ lo: c.lo, hi: c.hi, n: c.n, pred: c.n ? c.p / c.n : null, actual: c.n ? c.k / c.n : null })),
    appSaysOk: miss.n ? { n: miss.n, actual: miss.k / miss.n, pred: miss.p / miss.n } : null,
  });
}

const out = {
  day: today, createdAt: new Date().toISOString(),
  data: { from: formatKST(T0), to: formatKST(T1), days: new Set(valid.map((r) => kstDate(r.t))).size, snapshots: new Set(valid.map((r) => r.t)).size, rows: valid.length, hospitals: new Set(valid.map((r) => r.hpid)).size },
  full, lag, msg, valid: { lead: LEAD, splits: valid4 },
  restrict: restrictStats({ dataDir, cutoff, H, bedRows: valid, rng }),
};
writeFileSync(outFile, JSON.stringify(out));
console.log(`분석: ${out.data.from} ~ ${out.data.to} (${out.data.days}일, ${out.data.rows}줄) → ${outFile} (${((Date.now() - t0) / 1000).toFixed(1)}초)`);
