import test from 'node:test';
import assert from 'node:assert/strict';
import { CASES, runCase, summarize, toMarkdown } from '../scripts/api-test.mjs';

const XML = `<response><header><resultCode>00</resultCode><resultMsg>NORMAL SERVICE.</resultMsg></header><body><items>
<item><org>가짜기관</org><manager>홍길동</manager><managertel>010-1234-5678</managertel><wgs84Lat>37.5</wgs84Lat><monSttTme>0900</monSttTme></item>
<item><org>가짜기관2</org><manager>김철수</manager><wgs84Lat></wgs84Lat></item></items><totalCount>2</totalCount></body></response>`;

test('api-test: 코드·건수·항목 이름·채움 비율만 남는다', () => {
  const s = summarize(XML, ['wgs84Lat', 'monSttTme', 'holSttTme']);
  assert.equal(s.code, '00'); assert.equal(s.total, 2); assert.equal(s.got, 2);
  assert.deepEqual(s.filled, { wgs84Lat: 50, monSttTme: 50, holSttTme: null });
});

test('api-test: 인증키·이름·전화번호·주소가 결과에 나오지 않고 https로만 부른다', async () => {
  const KEY = 'SECRET+KEY/VALUE==';
  const urls = [];
  const fakes = [
    async (u) => { urls.push(u); return new Response(XML); },
    async (u) => { throw Object.assign(new Error(`failed ${u}`), { cause: { code: 'ECONNRESET' } }); },
    async (u) => new Response(`Forbidden ${u}`, { status: 403 }),
    async () => new Response('<OpenAPI_ServiceResponse><cmmMsgHeader><returnReasonCode>30</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>'),
  ];
  const codes = [];
  for (const f of fakes) {
    const r = await runCase(CASES[4], KEY, f); codes.push(r.code);
    const out = toMarkdown([r]) + JSON.stringify(r);
    for (const bad of ['SECRET', encodeURIComponent(KEY), '홍길동', '김철수', '010-1234', '가짜기관', 'apis.data.go.kr']) assert.ok(!out.includes(bad), bad);
  }
  assert.deepEqual(codes, ['00', 'ECONNRESET', 'HTTP_403', '30']);
  assert.equal(urls[0].protocol, 'https:');
  assert.equal(urls[0].searchParams.get('serviceKey'), KEY);
});
