// 새 API 시험: 병·의원 찾기, 약국, AED를 몇 번만 불러 응답이 오는지 본다 (2026-12-27 결재)
// Actions 탭의 'api-test'에서 사람이 직접 실행한다. 수집(collect)과 따로 돌고, 저장소에 아무것도 저장하지 않는다.
//
// 개인정보·인증키: 결과에는 결과 코드·건수·항목 이름·값이 채워진 비율만 남긴다.
//   응답 값(이름·전화번호 등), 요청 주소, 응답 원문은 어디에도 출력하지 않는다.
//   인증키가 주소에 실리므로 https로만 부르고, 다른 주소로 넘기는 응답은 따라가지 않는다.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseItems, causeOf } from '../collector/collect.mjs';

const BASE = 'https://apis.data.go.kr/B552657/';
export const PII = ['manager', 'managertel']; // AED 관리책임자 이름·연락처: 수집 코드를 만들 때 받는 즉시 버릴 칸
const HOURS = ['dutyTime1s', 'dutyTime1c', 'dutyTime7s', 'dutyTime8s', 'wgs84Lat', 'wgs84Lon'];
export const CASES = [
  { name: '병·의원 목록 (인천, 10건)', path: 'HsptlAsembySearchService/getHsptlMdcncListInfoInqire', params: { Q0: '인천광역시', numOfRows: 10 }, check: HOURS },
  { name: '병·의원 목록 (인천, 1000건 요청)', path: 'HsptlAsembySearchService/getHsptlMdcncListInfoInqire', params: { Q0: '인천광역시', numOfRows: 1000 }, check: HOURS },
  { name: '달빛어린이병원 목록 (경기, 10건)', path: 'HsptlAsembySearchService/getBabyListInfoInqire', params: { Q0: '경기도', numOfRows: 10 }, check: HOURS },
  { name: '약국 목록 (인천, 1000건 요청)', path: 'ErmctInsttInfoInqireService/getParmacyListInfoInqire', params: { Q0: '인천광역시', numOfRows: 1000 }, check: HOURS },
  { name: 'AED 주소로 조회 (서울 종로구, 100건)', path: 'AEDInfoInqireService/getEgytAedManageInfoInqire', params: { Q0: '서울특별시', Q1: '종로구', numOfRows: 100 }, check: ['wgs84Lat', 'wgs84Lon', 'buildPlace', 'monSttTme', 'sunSttTme', 'holSttTme'] },
  { name: 'AED 전체 내려받기 (100건)', path: 'AEDInfoInqireService/getAedFullDown', params: { numOfRows: 100 }, check: ['wgs84Lat', 'wgs84Lon', 'buildPlace', 'monSttTme', 'sunSttTme', 'holSttTme'] },
];

const safe = (s) => String(s ?? '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40); // 코드·항목 이름만 통과

// 응답 원문 → 남겨도 되는 요약(값은 넣지 않는다)
export function summarize(xml, check = []) {
  const r = parseItems(xml);
  const code = safe(r.code ?? xml.match(/<returnReasonCode>([^<]*)</)?.[1]) || '?';
  const fields = [...new Set(r.items.flatMap((o) => Object.keys(o)))].map(safe);
  const filled = {};
  for (const want of check) {
    const f = fields.find((x) => x.toLowerCase() === want.toLowerCase());
    filled[want] = f && r.items.length ? Math.round((100 * r.items.filter((o) => (o[f] ?? '') !== '').length) / r.items.length) : null;
  }
  return { code, total: Number.isFinite(r.total) ? r.total : null, got: r.items.length, fields, filled };
}

export async function runCase(c, key, fetchFn = fetch) {
  const url = new URL(BASE + c.path);
  url.search = new URLSearchParams({ serviceKey: key, pageNo: 1, ...c.params }).toString();
  const t0 = Date.now();
  try {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(30000), redirect: 'error' });
    const xml = await res.text();
    const s = summarize(xml, c.check);
    // 승인 전이거나 키가 안 맞으면 XML 대신 HTTP 401·403만 올 수 있다
    if (s.code === '?' && !res.ok) s.code = `HTTP_${res.status}`;
    return { name: c.name, ms: Date.now() - t0, ...s };
  } catch (e) {
    return { name: c.name, ms: Date.now() - t0, code: safe(causeOf(e)) || 'ERROR', total: null, got: 0, fields: [], filled: {} };
  }
}

export function toMarkdown(rows) {
  const out = ['## API 시험 결과', '', '| 시험 | 결과 코드 | 전체 건수 | 받은 건수 | 걸린 시간(초) |', '| --- | --- | --- | --- | --- |'];
  for (const r of rows) out.push(`| ${r.name} | ${r.code} | ${r.total ?? '-'} | ${r.got} | ${(r.ms / 1000).toFixed(1)} |`);
  for (const r of rows.filter((x) => x.fields.length)) {
    out.push('', `**${r.name}**`, `- 항목 이름: ${r.fields.join(', ')}`);
    out.push(`- 값이 채워진 비율: ${Object.entries(r.filled).map(([k, v]) => `${k} ${v == null ? '없음' : v + '%'}`).join(', ')}`);
  }
  return out.join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const key = process.env.SERVICE_KEY;
  if (!key) { console.error('SERVICE_KEY가 없습니다'); process.exit(1); }
  const rows = [];
  for (const c of CASES) {
    rows.push(await runCase(c, key));
    await new Promise((r) => setTimeout(r, 500));
  }
  const md = toMarkdown(rows);
  console.log(md);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  if (rows.some((r) => r.code !== '00')) process.exitCode = 1; // 하나라도 실패하면 빨간 X
}
