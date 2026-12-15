'use strict';
/**
 * 사람 vs AI 판별 · AI 조회 텔레그램 알림 회귀 시험 (2026-12-14).
 *
 * 확인하는 것:
 *  1) isAiRequest — 사람(브라우저 fetch·주소창·인앱 브라우저)은 사람으로, 자동화 UA·빈 UA·
 *     ?source=ai 는 AI로 판별된다(사람 오탐이 없어야 한다).
 *  2) /api/ai/rank?place_id=… → 알림 1건. 같은 조회를 10분 안에 limit만 바꿔 다시 불러도 1건(중복 방지).
 *  3) place_id 없는 순위 조회, /api/ai/keywords(목록), 404(공개 전), /api/ai/place?place_id= 는 알림 없음.
 *  4) /api/ai/place?query=상호 → 알림 1건.
 *
 * 텔레그램 실제 호출은 globalThis.fetch 를 가로채 기록만 한다(네트워크 없음).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { DatabaseSync } = require('node:sqlite');
const root = path.join(__dirname, '..');
const deps = process.env.DONGBIZ_DEPS || path.join(root, 'node_modules');
const { buildSync } = createRequire(path.join(deps, 'esbuild', 'package.json'))('esbuild');

const source = path.join(root, 'src', 'index.ts');
const db = new DatabaseSync(':memory:');
db.exec(fs.readFileSync(path.join(root, 'schema.sql'), 'utf8'));
for (const file of ['0003_edge_cache.sql', '0004_read_budget_indexes.sql']) {
  db.exec(fs.readFileSync(path.join(root, 'migrations', file), 'utf8'));
}
db.exec('ALTER TABLE rank_snapshots ADD COLUMN sort_mode TEXT; ALTER TABLE rank_snapshots ADD COLUMN is_ad INTEGER');

const KW = '안산 닭한마리 맛집';
const MY_PLACE = '2058645213';
const PREV = '2026-12-08 02:30:18';
const LAST = '2026-12-12 20:00:43';
const insert = db.prepare(`INSERT INTO rank_snapshots
  (id, keyword, place_id, place_name, rank, visitor_reviews, blog_reviews, vote_count, photo_count, review_score, source, sort_mode, is_ad, collected_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
let seq = 0;
function snap(keyword, at, placeId, name, rank) {
  insert.run('s-' + (++seq), keyword, placeId, name, rank, rank * 100, rank * 10, 3, 5, 4.5, 'cron', 'popular', 0, at);
}
for (let i = 1; i <= 20; i++) { if (i === 12) continue; snap(KW, LAST, String(5000 + i), '최신가게' + i, i); }
for (let i = 1; i <= 8; i++) snap(KW, PREV, String(5000 + i), '직전가게' + i, i);
snap(KW, PREV, MY_PLACE, '백세보리밥 닭한마리', 14);
snap(KW, LAST, MY_PLACE, '백세보리밥 닭한마리', 12);
snap('한번만', LAST, '9000001', '일회가게', 1); // 관측 1회 → 공개 전(404)
db.prepare('INSERT INTO places(id,name,category,road_address) VALUES(?,?,?,?)')
  .run(MY_PLACE, '백세보리밥 닭한마리', '한식,닭한마리', '경기 안산시 상록구 사동 1234');
db.prepare('INSERT INTO places(id,name,category,road_address) VALUES(?,?,?,?)')
  .run('5001', '동명닭집 선부본점', '한식', '경기 안산시 단원구 선부동 1');
db.exec(fs.readFileSync(path.join(root, 'migrations', '0005_rank_public_summary.sql'), 'utf8'));
db.exec(fs.readFileSync(path.join(root, 'migrations', '0006_rank_public_latest_source.sql'), 'utf8'));

function d1() {
  return {
    prepare(sql) {
      let args = [];
      const q = () => db.prepare(sql);
      return {
        bind(...v) { args = v; return this; },
        async all() { return { results: q().all(...args) }; },
        async first() { return q().get(...args) ?? null; },
        async run() { return { success: true, meta: q().run(...args) }; },
      };
    },
    async batch(stmts) { return stmts.map(s => s._execute?.() ?? null); },
  };
}
function vm(file, text) {
  const output = buildSync({
    stdin: { contents: text, resolveDir: path.dirname(file), loader: 'ts', sourcefile: file },
    bundle: true, platform: 'node', format: 'cjs', write: false, nodePaths: [deps],
  }).outputFiles[0].text;
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', output)(mod, mod.exports, require);
  return mod.exports;
}
const mod = vm(source, fs.readFileSync(source, 'utf8'));
const app = mod.default;

const env = { DB: d1(), ADMIN_USER: 'test', ADMIN_PASS: 'test', TELEGRAM_BOT_TOKEN: 'test-token', TELEGRAM_CHAT_ID: '1234' };

// 텔레그램 호출 가로채기 (notify 는 globalThis.fetch 를 쓴다)
const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const href = String(url);
  if (href.includes('api.telegram.org')) {
    sent.push(JSON.parse(init.body).text);
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }
  throw new Error('테스트에서 예상치 못한 외부 요청: ' + href);
};

async function get(url, headers = {}) {
  const pending = [];
  const res = await app.fetch(new Request('https://dongbiz.com' + url, { headers }), env, {
    waitUntil(p) { pending.push(p); },
    passThroughOnException() {},
  });
  await Promise.all(pending); // notifyAiLookup 이 waitUntil 로 넘긴 알림까지 기다린다
  return res;
}

// 가짜 요청 컨텍스트 — isAiRequest 는 c.req.url / c.req.header 만 쓴다.
function ctx(url, headers = {}) {
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return { req: { url: 'https://dongbiz.com' + url, header: (name) => h[String(name).toLowerCase()] } };
}
const CHROME = 'Mozilla/5.0 (Linux; Android 14; SM-F956N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

(async () => {
  // ── 1) 사람 vs AI 판별 ────────────────────────────────────────────────────
  const human = [
    ['브라우저 fetch(같은 사이트 Referer, Accept */*)', ctx('/api/gap?placeId=1&keyword=x', { 'user-agent': CHROME, referer: 'https://dongbiz.com/', accept: '*/*', 'sec-fetch-site': 'same-origin' })],
    ['주소창 이동(Referer 없음, Accept text/html)', ctx('/api/gap?placeId=1&keyword=x', { 'user-agent': CHROME, accept: 'text/html,application/xhtml+xml' })],
    ['카카오톡 인앱 브라우저(Sec-Fetch 없음, Referer 있음)', ctx('/api/gap?placeId=1&keyword=x', { 'user-agent': CHROME + ' KAKAOTALK 10.4.3', referer: 'https://dongbiz.com/', accept: '*/*' })],
    ['PC 크롬 브라우저', ctx('/api/gap?placeId=1&keyword=x', { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'sec-fetch-site': 'same-origin' })],
  ];
  for (const [label, c] of human) assert.equal(mod.isAiRequest(c), false, '사람이어야 함: ' + label);

  const ai = [
    ['curl', ctx('/api/gap?placeId=1&keyword=x', { 'user-agent': 'curl/8.5.0' })],
    ['빈 UA', ctx('/api/gap?placeId=1&keyword=x', {})],
    ['python-requests', ctx('/api/gap?placeId=1&keyword=x', { 'user-agent': 'python-requests/2.31.0' })],
    ['ChatGPT-User', ctx('/api/gap?placeId=1&keyword=x', { 'user-agent': 'Mozilla/5.0 ChatGPT-User/1.0', accept: '*/*' })],
    ['GPTBot', ctx('/api/gap?placeId=1&keyword=x', { 'user-agent': 'Mozilla/5.0 (compatible; GPTBot/1.1)' })],
    ['Claude(anthropic)', ctx('/api/gap?placeId=1&keyword=x', { 'user-agent': 'anthropic-ai/1.0' })],
    ['axios', ctx('/api/gap?placeId=1&keyword=x', { 'user-agent': 'axios/1.7.2' })],
    ['헤드리스 크롬', ctx('/api/gap?placeId=1&keyword=x', { 'user-agent': 'Mozilla/5.0 HeadlessChrome/131.0.0.0', accept: '*/*' })],
    ['?source=ai (브라우저 UA라도)', ctx('/api/gap?placeId=1&keyword=x&source=ai', { 'user-agent': CHROME, referer: 'https://dongbiz.com/' })],
    ['?client=ai', ctx('/api/gap?placeId=1&keyword=x&client=ai', { 'user-agent': CHROME })],
  ];
  for (const [label, c] of ai) assert.equal(mod.isAiRequest(c), true, 'AI여야 함: ' + label);

  // ── 2) /api/ai/rank?place_id → 알림 1건 ───────────────────────────────────
  let res = await get('/api/ai/rank?keyword=' + encodeURIComponent(KW) + '&place_id=' + MY_PLACE);
  assert.equal(res.status, 200);
  assert.equal(sent.length, 1, '순위 조회 알림 1건');
  assert.equal(sent[0],
    `🤖 [AI 순위 조회] 백세보리밥 닭한마리 (${MY_PLACE})\n키워드: ${KW}\n순위: 12위 (상승 2칸)`);

  // 같은 조회를 limit만 바꿔 다시 → 엣지 캐시 키가 달라 렌더는 다시 돌지만 알림은 중복 방지로 1건 유지
  res = await get('/api/ai/rank?keyword=' + encodeURIComponent(KW) + '&place_id=' + MY_PLACE + '&limit=5');
  assert.equal(res.status, 200);
  assert.equal(sent.length, 1, '10분 안 같은 매장 조회는 알림을 반복하지 않는다');

  // ── 3) 알림을 보내지 않는 경로 ───────────────────────────────────────────
  await get('/api/ai/rank?keyword=' + encodeURIComponent(KW));                       // place_id 없음(목록성)
  await get('/api/ai/keywords');                                                     // 목록 조회
  await get('/api/ai/rank?keyword=' + encodeURIComponent('한번만') + '&place_id=' + MY_PLACE); // 404
  await get('/api/ai/place?place_id=' + MY_PLACE);                                   // query 없음
  assert.equal(sent.length, 1, '목록성·404·ID 조회는 알림 없음');

  // ── 4) /api/ai/place?query → 알림 1건 ────────────────────────────────────
  res = await get('/api/ai/place?query=' + encodeURIComponent('백세보리밥 닭한마리'));
  assert.equal(res.status, 200);
  assert.equal(sent.length, 2, '매장 조회 알림 1건');
  assert.equal(sent[1], `🤖 [AI 매장 조회] 백세보리밥 닭한마리 (${MY_PLACE})\n검색어: 백세보리밥 닭한마리`);

  // 알림 응답이 정상 JSON 을 망가뜨리지 않았는지(같은 응답 재확인)
  const body = await (await get('/api/ai/rank?keyword=' + encodeURIComponent(KW) + '&place_id=' + MY_PLACE)).json();
  assert.equal(body.ok, true);
  assert.equal(body.place.rank, 12);
  assert.equal(sent.length, 2, '캐시 히트/중복 방지 뒤에도 알림 없음');

  globalThis.fetch = realFetch;
  console.log(JSON.stringify({
    ok: true,
    checks: { humanFalsePositives: 0, aiDetected: ai.length, notifications: sent.length },
    messages: sent,
  }, null, 2));
})().catch((err) => {
  globalThis.fetch = realFetch;
  console.error(err);
  process.exit(1);
});
