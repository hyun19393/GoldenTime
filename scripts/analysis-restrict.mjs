// 현황판 '분석' 탭 ⑤ 수용 제한 통계 (2026-12-20, v4 P4) — build-analysis.mjs가 부른다
//   ⑤-1 지역·병원별 제한 시간: 수용 제한 메시지(받기 어렵다는 글)가 걸려 있던 시간 비율(병원 × 1시간 칸)
//   ⑤-2 질환별 지역 공백: 27개 항목마다 시도 안에 '가능' 표시 병원이 0곳이던 수집 비율
//   ⑤-3 사유 낱말 분류(추정): 메시지 글에 들어 있는 낱말로 인력·병상·장비 등을 나눔 (정해 둔 낱말 규칙이라 틀릴 수 있음)
//   ⑤-4 표시와 다른 신호: 질환 '불가' 메시지가 걸린 동안 그 항목이 '가능'으로 표시된 비율,
//        응급실 전체 수용곤란 메시지가 걸린 동안 남은 병상이 1개 이상이던 비율
// 데이터는 '어제 24시까지'(cutoff 전)만 쓴다. 95% 구간은 날짜 단위 부트스트랩(engine/analysis.mjs).
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseCSV, readColumns } from '../engine/csv.mjs';
import { parseKST, kstDate } from '../engine/time.mjs';
import { dayBootstrap, tally, quantile } from '../engine/analysis.mjs';
import { STALE_MIN } from '../engine/model.mjs';
import { SEVERE, MSG_TO_SEVERE, normFlag } from '../engine/codes.mjs';
import { scopeOf, isNegative, itemMsgKind } from '../engine/disease.mjs';

const ITEMS = Array.from({ length: 27 }, (_, i) => i + 1);
const MSG_KEY = ['hpid', 'symTypCod', 'symBlkMsgTyp', 'symBlkSttDtm', 'symBlkEndDtm', 'symBlkMsg', 'symOutDspYon'];
const keyOf = (m) => MSG_KEY.map((k) => m[k] ?? '').join('|');
const csvFiles = (d) => (existsSync(d) ? readdirSync(d).filter((f) => /^\d{4}-\d{2}-\d{2}\.csv$/.test(f)).sort() : []);
const readDir = (d) => csvFiles(d).flatMap((f) => parseCSV(readFileSync(join(d, f), 'utf8')));
const itemOf = (code) => Number((MSG_TO_SEVERE[code] ?? '').replace('MKioskTy', '')) || 0;
const ER_ONLY = { items: [], depts: [], wordRe: null }; // scopeOf에서 'er' = 특정 진료과·질환을 말하지 않는 응급실 전체 메시지

// 사유 낱말 (2026-12-20 정함, 2026-12-26 고침: 메시지 300건 직접 분류와 맞춰 봄. 추정). 한 글이 여러 사유에 들 수 있다.
export const REASONS = [
  ['인력', /의료진|(?<!사)전문의|인력|인련|당직|교수|간호사|의사|휴진|학회|휴가|담당의|주치의|마취|스텝|스탭|staff|doctor/i],
  ['병상·과밀', /병상|병실|베드|침상|bed|만실|포화|과밀|중환자실|(?<!N)ICU|입원\s*(이\s*)?불가|여석|격리\s*(실|자리|병상)|full|over/i],
  ['장비·시설', /장비|기기|CT|MRI|점검|고장|기계|모니터|공사|시설|전산|NICU\s*(부재|없)|산모실/i],
  ['수술·처치 중', /(수술|시술|처치|OP|CAG|PCI)\s*(중|예정|진행|으로|로)|수술장|진료\s*중|다수\s*환자|중증\s*환자\s*(진료|처치)|진행\s*중|수술\s*(일정\s*)?지연|^[\s[\]().]*((응급|정규)\s*)?(수술|시술|OP|CAG\s*시술)([\s,·/]+((응급|정규)\s*)?(수술|시술|OP))*[\s.]*$/],
  ['시간·대상 조건', /야간|주말|공휴일|휴일|\d{1,2}:\d{2}|\d+\s*시(?!설)|\d+\s*(AM|PM)|운영\s*시간|소아|영유아|신생아|신환|외래|경증|만\s*가능|외\s*불가|이외|제외|part\s*가능|f\/u|구환|기존\s*환자|본원\s*(환자|진료\s*환자)|추적|환자만/i],
];
export const reasonsOf = (text) => {
  const t = String(text ?? '');
  const hit = REASONS.filter(([, re]) => re.test(t)).map(([k]) => k);
  return hit.length ? hit : ['사유 적지 않음'];
};

export function restrictStats({ dataDir, cutoff, H, bedRows, rng }) {
  const ci = (m) => (m ? dayBootstrap(m, { rng }) : null);
  // ---------- 메시지 → 걸려 있던 구간 [처음 보인 수집 시각, 마지막으로 보인 시각]
  const msgs = readDir(join(dataDir, 'messages')).filter((m) => parseKST(m.collected_at) < cutoff);
  if (!msgs.length) return null;
  const gone = new Map(readDir(join(dataDir, 'messages_gone')).filter((m) => parseKST(m.collected_at) < cutoff).map((m) => [keyOf(m), parseKST(m.last_seen)]));
  const first = new Map();
  for (const m of msgs) { const k = keyOf(m); if (!first.has(k)) first.set(k, m); }
  const T0 = Math.min(...msgs.slice(0, 1).map((m) => parseKST(m.collected_at)));
  const iv = []; // { hpid, s, e, m, er, item, kind }
  for (const [k, m] of first) {
    if (!H.has(m.hpid)) continue;
    const s = parseKST(m.collected_at), e = Math.min(gone.get(k) ?? cutoff, cutoff);
    if (!(e > s)) continue;
    const mm = { c: m.symTypCod, d: m.trtPrtCodMag, t: m.symBlkMsg };
    const er = m.symTypCod === 'Y000' && scopeOf(mm, ER_ONLY) === 'er' && isNegative(m.symBlkMsg);
    const item = m.symTypCod !== 'Y000' ? itemOf(m.symTypCod) : 0;
    const kind = item ? itemMsgKind(m.symBlkMsg) : null;
    // 제한 메시지 = 받기 어렵다는 낱말이 있는 글(isNegative) 또는 질환 항목의 불가·부족 글. '문의 후 이송' 같은 안내만 있는 글은 빼고 센다
    iv.push({ hpid: m.hpid, s, e, m, er, item, kind, lim: isNegative(m.symBlkMsg) || !!kind });
  }
  const byH = new Map();
  for (const x of iv) { if (!byH.has(x.hpid)) byH.set(x.hpid, []); byH.get(x.hpid).push(x); }

  // ---------- ⑤-1 제한 시간 (병원 × 1시간 칸, 칸 시작 시각에 걸려 있던 메시지가 있으면 1)
  const HOUR = 3600e3, b0 = Math.ceil(T0 / HOUR) * HOUR;
  const g = { all: new Map(), sido: new Map(), cls: new Map(), si: new Map(), hosp: new Map() };
  const gEr = { all: new Map(), sido: new Map(), hosp: new Map() };
  const sumN = new Map(), hours = new Map(); // 병원별 1시간 칸마다 걸려 있던 제한 메시지 수의 합 (평균 = 합 ÷ 칸 수)
  for (const [hpid, h] of H) {
    const list = byH.get(hpid) ?? [];
    let tot = 0, nb = 0;
    for (let b = b0; b < cutoff; b += HOUR) {
      const day = kstDate(b);
      let any = 0, er = 0, c = 0;
      for (const x of list) if (x.lim && x.s <= b && b < x.e) { any = 1; c++; if (x.er) er = 1; }
      tot += c; nb++;
      tally(g.all, 'all', day, any); tally(g.sido, h.sido, day, any); tally(g.cls, h.cls, day, any); tally(g.si, h.si, day, any); tally(g.hosp, hpid, day, any);
      tally(gEr.all, 'all', day, er); tally(gEr.sido, h.sido, day, er); tally(gEr.hosp, hpid, day, er);
    }
    sumN.set(hpid, tot); hours.set(hpid, nb);
  }
  const avgN = (ids) => { let t = 0, n = 0; for (const id of ids) { t += sumN.get(id) ?? 0; n += hours.get(id) ?? 0; } return n ? t / n : 0; };
  const idsBy = (key, val) => [...H].filter(([, h]) => h[key] === val).map(([id]) => id);
  const nH = (key, val) => [...H.values()].filter((h) => h[key] === val).length;
  const firstDay = msgs[0].collected_at.slice(0, 10);
  const newBySido = new Map();
  for (const x of iv) if (x.lim && x.m.collected_at.slice(0, 10) !== firstDay) newBySido.set(H.get(x.hpid).sido, (newBySido.get(H.get(x.hpid).sido) ?? 0) + 1);
  const weeks = (cutoff - Date.parse(`${firstDay}T00:00:00+09:00`) - 86400e3) / (7 * 86400e3);
  const time = {
    hourFrom: new Date(b0).toISOString(),
    all: ci(g.all.get('all')), erAll: ci(gEr.all.get('all')),
    bySido: [...g.sido].map(([s, d]) => ({ sido: s, hosp: nH('sido', s), ...ci(d), avgN: avgN(idsBy('sido', s)), er: ci(gEr.sido.get(s)), newPerErWeek: (newBySido.get(s) ?? 0) / nH('sido', s) / weeks })).sort((a, b) => b.p - a.p),
    byClass: [...g.cls].map(([s, d]) => ({ cls: s, hosp: nH('cls', s), ...ci(d), avgN: avgN(idsBy('cls', s)) })).sort((a, b) => b.p - a.p),
    bySiTop: [...g.si].map(([s, d]) => ({ si: s, hosp: nH('si', s), ...ci(d), avgN: avgN(idsBy('si', s)) })).sort((a, b) => b.p - a.p || b.avgN - a.avgN).slice(0, 10),
    hospTop: [...g.hosp].map(([id, d]) => ({ name: H.get(id).name, si: H.get(id).si, cls: H.get(id).cls, ...ci(d), avgN: avgN([id]), er: ci(gEr.hosp.get(id))?.p ?? 0 })).sort((a, b) => b.p - a.p || b.avgN - a.avgN).slice(0, 15),
    allAvgN: avgN([...H.keys()]),
    hospNever: [...g.hosp.values()].filter((d) => [...d.values()].every((c) => c.k === 0)).length,
    weeks,
  };

  // ---------- ⑤-2 지역 공백 + ⑤-4(가) 질환 메시지와 표시 — 중증질환 표시 파일을 하루씩 읽는다
  const sidoN = new Map(); for (const h of H.values()) sidoN.set(h.sido, (sidoN.get(h.sido) ?? 0) + 1);
  const gap = new Map(), cnt = new Map(); // `${item}|${sido}` → tally / 개수 목록
  const siOf = new Map(); for (const h of H.values()) if (!siOf.has(h.si)) siOf.set(h.si, h.sido);
  const siZero = new Map(); // `${item}|${si}` → { k: 0곳이던 수집 수, n } (시군구는 구간 없이 비율만)
  const flagAll = { Y: 0, N: 0, '-': 0 }, flagNo = { Y: 0, N: 0, '-': 0 };
  const confAll = new Map(), confNo = new Map();
  let snaps = 0, skipped = 0, sevFrom = null, sevTo = null;
  const cols = ['collected_at', 'hpid', ...ITEMS.map((n) => `MKioskTy${n}`)];
  const flush = (t, per) => {
    if (t == null) return;
    snaps++;
    const day = kstDate(t);
    for (const [sido, total] of sidoN) {
      const p = per.get(sido);
      if (!p || p.n < total * 0.5) { skipped++; continue; } // 그 시도 기록이 절반 넘게 빠진 수집(일부 실패)은 뺀다
      for (const n of ITEMS) {
        const k = `${n}|${sido}`, c = p.y[n - 1];
        tally(gap, k, day, c === 0 ? 1 : 0);
        if (!cnt.has(k)) cnt.set(k, []);
        cnt.get(k).push(c);
      }
      for (const [si, ys] of p.si) for (const n of ITEMS) {
        const k = `${n}|${si}`, z = siZero.get(k) ?? { k: 0, n: 0 };
        z.n++; if (ys[n - 1] === 0) z.k++; siZero.set(k, z);
      }
    }
  };
  for (const f of csvFiles(join(dataDir, 'severe'))) {
    const rows = readColumns(readFileSync(join(dataDir, 'severe', f), 'utf8'), cols);
    let cur = null, curT = null, per = new Map();
    for (const r of rows) {
      if (r.collected_at !== cur) {
        flush(curT, per);
        cur = r.collected_at; curT = parseKST(cur); per = new Map();
        if (curT < cutoff) { sevFrom ??= cur; sevTo = cur; }
      }
      if (!(curT < cutoff)) continue;
      const h = H.get(r.hpid);
      if (!h) continue;
      let p = per.get(h.sido); if (!p) per.set(h.sido, (p = { n: 0, y: new Array(27).fill(0), si: new Map() }));
      p.n++;
      let ys = p.si.get(h.si); if (!ys) p.si.set(h.si, (ys = new Array(27).fill(0)));
      for (const n of ITEMS) if (normFlag(r[`MKioskTy${n}`]) === 'Y') { p.y[n - 1]++; ys[n - 1]++; }
      const list = byH.get(r.hpid);
      if (!list) continue;
      for (const x of list) {
        if (!x.item || x.item > 27 || !(x.s <= curT && curT < x.e)) continue;
        const v = normFlag(r[`MKioskTy${x.item}`]), fl = v === 'Y' || v === 'N' ? v : '-';
        const day = kstDate(curT);
        flagAll[fl]++; tally(confAll, 'all', day, fl === 'Y' ? 1 : 0);
        if (x.kind === 'no') { flagNo[fl]++; tally(confNo, 'all', day, fl === 'Y' ? 1 : 0); }
      }
    }
    if (curT != null && curT < cutoff) flush(curT, per);
  }
  const gaps = ITEMS.map((n) => ({
    n, label: SEVERE[`MKioskTy${n}`],
    sido: [...sidoN.keys()].map((s) => {
      const k = `${n}|${s}`, c = [...(cnt.get(k) ?? [])].sort((a, b) => a - b);
      return { sido: s, hosp: sidoN.get(s), ...ci(gap.get(k)), median: quantile(c, 0.5), min: c[0] ?? null, max: c[c.length - 1] ?? null };
    }),
    // 응급실이 있는 시군구 중, 수집의 절반 넘게 '가능' 표시 병원이 0곳이던 곳 (그 시군구 안 병원만 센다 — 옆 시군구로 가면 되는지는 따지지 않음)
    siMostlyZero: [...siOf].filter(([si]) => (siZero.get(`${n}|${si}`)?.n ?? 0) > 0)
      .map(([si, sido]) => ({ si, sido, z: siZero.get(`${n}|${si}`) }))
      .filter((x) => x.z.k / x.z.n > 0.5).map((x) => ({ si: x.si, sido: x.sido, p: x.z.k / x.z.n })),
    siTotal: [...siOf.keys()].filter((si) => (siZero.get(`${n}|${si}`)?.n ?? 0) > 0).length,
  }));

  // ---------- ⑤-3 사유 낱말 분류 (서로 다른 메시지 전부, 날짜 = 처음 보인 날)
  const rs = new Map(), rsCount = new Map();
  let nMsg = 0;
  for (const x of iv) {
    nMsg++;
    const day = x.m.collected_at.slice(0, 10), hit = new Set(reasonsOf(x.m.symBlkMsg));
    for (const k of [...REASONS.map(([k]) => k), '사유 적지 않음']) tally(rs, k, day, hit.has(k) ? 1 : 0);
    for (const k of hit) rsCount.set(k, (rsCount.get(k) ?? 0) + 1);
  }
  const reasons = { n: nMsg, list: [...REASONS.map(([k]) => k), '사유 적지 않음'].map((k) => ({ k, count: rsCount.get(k) ?? 0, ...ci(rs.get(k)) })) };

  // ---------- ⑤-4(나) 응급실 전체 수용곤란 메시지가 걸린 동안 남은 병상 1개 이상
  const bedEr = new Map();
  for (const r of bedRows) {
    if (!Number.isFinite(r.hvec) || r.ageMin > STALE_MIN) continue;
    const list = byH.get(r.hpid);
    if (!list || !list.some((x) => x.er && x.s <= r.t && r.t < x.e)) continue;
    tally(bedEr, 'all', kstDate(r.t), r.hvec >= 1 ? 1 : 0);
  }

  return {
    from: new Date(T0).toISOString(), severe: { from: sevFrom, to: sevTo, snaps, skipped },
    time, gaps, reasons,
    conflict: { itemNo: { ...ci(confNo.get('all')), flag: flagNo }, itemAll: { ...ci(confAll.get('all')), flag: flagAll }, erBeds: ci(bedEr.get('all')) },
  };
}
