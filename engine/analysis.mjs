// 현황판 '분석' 탭에 쓰는 작은 통계 도구 (2026-12-14)
// 신뢰구간: 같은 병원의 10분 간격 기록은 서로 닮아 있어 기록 하나하나를 독립으로 보면 구간이 너무 좁게 나온다.
//   그래서 '날짜' 단위로 다시 뽑는 부트스트랩(날짜를 중복 허용으로 같은 수만큼 뽑아 비율을 다시 계산, B번)으로 95% 구간을 낸다.

// 고정 난수 (같은 데이터면 같은 결과가 나오게)
export function makeRng(seed = 20261214) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

// perDay: Map(날짜 → { k: 해당 건수, n: 전체 건수 }) → { p: 비율, lo, hi: 95% 구간, n, days }
export function dayBootstrap(perDay, { B = 1000, rng = makeRng() } = {}) {
  const days = [...perDay.values()];
  let K = 0, N = 0;
  for (const d of days) { K += d.k; N += d.n; }
  if (!N) return null;
  const sims = [];
  for (let b = 0; b < B; b++) {
    let k = 0, n = 0;
    for (let i = 0; i < days.length; i++) { const d = days[(rng() * days.length) | 0]; k += d.k; n += d.n; }
    if (n) sims.push(k / n);
  }
  sims.sort((a, b) => a - b);
  return { p: K / N, lo: sims[Math.floor(0.025 * sims.length)], hi: sims[Math.ceil(0.975 * sims.length) - 1], n: N, days: days.length };
}

// 묶음(g)·날짜(day)별로 건수를 센다. y = 1(해당) 또는 0
export function tally(map, g, day, y) {
  if (!map.has(g)) map.set(g, new Map());
  const d = map.get(g);
  const c = d.get(day) ?? { k: 0, n: 0 };
  c.k += y; c.n++;
  d.set(day, c);
}

// 정렬된 배열의 분위수 (가장 가까운 순위)
export const quantile = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : null);

// 한국 시간 하루의 시작(ms). day = 'YYYY-MM-DD'
export const kstDayStart = (day) => Date.parse(`${day}T00:00:00+09:00`);

// 주 번호: WEEK0(월요일 0시, 한국 시간)부터 몇 번째 주인가
export const WEEK0 = '2026-10-26';
export const weekIndex = (t) => Math.floor((t - kstDayStart(WEEK0)) / (7 * 86400e3));

// 계절 (기상청 기준: 봄 3~5월, 여름 6~8월, 가을 9~11월, 겨울 12~2월). 겨울은 12월이 속한 해로 묶는다(2027년 1월 → 2026년 겨울)
export const SEASONS = ['봄', '여름', '가을', '겨울'];
export function seasonOf(t) {
  const d = new Date(t + 9 * 3600e3), m = d.getUTCMonth() + 1, y = d.getUTCFullYear();
  const s = m >= 3 && m <= 5 ? 0 : m >= 6 && m <= 8 ? 1 : m >= 9 && m <= 11 ? 2 : 3;
  const year = s === 3 && m <= 2 ? y - 1 : y;
  return { key: `${year}-${s}`, year, name: SEASONS[s], order: year * 4 + s };
}
