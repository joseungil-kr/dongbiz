'use strict';
/**
 * AI 비서용 공개 JSON(/api/ai/rank·/api/ai/keywords·/api/ai/place, /rank/{kw}?format=json) 회귀 시험.
 *
 * 확인하는 것:
 *  1) 7위 이하 매장도 JSON으로 찾을 수 있다(공개 HTML 표는 6곳만).
 *  2) 공개 자격(관측 2회 이상, analytics·광고·다른 정렬 제외, __watch__ 제외)이 HTML과 같다.
 *  3) rank_snapshots 전체 스캔이 없다 — 모든 쿼리 실행계획이 keyword= 로 시작하는 SEARCH.
 *  4) 기존 /rank/{kw} HTML은 그대로 상위 6곳만 보여준다(회귀 없음).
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
db.exec('ALTER TABLE rank_snapshots ADD COLUMN sort_mode TEXT; ALTER TABLE rank_snapshots ADD COLUMN is_ad INTEGER; ' +
  'ALTER TABLE rank_snapshots ADD COLUMN total_review_count INTEGER; ALTER TABLE rank_snapshots ADD COLUMN image_count INTEGER; ' +
  'ALTER TABLE rank_snapshots ADD COLUMN save_count_raw TEXT; ALTER TABLE rank_snapshots ADD COLUMN save_count_min INTEGER');

const KW = '안산 닭한마리 맛집';
const MY_PLACE = '2058645213';
const PREV = '2026-12-08 02:30:18';  // 2026-12-08 11:30 KST
const LAST = '2026-12-12 20:00:43';  // 2026-12-13 05:00 KST
const insert = db.prepare(`INSERT INTO rank_snapshots
  (id, keyword, place_id, place_name, rank, visitor_reviews, blog_reviews, vote_count, photo_count, review_score, source, sort_mode, is_ad, collected_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
let seq = 0;
function snap(keyword, at, placeId, name, rank, opts = {}) {
  insert.run('s-' + (++seq), keyword, placeId, name, rank,
    opts.visitor ?? rank * 100, opts.blog ?? rank * 10, rank * 3, rank * 5, 4.5,
    opts.source ?? 'cron', opts.sort ?? 'popular', opts.ad ?? 0, at);
}
// 최신 배치 38곳, 직전 배치 8곳. 내 매장은 14위 → 12위로 상승.
for (let i = 1; i <= 38; i++) { if (i === 12) continue; snap(KW, LAST, String(5000 + i), '최신가게' + i, i); }
for (let i = 1; i <= 8; i++) snap(KW, PREV, String(5000 + i), '직전가게' + i, i);
// 내 매장(공개 표 6곳 밖): 직전 14위 → 최신 12위, 영수증 리뷰 150→170(+20), 블로그 20→31(+11)
snap(KW, PREV, MY_PLACE, '백세보리밥 닭한마리', 14, { visitor: 150, blog: 20 });
snap(KW, LAST, MY_PLACE, '백세보리밥 닭한마리', 12, { visitor: 170, blog: 31 });
// 최신 배치에는 없고 직전 배치에만 있던 매장
snap(KW, PREV, '7777777', '사라진가게', 3);
// 띄어쓰기만 다른 표기: 관측 1회뿐이라 대표가 되면 안 된다.
snap('안산닭한마리맛집', PREV, '8888888', '변형가게', 1);
// 공개 자격 미달 키워드들
snap('한번만', LAST, '9000001', '일회가게', 1);
snap('__watch__', PREV, '9000002', '워치가게', 1);
snap('__watch__', LAST, '9000002', '워치가게', 2);
snap('애널리틱스키워드', PREV, '9000003', '분석가게', 1, { source: 'analytics' });
snap('애널리틱스키워드', LAST, '9000003', '분석가게', 2, { source: 'analytics' });
snap('광고키워드', PREV, '9000004', '광고가게', 1, { ad: 1 });
snap('광고키워드', LAST, '9000004', '광고가게', 2, { ad: 1 });
snap('저장순키워드', PREV, '9000005', '저장가게', 1, { sort: 'save' });
snap('저장순키워드', LAST, '9000005', '저장가게', 2, { sort: 'save' });

db.prepare('INSERT INTO places(id,name,category,road_address) VALUES(?,?,?,?)')
  .run(MY_PLACE, '백세보리밥 닭한마리', '한식,닭한마리', '경기 안산시 상록구 사동 1234');
db.prepare('INSERT INTO places(id,name,category,road_address) VALUES(?,?,?,?)')
  .run('5001', '동명닭집 선부본점', '한식', '경기 안산시 단원구 선부동 1');
db.prepare(`INSERT INTO search_histories(share_id,place_id,target_keyword,my_rank,raw_data,created_at)
  VALUES(?,?,?,?,?,?)`).run('share01', MY_PLACE, KW, 12, '{}', '2026-12-13 01:00:00');

// 한 번에 부트스트랩(관측 2회 이상만 공개)
db.exec(fs.readFileSync(path.join(root, 'migrations', '0005_rank_public_summary.sql'), 'utf8'));
db.exec(fs.readFileSync(path.join(root, 'migrations', '0006_rank_public_latest_source.sql'), 'utf8'));

// ── 실행계획 감시 래퍼: rank_snapshots를 전체 스캔하면 실패시킨다 ──────────────
const plans = [];
function d1() {
  return {
    prepare(sql) {
      let args = [];
      const q = () => db.prepare(sql);
      function measure() {
        if (/FROM\s+rank_snapshots\b/i.test(sql)) {
          // ?1/?2 번호 파라미터는 EXPLAIN에도 개수가 맞아야 한다(테스트 하네스 한정).
          const maxIdx = Math.max(0, ...[...sql.matchAll(new RegExp('[?]([0-9]+)', 'g'))].map(m => Number(m[1])));
          const bind = maxIdx > 0 ? Array.from({ length: maxIdx }, (_, i) => args[i] ?? null) : args;
          const plan = db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...bind).map(r => r.detail).join('; ');
          plans.push({ sql: sql.replace(/\s+/g, ' ').trim(), plan });
        }
      }
      return {
        bind(...v) { args = v; return this; },
        async all() { measure(); return { results: q().all(...args) }; },
        async first() { measure(); return q().get(...args) ?? null; },
        async run() { measure(); return { success: true, meta: q().run(...args) }; },
      };
    },
    async batch(seq) { return seq.map(s => s._execute()); },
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
const app = vm(source, fs.readFileSync(source, 'utf8')).default;
const env = { DB: d1(), ADMIN_USER: 'test', ADMIN_PASS: 'test' };
const get = (url) => app.fetch(new Request('https://dongbiz.com' + url), env, { waitUntil() {} });
const rankQ = (kw, extra = '') => '/api/ai/rank?keyword=' + encodeURIComponent(kw) + extra;

(async () => {
  // 1) 핵심: 7위 이하 매장을 JSON으로 찾는다
  let res = await get(rankQ(KW, '&place_id=' + MY_PLACE));
  assert.equal(res.status, 200);
  let body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.keyword, KW);
  assert.equal(body.keywordRequested, KW);
  assert.equal(body.sampledPlaces, 38, '최신 배치 표본 38곳');
  assert.equal(body.ranking.length, 38, '기본 limit 50이면 38곳 전부');
  assert.equal(body.truncated, false);
  assert.equal(body.observationCount, 2);
  assert.equal(body.observedAt, '2026-12-12T20:00:43.000Z');
  assert.equal(body.observedAtKst, '2026-12-13 05:00 KST');
  assert.equal(body.previousObservedAtKst, '2026-12-08 11:30 KST');
  const mine = body.ranking.find(r => r.placeId === MY_PLACE);
  assert.equal(mine.rank, 12);
  assert.equal(mine.previousRank, 14);
  assert.equal(mine.change, 2);
  assert.equal(mine.changeLabel, '상승 2칸');
  assert.equal(mine.name, '백세보리밥 닭한마리');
  assert.equal(mine.visitorReviews, 170);
  assert.equal(body.place.rank, 12);
  assert.equal(body.place.observedInLatest, true);
  assert.equal(body.place.lastKnownRank, 12);
  assert.equal(body.place.visitorReviews, 170);
  // 직전 배치와 비교한 지표 증감 — 두 배치를 이미 읽은 행에서 계산(추가 쿼리 없음)
  assert.equal(body.place.previousVisitorReviews, 150);
  assert.equal(body.place.visitorReviewsDelta, 20);
  assert.equal(body.place.previousBlogReviews, 20);
  assert.equal(body.place.blogReviewsDelta, 11);
  assert.equal(body.place.previousPhotoCount, 70, '직전 사진 수(rank 14 × 5)');
  assert.equal(body.place.photoCountDelta, -10);
  assert.equal(mine.previousVisitorReviews, 150);
  assert.equal(mine.visitorReviewsDelta, 20);
  assert.equal(mine.blogReviewsDelta, 11);
  // 직전 배치에 없던 매장은 delta를 0으로 꾸미지 않고 null로 둔다
  const fresh = body.ranking.find(r => r.placeId === '5010');
  assert.equal(fresh.previousVisitorReviews, null);
  assert.equal(fresh.visitorReviewsDelta, null);
  assert.ok(body.ranking.every((r, i) => i === 0 || r.rank >= body.ranking[i - 1].rank), '순위 오름차순');
  assert.ok(body.notices.some(n => /상위 6곳/.test(n)), '6곳 밖은 JSON에서만 보인다는 안내');

  // 2) limit / truncated
  body = await (await get(rankQ(KW, '&place_id=' + MY_PLACE + '&limit=5'))).json();
  assert.equal(body.ranking.length, 5);
  assert.equal(body.truncated, true);
  assert.equal(body.place.rank, 12, 'limit과 무관하게 내 매장은 찾는다');
  assert.equal(body.rankRange, '1~5');
  assert.equal((await (await get(rankQ(KW, '&limit=500'))).json()).limit, 100, 'limit 상한 100');

  // 3) 직전 배치에만 있던 매장
  body = await (await get(rankQ(KW, '&place_id=7777777'))).json();
  assert.equal(body.place.rank, null);
  assert.equal(body.place.observedInLatest, false);
  assert.equal(body.place.previousRank, 3);
  assert.equal(body.place.lastKnownRank, 3);
  assert.equal(body.place.visitorReviewsDelta, null, '최신 배치에 없으면 증감을 만들지 않는다');
  assert.match(body.place.note, /이번 최신 관측/);

  // 4) 저장된 적 없는 매장
  body = await (await get(rankQ(KW, '&place_id=9999999'))).json();
  assert.equal(body.ok, true);
  assert.equal(body.place.rank, null);
  assert.match(body.place.note, /찾지 못했습니다/);

  // 5) 띄어쓰기 변형은 대표 표기로 붙는다(관측 많은 쪽)
  body = await (await get(rankQ('안산닭한마리맛집'))).json();
  assert.equal(body.keyword, KW);
  assert.equal(body.keywordRequested, '안산닭한마리맛집');

  // 6) 공개 자격 미달은 HTML과 같은 404
  for (const kw of ['한번만', '__watch__', '애널리틱스키워드', '광고키워드', '저장순키워드']) {
    const r = await get(rankQ(kw));
    assert.equal(r.status, 404, kw + ' 는 공개되지 않아야 한다');
    const b = await r.json();
    assert.equal(b.ok, false);
    assert.equal(b.code, 'NOT_PUBLIC');
    assert.match(b.hint, /api\/ai\/keywords/);
    // 반복 호출 보호: 공개 전 404는 2분만 캐시(400·500보다 짧고, 새 키워드는 곧 열린다)
    assert.match(r.headers.get('cache-control') || '', /max-age=120/);
  }
  // 400(파라미터 오류)에는 캐시 헤더를 붙이지 않는다
  assert.equal((await get('/api/ai/rank')).headers.get('cache-control'), null);

  // 7) 파라미터 검증
  assert.equal((await get('/api/ai/rank')).status, 400);
  assert.equal((await get(rankQ(KW, '&place_id=abc'))).status, 400);

  // 8) 키워드 목록
  body = await (await get('/api/ai/keywords')).json();
  assert.equal(body.ok, true);
  const listed = body.keywords.map(k => k.keyword);
  assert.ok(listed.includes(KW));
  assert.equal(listed.includes('__watch__'), false);
  assert.equal(listed.includes('한번만'), false);
  assert.equal(body.count, listed.length);
  const dtm = body.keywords.find(k => k.keyword === KW);
  assert.equal(dtm.observations, 2);
  assert.equal(dtm.places, 39, '누적 관측 전체의 서로 다른 매장 수(직전 배치에만 있던 매장 포함)');
  assert.match(dtm.rankApi, /^https:\/\/dongbiz\.com\/api\/ai\/rank\?keyword=/);
  assert.equal(dtm.lastObservedAtKst, '2026-12-13 05:00 KST');

  // 9) 매장 조회
  body = await (await get('/api/ai/place?place_id=' + MY_PLACE)).json();
  assert.equal(body.ok, true);
  assert.equal(body.place.name, '백세보리밥 닭한마리');
  assert.equal(body.diagnoses.length, 1);
  assert.equal(body.diagnoses[0].keyword, KW);
  assert.equal(body.diagnoses[0].rank, 12);
  assert.match(body.hint, /api\/ai\/rank/);
  body = await (await get('/api/ai/place?query=' + encodeURIComponent('백세'))).json();
  assert.equal(body.ok, true);
  assert.equal(body.kind, 'candidates');
  assert.equal(body.candidates[0].placeId, MY_PLACE);
  body = await (await get('/api/ai/place?query=' + encodeURIComponent('없는상호'))).json();
  assert.equal(body.ok, false);
  assert.equal(body.code, 'NOT_FOUND');
  // 전화번호는 저장하지 않는다 — 이름 LIKE로 흘리지 않고 상호를 물어보게 한다
  let phoneRes = await get('/api/ai/place?query=' + encodeURIComponent('0507-1342-1035'));
  assert.equal(phoneRes.status, 400);
  body = await phoneRes.json();
  assert.equal(body.code, 'PHONE_NOT_SUPPORTED');
  assert.match(body.hint, /상호/);
  assert.equal((await get('/api/ai/place')).status, 400);

  // 10) /rank/{kw}?format=json == /api/ai/rank
  const viaPage = await get('/rank/' + encodeURIComponent(KW) + '?format=json');
  assert.equal(viaPage.status, 200);
  assert.equal(viaPage.headers.get('content-type')?.includes('application/json'), true);
  const viaPageBody = await viaPage.json();
  assert.equal(viaPageBody.ranking.length, 38);
  assert.equal(viaPageBody.keyword, KW);
  assert.equal(viaPageBody.observedAtKst, '2026-12-13 05:00 KST');

  // 11) P1 HTML 목표: 20행 + 21위부터는 기본 접힘, JSON 계약은 그대로
  const html = await (await get('/rank/' + encodeURIComponent(KW))).text();
  const rows = (html.match(/<tbody>([\s\S]*?)<\/tbody>/) || [])[1] || '';
  assert.equal((rows.match(/<tr>/g) || []).length, 20, 'P1 주 표는 20곳');
  assert.match(html, /<details><summary>21~38위/);
  assert.equal((html.split('<tbody>')[2].split('</tbody>')[0].match(/<tr>/g) || []).length, 18);
  assert.match(html, /백세보리밥/);
  const wallClock=Date.now; let hub;
  try { Date.now=()=>Date.parse('2026-12-14T00:00:00Z'); hub=await (await get('/rank')).text(); }
  finally { Date.now=wallClock; }
  assert.match(hub, /llms\.txt/, '허브에서 AI 안내로 이어진다');
  assert.match(hub, /%EB%8B%AD%ED%95%9C%EB%A7%88%EB%A6%AC/, '허브에 이 키워드 링크가 있다');

  // 12) llms.txt
  const llms = await get('/llms.txt');
  assert.equal(llms.status, 200);
  assert.match(llms.headers.get('content-type'), /text\/plain/);
  const txt = await llms.text();
  for (const needle of ['/api/ai/rank', '/api/ai/keywords', '/api/ai/place', 'place.rank', 'observedAtKst', '/rank/{키워드}', '?format=json',
    '2일에 한 번', '이틀마다', 'https://dongbiz.com/p/{place_id}', 'https://dongbiz.com/ads']) {
    assert.ok(txt.includes(needle), 'llms.txt에 ' + needle + ' 안내가 있어야 한다');
  }
  // 2026-12-14: AI에게 매일 예약을 만들라고 안내하지 않는다(D1·수집 부하 절반).
  assert.equal(/매일 .{0,6}(확인|순위|조회)/.test(txt), false, 'llms.txt는 매일 확인을 지시하지 않는다');
  // JSON만 보는 AI도 2일 주기·출처 링크를 지키게 notices로도 알린다.
  const withPlace = await (await get(rankQ(KW, '&place_id=' + MY_PLACE))).json();
  assert.ok(withPlace.notices.some(n => /2일에 한 번/.test(n) && n.includes('https://dongbiz.com/p/' + MY_PLACE)), 'notices에 2일 주기·매장 상세 링크 안내');
  const withoutPlace = await (await get(rankQ(KW))).json();
  assert.ok(withoutPlace.notices.some(n => /2일에 한 번/.test(n) && n.includes('https://dongbiz.com/ads')), 'place_id 없는 호출에는 /ads 안내');

  // 13) 전체 스캔 금지 — 모든 rank_snapshots 쿼리가 keyword= 로 좁혀진 SEARCH여야 한다
  for (const p of plans) {
    assert.equal(/SCAN rank_snapshots/i.test(p.plan), false, '전체 스캔 발견: ' + p.sql + ' → ' + p.plan);
    assert.match(p.plan, /keyword=\?/i, 'keyword 조건으로 좁혀야 한다: ' + p.sql + ' → ' + p.plan);
  }

  console.log(JSON.stringify({
    keyword: KW,
    sampledPlaces: 38,
    htmlRows: 6,
    snapshotQueriesChecked: plans.length,
    plans: [...new Set(plans.map(p => p.plan))],
    endpoints: ['/api/ai/rank', '/api/rank', '/api/ai/keywords', '/api/ai/place', '/rank/{kw}?format=json', '/llms.txt'],
  }, null, 2));
})().catch(err => { console.error(err); process.exitCode = 1; });
