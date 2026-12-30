/**
 * 429 재발 방지 가드 회귀 시험 (2026-12-30).
 *
 *  1) RATE_LIMITED의 원인 구분 — 네이버가 실제로 429를 준 것(upstream_429)과
 *     호스트 쿨다운 때문에 요청 없이 막힌 것(cooldown_active)이 code·cause·retryAfterSec·
 *     메시지·텔레그램 알림에서 구분되는가.
 *  2) 같은 쿨다운 구간의 반복 실패는 텔레그램 알림을 한 번만 보내는가.
 *  3) /api/place IP 레이트리밋 — 캐시 미스(네이버 상세를 새로 긁는 요청)는 좁게,
 *     캐시 히트는 넓게. 429 응답에 Retry-After·cause·retryAfterSec·scope.
 *  4) /p/:placeId — 봇 UA 캐시 미스는 네이버를 부르지 않고 404, D1에 이미 있는 매장은
 *     봇에게도 그대로 렌더, 사람 캐시 미스는 렌더 + Cache-Control(public, max-age) +
 *     caches.default 캐시, IP당 미스 한도를 넘으면 503 + Retry-After(네이버 호출 없음).
 *  5) wrangler.toml [observability] enabled = true.
 *
 * 네이버/텔레그램 요청은 전부 가짜 fetch다 — 외부로 나가지 않는다.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, kv, detail, feed, id } = require('./collection.cjs');

const root = path.resolve(__dirname, '..');
const detailFor = (placeId) => detail.replaceAll(id, String(placeId));
const HUMAN_UA = 'Mozilla/5.0 (Linux; Android 14; SM-F956N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ── 1) 수집 실패 원인 구분 (collection.ts) ────────────────────────────────────
test('429 → upstream_429, 쿨다운 중 즉시 차단 → cooldown_active (code·cause·retryAfterSec·문구)', async () => {
  let calls = 0;
  const c = load('src/collection.ts', async () => {
    calls++;
    return new Response('blocked', { status: 429, headers: { 'Retry-After': '120' } });
  });
  let first;
  await assert.rejects(c.naverHtml('https://m.place.naver.com/place/1111111/home', 'detail'), e => {
    first = e;
    return e.code === 'RATE_LIMITED' && e.reason === 'upstream_429' && e.upstreamStatus === 429
      && e.retryAfterSec === 120 && e.host === 'm.place.naver.com' && e.cooldownUntil > Date.now();
  });
  assert.match(first.message, /약 120초 후 다시 시도해 주세요/);
  await assert.rejects(c.naverHtml('https://m.place.naver.com/place/2222222/home', 'detail'), e => {
    return e.code === 'RATE_LIMITED' && e.reason === 'cooldown_active'
      && e.retryAfterSec >= 1 && e.retryAfterSec <= 120
      && e.cooldownUntil === first.cooldownUntil && e.host === 'm.place.naver.com'
      && /수집이 잠시 멈춰/.test(e.message) && /약 \d+초 후 다시 시도해 주세요/.test(e.message);
  });
  assert.equal(calls, 1); // 두 번째는 네이버에 요청하지 않았다
});

test('403·캡차도 원인과 재시도 시간을 싣고, Retry-After가 없으면 60초 쿨다운이다', async () => {
  const c403 = load('src/collection.ts', async () => new Response('', { status: 403 }));
  await assert.rejects(c403.naverHtml('https://m.place.naver.com/a', 'detail'), e =>
    e.code === 'BLOCKED' && e.reason === 'upstream_403' && e.retryAfterSec === 60);
  await assert.rejects(c403.naverHtml('https://m.place.naver.com/b', 'detail'), e =>
    e.code === 'BLOCKED' && e.reason === 'cooldown_active' && e.retryAfterSec >= 1 && e.retryAfterSec <= 60);

  const c429 = load('src/collection.ts', async () => new Response('', { status: 429 }));
  await assert.rejects(c429.naverHtml('https://m.place.naver.com/a', 'detail'), e =>
    e.code === 'RATE_LIMITED' && e.reason === 'upstream_429' && e.retryAfterSec === 60);

  const captcha = load('src/collection.ts', async () => new Response('<title>보안 확인</title>', { status: 200 }));
  await assert.rejects(captcha.naverHtml('https://m.place.naver.com/a', 'detail'), e =>
    e.code === 'BLOCKED' && e.reason === 'captcha_challenge' && e.retryAfterSec === 60);
});

// ── 2) /api/place JSON·텔레그램 ───────────────────────────────────────────────
test('/api/place 503 JSON에 cause·retryAfterSec이 실리고, 같은 쿨다운의 반복 실패 알림은 한 번만 간다', async () => {
  let placeCalls = 0;
  const telegram = [];
  const app = load('src/index.ts', async (url, init) => {
    if (String(url).includes('api.telegram.org')) {
      telegram.push(JSON.parse(init.body).text);
      return new Response('{}');
    }
    placeCalls++;
    return new Response('blocked', { status: 429, headers: { 'Retry-After': '90' } });
  }).default;
  const env = { DB: kv(), TELEGRAM_BOT_TOKEN: 'test-token', TELEGRAM_CHAT_ID: '1234' };
  const pending = [];
  const ctx = { waitUntil(p) { pending.push(p); } };

  const r1 = await app.fetch(new Request('https://local.test/api/place?query=1234567', { headers: { 'CF-Connecting-IP': '203.0.113.10' } }), env, ctx);
  await Promise.all(pending);
  const d1 = await r1.json();
  assert.equal(r1.status, 503);
  assert.equal(d1.code, 'RATE_LIMITED');
  assert.equal(d1.cause, 'upstream_429');
  assert.equal(d1.upstreamStatus, 429);
  assert.equal(d1.retryAfterSec, 90);
  assert.equal(r1.headers.get('retry-after'), '90');
  assert.equal(telegram.length, 1);
  assert.match(telegram[0], /\[진단 실패\]/);
  assert.match(telegram[0], /원인 upstream_429/);
  assert.match(telegram[0], /약 90초 후 재시도 가능/);

  // 같은 isolate — 호스트 쿨다운이 살아 있어 다른 ID도 요청 없이 즉시 실패한다
  const r2 = await app.fetch(new Request('https://local.test/api/place?query=2345678', { headers: { 'CF-Connecting-IP': '203.0.113.10' } }), env, ctx);
  await Promise.all(pending);
  const d2 = await r2.json();
  assert.equal(r2.status, 503);
  assert.equal(d2.code, 'RATE_LIMITED');
  assert.equal(d2.cause, 'cooldown_active');
  assert.ok(d2.retryAfterSec >= 1 && d2.retryAfterSec <= 90, 'retryAfterSec=' + d2.retryAfterSec);
  assert.equal(r2.headers.get('retry-after'), String(d2.retryAfterSec));
  assert.match(d2.error, /수집이 잠시 멈춰/);
  assert.equal(placeCalls, 1); // 두 번째는 네이버로 나가지 않았다
  assert.equal(telegram.length, 1, '같은 쿨다운 구간의 두 번째 알림은 보내지 않는다');
});

// ── 3) /api/place IP 레이트리밋 ──────────────────────────────────────────────
test('/api/place 캐시 미스는 IP당 분당 한도(5)에서 429 + Retry-After, 네이버를 부르지 않는다', async () => {
  const ids = ['2000001', '2000002', '2000003', '2000004', '2000005', '2000006'];
  const fetched = [];
  const app = load('src/index.ts', async (url) => {
    const u = String(url);
    fetched.push(u);
    if (u.endsWith('/feed')) return new Response(feed);
    return new Response(detailFor(ids.find(x => u.includes(`/place/${x}/`)) || id));
  }).default;
  const env = { DB: kv() };
  const ctx = { waitUntil() {} };
  const req = (q) => new Request(`https://local.test/api/place?query=${q}`, { headers: { 'CF-Connecting-IP': '203.0.113.9' } });

  for (let i = 0; i < 5; i++) {
    const res = await app.fetch(req(ids[i]), env, ctx);
    assert.equal(res.status, 200, `miss ${i + 1} should pass`);
  }
  const before = fetched.length;
  const blocked = await app.fetch(req(ids[5]), env, ctx);
  assert.equal(blocked.status, 429);
  const ra = blocked.headers.get('retry-after');
  const body = await blocked.json();
  assert.equal(body.code, 'RATE_LIMITED');
  assert.equal(body.cause, 'client_rate_limit');
  assert.equal(body.scope, 'miss');
  assert.equal(body.window, 'minute');
  assert.ok(Number(ra) >= 1 && Number(ra) <= 60, 'Retry-After=' + ra);
  assert.equal(ra, String(body.retryAfterSec));
  assert.equal(fetched.length, before, '한도 초과 요청은 네이버를 부르지 않는다');

  // 캐시 히트는 미스 한도와 별개 — 같은 분·같은 IP라도 이미 캐시된 매장은 계속 조회된다
  const hit = await app.fetch(req(ids[0]), env, ctx);
  assert.equal(hit.status, 200);
  assert.equal(fetched.length, before);
  const stillBlocked = await app.fetch(req('2000007'), env, ctx);
  assert.equal(stillBlocked.status, 429);
});

test('/api/place 캐시 히트도 IP당 분당 전체 한도(20)를 넘으면 429 scope=all, bypass 토큰은 통과', async () => {
  const db = kv();
  await db.put(`place:v10:${id}:feed`, JSON.stringify({ placeId: id, name: 'Test Store', category: '카페', roadAddress: '주소', seoMetrics: { hasTalktalk: false } }));
  let calls = 0;
  const app = load('src/index.ts', async () => { calls++; return new Response('', { status: 500 }); }).default;
  const env = { DB: db, RATE_LIMIT_BYPASS_TOKEN: 's3cret' };
  const ctx = { waitUntil() {} };
  const ip = '198.51.100.7';
  const req = (extra = '') => new Request(`https://local.test/api/place?query=${id}${extra}`, { headers: { 'CF-Connecting-IP': ip } });

  for (let i = 0; i < 20; i++) assert.equal((await app.fetch(req(), env, ctx)).status, 200);
  const res = await app.fetch(req(), env, ctx);
  assert.equal(res.status, 429);
  const body = await res.json();
  assert.equal(body.code, 'RATE_LIMITED');
  assert.equal(body.cause, 'client_rate_limit');
  assert.equal(body.scope, 'all');
  assert.equal(body.window, 'minute');
  assert.ok(Number(res.headers.get('retry-after')) >= 1 && Number(res.headers.get('retry-after')) <= 60);
  assert.equal(calls, 0);

  const bypass = await app.fetch(req('&bypass=s3cret'), env, ctx);
  assert.equal(bypass.status, 200);
});

// ── 4) /p/:placeId 미리보기 보호 ────────────────────────────────────────────
function previewFetch(naver) {
  return async (url) => {
    const u = String(url);
    if (u.includes('ac.search.naver.com')) return Response.json({ items: [] });
    naver.push(u);
    if (u.endsWith('/feed')) return new Response(feed);
    const m = u.match(/\/place\/(\d+)\//);
    return new Response(detailFor(m ? m[1] : id));
  };
}
const botHeaders = (ip = '203.0.113.20') => ({ 'User-Agent': 'Mozilla/5.0 (compatible; Bytespider; spider)', 'Accept': 'text/html', 'CF-Connecting-IP': ip });
const humanHeaders = (ip = '203.0.113.50') => ({ 'User-Agent': HUMAN_UA, 'Accept': 'text/html,application/xhtml+xml', 'Sec-Fetch-Mode': 'navigate', 'CF-Connecting-IP': ip });

test('/p/:placeId — 봇 UA의 캐시 미스는 네이버를 부르지 않는다(404), 사람 UA의 미스는 렌더 + Cache-Control', async () => {
  const naver = [];
  const app = load('src/index.ts', previewFetch(naver)).default;
  const env = { DB: kv() };
  const ctx = { waitUntil() {} };

  const botRes = await app.fetch(new Request(`https://local.test/p/${id}`, { headers: botHeaders() }), env, ctx);
  assert.equal(botRes.status, 404);
  assert.equal(naver.length, 0);

  const humanRes = await app.fetch(new Request(`https://local.test/p/${id}`, { headers: humanHeaders() }), env, ctx);
  assert.equal(humanRes.status, 200);
  assert.equal(humanRes.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal(humanRes.headers.get('cache-control'), 'public, max-age=600, s-maxage=600');
  assert.equal(naver.length, 1, '상세 1건만 요청: ' + naver.join(', '));
  assert.match(await humanRes.text(), /noindex,nofollow/);

  // 이제 D1 캐시에 있다 — 봇에게도 네이버 없이 그대로 렌더된다
  const botHit = await app.fetch(new Request(`https://local.test/p/${id}`, { headers: botHeaders() }), env, ctx);
  assert.equal(botHit.status, 200);
  assert.equal(naver.length, 1);
});

test('/p/:placeId — 사람 트래픽도 IP당 분당 미스 한도(3)를 넘으면 503 + Retry-After, 네이버를 부르지 않는다', async () => {
  const ids = ['2100001', '2100002', '2100003', '2100004'];
  const naver = [];
  const app = load('src/index.ts', previewFetch(naver)).default;
  const env = { DB: kv() };
  const ctx = { waitUntil() {} };
  for (let i = 0; i < 3; i++) {
    const res = await app.fetch(new Request(`https://local.test/p/${ids[i]}`, { headers: humanHeaders('203.0.113.60') }), env, ctx);
    assert.equal(res.status, 200, `preview miss ${i + 1} should pass`);
  }
  const before = naver.length;
  const blocked = await app.fetch(new Request(`https://local.test/p/${ids[3]}`, { headers: humanHeaders('203.0.113.60') }), env, ctx);
  assert.equal(blocked.status, 503);
  const ra = Number(blocked.headers.get('retry-after'));
  assert.ok(ra >= 1 && ra <= 60, 'Retry-After=' + ra);
  assert.equal(blocked.headers.get('cache-control'), 'no-store');
  assert.equal(naver.length, before, '한도 초과 미리보기는 네이버를 부르지 않는다');

  // 다른 IP는 별도 한도 — 아직 이 분 전체 상한(20) 안이다
  const other = await app.fetch(new Request(`https://local.test/p/${ids[3]}`, { headers: humanHeaders('203.0.113.61') }), env, ctx);
  assert.equal(other.status, 200);
});

test('/p/:placeId — caches.default 엣지 캐시에 담기고 두 번째 요청은 렌더·네이버 요청 없이 응답한다', async () => {
  const naver = [];
  const store = new Map();
  const fakeCaches = { default: {
    async match(req) { const hit = store.get(req.url); return hit ? hit.clone() : undefined; },
    async put(req, res) { store.set(req.url, res); },
  } };
  const app = load('src/index.ts', previewFetch(naver), false, { caches: fakeCaches }).default;
  const env = { DB: kv() };
  const pending = [];
  const ctx = { waitUntil(p) { pending.push(p); } };

  const r1 = await app.fetch(new Request(`https://local.test/p/${id}`, { headers: humanHeaders('203.0.113.70') }), env, ctx);
  await Promise.all(pending);
  assert.equal(r1.status, 200);
  const afterFirst = naver.length;
  assert.equal(afterFirst, 1);
  assert.ok([...store.keys()].some(k => k.includes(`/p/${id}`)), 'edge cache key: ' + [...store.keys()].join(','));

  const acCallsBefore = afterFirst;
  const r2 = await app.fetch(new Request(`https://local.test/p/${id}`, { headers: humanHeaders('203.0.113.70') }), env, ctx);
  assert.equal(r2.status, 200);
  assert.equal(r2.headers.get('cache-control'), 'public, max-age=600, s-maxage=600');
  assert.equal(r2.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal(naver.length, acCallsBefore, '두 번째 요청은 캐시에서 응답 — 네이버 요청 없음');
  assert.match(await r2.text(), /noindex,nofollow/);
});

// ── 5) 관측성 설정 ───────────────────────────────────────────────────────────
test('wrangler.toml 에 [observability] enabled = true 가 있다', async () => {
  const toml = fs.readFileSync(path.join(root, 'wrangler.toml'), 'utf8');
  assert.match(toml, /\[observability\]\s*\nenabled\s*=\s*true/);
});

if (require.main === module) (async () => {
  for (const [name, fn] of tests) { await fn(); console.log('PASS ' + name); }
  console.log(`${tests.length} 429-guard checks passed; no external requests.`);
})().catch(err => { console.error(err); process.exitCode = 1; });
