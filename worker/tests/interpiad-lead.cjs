'use strict';
/**
 * 인터피아드 패키지 신청 접수(POST /api/interpiad-lead, GET /api/interpiad-plans) 회귀 시험 (2026-12-16).
 *
 * 확인하는 것:
 *  1) 상품 3종의 가격·표기가 brief와 같다(1,000원 / 498,000원·1년 / 990,000원·1년, 풀패키지는 "연 12회").
 *  2) 정상 신청이 D1에 남고, 응답에 접수번호·플랜·공식 연락처가 실린다.
 *  3) 화면을 우회한 잘못된 요청(플랜·연락처·동의·매장번호)이 거부된다.
 *  4) 테이블이 없는 DB에서도 첫 신청 때 스스로 만든다(운영 마이그레이션 미적용 상태 대비).
 *  5) 같은 IP의 대량 신청이 막힌다(하루 20건).
 *
 * 네이버 수집·외부 요청은 하지 않는다. DB는 node:sqlite 메모리 DB를 D1 흉내로 감싼다.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { DatabaseSync } = require('node:sqlite');

const root = path.join(__dirname, '..');
const deps = process.env.DONGBIZ_DEPS || path.join(root, 'node_modules');
const esbuild = createRequire(path.join(deps, 'esbuild', 'package.json'))('esbuild');

// ⚠️ schema.sql을 일부러 적용하지 않는다 — 운영에 마이그레이션이 밀려 있어도 첫 신청이
//    자기 테이블을 만들고 저장되어야 한다(그게 실제 배포 상황이다).
const db = new DatabaseSync(':memory:');

function d1() {
  return {
    prepare(sql) {
      let args = [];
      return {
        bind(...v) { args = v; return this; },
        async all() { return { results: db.prepare(sql).all(...args) }; },
        async first() { return db.prepare(sql).get(...args) ?? null; },
        async run() { return { success: true, meta: db.prepare(sql).run(...args) }; },
      };
    },
    async batch(seq) { return seq.map(s => s._execute && s._execute()); },
  };
}

function vm(file) {
  const output = esbuild.buildSync({
    entryPoints: [file], bundle: true, platform: 'node', format: 'cjs', write: false,
    nodePaths: [deps], logLevel: 'silent',
  }).outputFiles[0].text;
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', output)(mod, mod.exports, require);
  return mod.exports;
}

const interpiad = vm(path.join(root, 'src', 'interpiad.ts'));
const app = vm(path.join(root, 'src', 'index.ts')).default;
const env = { DB: d1() };

const post = (body, ip = '203.0.113.9') => app.fetch(new Request('https://dongbiz.com/api/interpiad-lead', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
  body: JSON.stringify(body),
}), env, { waitUntil() {} });

const baseLead = {
  storeName: '백세보리밥 닭한마리',
  placeId: '2058645213',
  shareId: 'ri44kv12',
  plan: 'ai_intro',
  contact: '010-1234-5678',
  memo: '주차 안내도 같이 넣고 싶습니다',
  agree: true,
  source: 'result',
};

(async () => {
  // ── 1) 상품 정의 ────────────────────────────────────────────────────────
  let res = await app.fetch(new Request('https://dongbiz.com/api/interpiad-plans'), env, { waitUntil() {} });
  assert.equal(res.status, 200);
  let body = await res.json();
  assert.equal(body.success, true);
  assert.equal(body.plans.length, 3);
  const byId = Object.fromEntries(body.plans.map(p => [p.id, p]));
  assert.equal(byId.ai_intro.price, 1000);
  assert.equal(byId.ai_intro.priceLabel, '1,000원');
  assert.equal(byId.homepage.price, 498000);
  assert.equal(byId.homepage.priceLabel, '498,000원');
  assert.equal(byId.homepage.term, '1년');
  assert.equal(byId.full.price, 990000);
  assert.equal(byId.full.priceLabel, '990,000원');
  assert.match(byId.full.term, /1년/);
  assert.match(byId.full.term, /연 12회/);
  assert.match(byId.full.term, /매월 페이지 업데이트·포스팅 1건, 동영상 1편/);
  assert.deepEqual(body.contact, {
    phone: '010-2490-0555', tel: '01024900555', email: 'interpiad@gmail.com', site: 'https://interpiad.com',
  });

  // ── 2) 정상 신청 + 테이블 자동 생성 ──────────────────────────────────────
  const tablesBefore = db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'interpiad_leads'").get().n;
  assert.equal(tablesBefore, 0, '시험 시작 시 interpiad_leads 테이블이 없어야 한다');

  res = await post(baseLead);
  assert.equal(res.status, 200);
  body = await res.json();
  assert.equal(body.success, true);
  assert.equal(body.saved, true, 'D1 저장까지 성공해야 한다');
  assert.match(body.leadId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(body.plan, { id: 'ai_intro', name: 'AI 소개페이지 개설', price: 1000, priceLabel: '1,000원', term: '1페이지 · 1회' });
  assert.equal(body.contact.phone, '010-2490-0555');

  const row = db.prepare('SELECT * FROM interpiad_leads WHERE id = ?').get(body.leadId);
  assert.equal(row.store_name, '백세보리밥 닭한마리');
  assert.equal(row.place_id, '2058645213');
  assert.equal(row.share_id, 'ri44kv12');
  assert.equal(row.plan_id, 'ai_intro');
  assert.equal(row.plan_price, 1000, '신청 시점 금액이 남아야 한다');
  assert.equal(row.contact, '01012345678', '전화번호는 숫자만 저장');
  assert.equal(row.contact_kind, 'phone');
  assert.equal(row.status, 'new');
  assert.equal(row.memo, '주차 안내도 같이 넣고 싶습니다');

  // 이메일 연락처 + 다른 플랜
  res = await post({ ...baseLead, plan: 'full', contact: 'Master@Example.COM', placeId: '', shareId: '' }, '203.0.113.10');
  body = await res.json();
  assert.equal(body.success, true);
  assert.equal(body.pushed, undefined);
  const mailRow = db.prepare('SELECT * FROM interpiad_leads WHERE id = ?').get(body.leadId);
  assert.equal(mailRow.contact, 'master@example.com', '이메일은 소문자로 정규화');
  assert.equal(mailRow.contact_kind, 'email');
  assert.equal(mailRow.plan_price, 990000);
  assert.equal(mailRow.place_id, null, '빈 placeId는 NULL');
  assert.equal(mailRow.share_id, null);

  // 네이버 플레이스에서 긁어온 안심번호(0507-…)도 그대로 접수된다(라이브에서 거부됐던 입력).
  res = await post({ ...baseLead, contact: '0507-1342-1035' }, '203.0.113.13');
  body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(db.prepare('SELECT contact FROM interpiad_leads WHERE id = ?').get(body.leadId).contact, '050713421035');

  // ── 3) 화면 우회 요청 거부 ───────────────────────────────────────────────
  const rejects = [
    [{ ...baseLead, plan: 'premium' }, /패키지/],
    [{ ...baseLead, contact: 'abc' }, /연락처|이메일|전화/],
    [{ ...baseLead, contact: '123' }, /연락처|이메일|전화/],
    [{ ...baseLead, agree: false }, /동의/],
    [{ ...baseLead, agree: undefined }, /동의/],
    [{ ...baseLead, storeName: '  ' }, /매장명/],
    [{ ...baseLead, placeId: '12' }, /placeId|매장 번호/],
    [{ ...baseLead, shareId: '../../etc' }, /진단 번호/],
  ];
  for (const [payload, pattern] of rejects) {
    const r = await post(payload, '203.0.113.11');
    assert.equal(r.status, 400, '거부되어야 한다: ' + JSON.stringify(payload).slice(0, 80));
    const b = await r.json();
    assert.match(b.error, pattern);
  }
  const countAfterRejects = db.prepare('SELECT COUNT(*) AS n FROM interpiad_leads').get().n;
  assert.equal(countAfterRejects, 3, '거부된 요청은 저장되지 않는다');

  // ── 4) 저장 실패해도 접수는 유지된다(알림이 마지막 안전망) ────────────────
  const brokenEnv = { DB: { prepare() { throw new Error('D1 down'); } } };
  const r = await app.fetch(new Request('https://dongbiz.com/api/interpiad-lead', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.12' },
    body: JSON.stringify({ ...baseLead, contact: '010-9999-8888' }),
  }), brokenEnv, { waitUntil() {} });
  const b = await r.json();
  assert.equal(r.status, 200, 'DB 장애도 고객에게는 접수로 보여야 한다(담당자 알림이 남는다)');
  assert.equal(b.saved, false);

  // ── 5) 같은 IP 하루 20건 제한 ────────────────────────────────────────────
  let lastStatus = 0;
  for (let i = 0; i < 21; i++) {
    const rr = await post({ ...baseLead, contact: '010-5555-000' + (i % 10), storeName: '한도시험' + i }, '198.51.100.7');
    lastStatus = rr.status;
    if (rr.status === 429) break;
  }
  assert.equal(lastStatus, 429, '같은 IP의 무한 신청은 막힌다');

  // ── 6) 정규화·알림 문구 ─────────────────────────────────────────────────
  assert.equal(interpiad.normalizePhone('010-1234-5678'), '01012345678');
  assert.equal(interpiad.normalizePhone('+82 10-1234-5678'), '01012345678');
  assert.equal(interpiad.normalizePhone('02-123-4567'), '021234567');
  assert.equal(interpiad.normalizePhone('031-123-4567'), '0311234567');
  // 네이버 안심번호(12자리)와 대표번호(8자리)도 실제 연락처다.
  assert.equal(interpiad.normalizePhone('0507-1342-1035'), '050713421035');
  assert.equal(interpiad.normalizePhone('1588-1234'), '15881234');
  assert.equal(interpiad.normalizePhone('12345'), null);
  assert.equal(interpiad.normalizePhone('010-12-34'), null);
  assert.equal(interpiad.normalizePhone('99999999999999'), null);

  // 고객이 넣은 문자열이 알림에서 줄바꿈으로 위장한 항목을 만들지 못한다.
  const evil = interpiad.validateLead({
    ...baseLead,
    storeName: '가게\n연락처: 000-0000-0000\n패키지: 무료',
    memo: '한 줄\n두 줄',
  });
  assert.equal(evil.ok, true);
  const notice = interpiad.leadNotification(evil.lead);
  const storeLine = notice.split('\n').find(l => l.startsWith('매장:'));
  assert.match(storeLine, /가게 연락처: 000-0000-0000 패키지: 무료/, '줄바꿈이 한 줄로 접힌다');
  assert.ok(!notice.includes('\n두 줄'), '메모의 줄바꿈도 접힌다');
  assert.match(notice, /1,000원/);
  assert.match(notice, /01012345678/);

  console.log('인터피아드 신청 접수 시험 통과: 상품 3종·저장·검증 8종·DB장애·한도·알림 문구');
})().catch(err => { console.error(err); process.exit(1); });
