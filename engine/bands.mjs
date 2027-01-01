// 시간대 4구간과 쉬는 날. 현황판·분석·앱이 함께 쓴다. 공휴일은 우주항공청 2027년 월력요항(2026-06-29) 기준, 해마다 더한다.
export const BANDS = [[0, 6, '심야'], [6, 9, '새벽·아침'], [9, 18, '낮'], [18, 24, '저녁·야간']];
export const HOLIDAYS = new Set(['2026-12-25', '2027-01-01', '2027-02-08', '2027-02-09', '2027-03-01', '2027-05-03', '2027-05-05', '2027-05-13',
  '2027-07-19', '2027-08-16', '2027-09-14', '2027-09-15', '2027-09-16', '2027-10-04', '2027-10-11', '2027-12-27']);
export const bandOf = (hour) => BANDS.findIndex(([a, b]) => hour >= a && hour < b);
export const isOff = (day) => { const w = new Date(day + 'T00:00:00Z').getUTCDay(); return w === 0 || w === 6 || HOLIDAYS.has(day); };
export const bandIndex = (day, hour) => bandOf(hour) * 2 + (isOff(day) ? 1 : 0);   // 0·1 심야 평일/쉬는 날, 2·3 새벽, 4·5 낮, 6·7 저녁
