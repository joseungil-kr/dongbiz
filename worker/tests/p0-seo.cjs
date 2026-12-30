'use strict';
/**
 * 2026-12-30 P0 SEO 수정 회귀 시험 (dongbiz.com).
 *
 *  1) 사이트맵 lastmod — sitemap.xml의 /, /guide, /rank와 sitemap-cost.xml의 16개 URL 모두
 *     lastmod를 갖는다. 값은 git 이력으로 확인한 날짜(오늘 날짜를 채우지 않는다).
 *  2) 띄어쓰기 변형 /rank/{키워드} — 대표 표기와 다르면 대표 URL로 301, 같은 표기는 200.
 *     색인이 걸린 %20 URL은 그대로 200이고 canonical도 자기 자신이다.
 *  3) 404 안내 — wrangler.toml not_found_handling="404-page" + public/404.html(noindex, follow).
 *  4) 홈 h1 — 조사 '를'이 gradient span 안에 있어 '순위 를'로 갈라지지 않는다.
 *
 * 네이버/텔레그램 요청은 전부 가짜다 — 외부로 나가지 않는다.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./collection.cjs');

const root = path.resolve(__dirname, '..');
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// rank_public_summary 1건 + rank_snapshots 2배치를 돌려주는 최소 D1 대역.
function rankDB(summary, snapshots) {
  const rows = snapshots || [
    { place_id: '1001', place_name: '업체A', rank: 1, visitor_reviews: 30, blog_reviews: 400, vote_count: 3, photo_count: 5, source: 'cron', collected_at: '2026-12-24 03:45:15' },
    { place_id: '1002', place_name: '업체B', rank: 2, visitor_reviews: 20, blog_reviews: 300, vote_count: 2, photo_count: 4, source: 'cron', collected_at: '2026-12-24 03:45:15' },
    { place_id: '1001', place_name: '업체A', rank: 1, visitor_reviews: 31, blog_reviews: 405, vote_count: 3, photo_count: 5, source: 'cron', collected_at: '2026-12-30 02:00:17' },
    { place_id: '1002', place_name: '업체B', rank: 3, visitor_reviews: 21, blog_reviews: 302, vote_count: 2, photo_count: 4, source: 'cron', collected_at: '2026-12-30 02:00:17' },
  ];
  return {
    prepare(sql) {
      const q = String(sql);
      let rowsFor = [];
      if (q.includes('rank_public_summary')) rowsFor = summary;
      else if (q.includes('rank_snapshots')) rowsFor = rows;
      return {
        bind() { return this; },
        async all() { return { results: rowsFor }; },
        async first() { return null; },
        async run() { return { success: true }; },
      };
    },
    async batch(stmts) { return Promise.all(stmts.map(s => s.run())); },
    async put() {}, async get() { return null; }, async delete() { return false; },
  };
}

const SUMMARY = [{ keyword: '안산 누수탐지', obs: 30, last_at: '2026-12-30 02:00:17', places: 50 }];
const enc = (s) => encodeURIComponent(s);

// ── 1) 사이트맵 lastmod ───────────────────────────────────────────────────────
test('sitemap.xml — /, /guide, /rank 의 lastmod가 git 이력 날짜로 채워진다', async () => {
  const app = load('src/index.ts', async () => new Response('', { status: 500 })).default;
  const env = { DB: rankDB([...SUMMARY, { keyword: '안산 입주청소', obs: 5, last_at: '2026-12-30 04:15:16', places: 50 }]) };
  const res = await app.fetch(new Request('https://local.test/sitemap.xml'), env, { waitUntil() {} });
  assert.equal(res.status, 200);
  const xml = await res.text();
  const urls = [...xml.matchAll(/<url>(.*?)<\/url>/gs)].map(m => m[1]);
  const byLoc = new Map(urls.map(u => [u.match(/<loc>(.*?)<\/loc>/)[1], u]));
  const expect = {
    'https://dongbiz.com/': '2026-12-16',
    'https://dongbiz.com/guide': '2026-12-14',
    'https://dongbiz.com/rank': '2026-12-15',
  };
  for (const [loc, date] of Object.entries(expect)) {
    const block = byLoc.get(loc);
    assert.ok(block, 'missing url ' + loc);
    assert.match(block, new RegExp('<lastmod>' + date + '</lastmod>'), loc + ' lastmod');
  }
  // 관측이 있는 키워드 페이지에도 lastmod가 붙는다
  assert.match(byLoc.get('https://dongbiz.com/rank/' + enc('안산 누수탐지')) || '', /<lastmod>2026-12-30T02:00:17\.000Z<\/lastmod>/);
});

test('sitemap-cost.xml — 16개 URL 모두 lastmod(2026-12-14)를 갖는다', async () => {
  const app = load('src/index.ts', async () => new Response('', { status: 500 })).default;
  const res = await app.fetch(new Request('https://local.test/sitemap-cost.xml'), { DB: rankDB([]) }, { waitUntil() {} });
  assert.equal(res.status, 200);
  const xml = await res.text();
  const urls = [...xml.matchAll(/<url>(.*?)<\/url>/gs)].map(m => m[1]);
  assert.equal(urls.length, 16);
  assert.equal(urls.filter(u => /<lastmod>2026-12-14<\/lastmod>/.test(u)).length, 16);
});

// ── 2) 띄어쓰기 변형 301 ─────────────────────────────────────────────────────
test('/rank/{공백 없는 표기} → 대표 표기 URL로 301, /rank/{대표 표기} 는 200 + 자기 canonical', async () => {
  const app = load('src/index.ts', async () => new Response('', { status: 500 })).default;
  const env = { DB: rankDB(SUMMARY) };
  const ctx = { waitUntil() {} };

  const variant = await app.fetch(new Request('https://local.test/rank/' + enc('안산누수탐지')), env, ctx);
  assert.equal(variant.status, 301);
  const loc = variant.headers.get('location');
  assert.equal(loc, 'https://dongbiz.com/rank/' + enc('안산 누수탐지'));

  const exact = await app.fetch(new Request('https://local.test/rank/' + enc('안산 누수탐지')), env, ctx);
  assert.equal(exact.status, 200);
  const html = await exact.text();
  assert.match(html, new RegExp('<link rel="canonical" href="https://dongbiz.com/rank/' + enc('안산 누수탐지').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '">'));
});

test('공개 기준을 못 채운 키워드는 301 하지 않고 지금처럼 404(준비 중)로 둔다', async () => {
  const app = load('src/index.ts', async () => new Response('', { status: 500 })).default;
  const env = { DB: rankDB([{ keyword: '미공개 키워드', obs: 1, last_at: '2026-12-30 02:00:17', places: 5 }], []) };
  const res = await app.fetch(new Request('https://local.test/rank/' + enc('미공개키워드')), env, { waitUntil() {} });
  assert.equal(res.status, 404);
});

// ── 3) 404 안내 페이지 ───────────────────────────────────────────────────────
test('404 — 없는 주소는 안내 HTML(404 상태·noindex)로, API·확장자 요청은 짧은 text 404', async () => {
  const page = fs.readFileSync(path.join(root, 'public/404.html'), 'utf8');
  const app = load('src/index.ts', async () => new Response('', { status: 500 }), false, {
    // static assets 대역: /404.html 만 있다고 가정
    __asset: page,
  }).default;
  const env = {
    DB: rankDB([]),
    ASSETS: {
      async fetch(req) {
        const u = new URL(String(req.url));
        if (u.pathname === '/404.html') return new Response(page, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
        return new Response('not found', { status: 404 });
      },
    },
  };
  const ctx = { waitUntil() {} };

  const res = await app.fetch(new Request('https://local.test/no-such-page'), env, ctx);
  assert.equal(res.status, 404);
  assert.match(res.headers.get('content-type') || '', /text\/html/);
  const body = await res.text();
  assert.match(body, /<meta name="robots" content="noindex, follow"/);
  assert.match(body, /페이지를 찾지 못했습니다/);

  const api = await app.fetch(new Request('https://local.test/api/no-such-endpoint'), env, ctx);
  assert.equal(api.status, 404);
  assert.match(api.headers.get('content-type') || '', /text\/plain/);

  const asset = await app.fetch(new Request('https://local.test/no-such.css'), env, ctx);
  assert.equal(asset.status, 404);
  assert.match(asset.headers.get('content-type') || '', /text\/plain/);
});

test('404 설정 — not_found_handling과 안내 HTML 파일이 저장소에 있다', () => {
  const toml = fs.readFileSync(path.join(root, 'wrangler.toml'), 'utf8');
  assert.match(toml, /not_found_handling = "404-page"/);
  const page = fs.readFileSync(path.join(root, 'public/404.html'), 'utf8');
  assert.match(page, /<meta name="robots" content="noindex, follow"/);
  assert.match(page, /href="\/"/);
  assert.match(page, /href="\/rank"/);
  assert.doesNotMatch(page, /cdn\.tailwindcss\.com/); // 외부 의존 없이 바로 뜬다
});

// ── 4) 홈 h1 ─────────────────────────────────────────────────────────────────
test('홈 h1 — 조사가 span 안에 있어 "순위 를"로 갈라지지 않는다', () => {
  const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)[1];
  assert.match(h1, /<span[^>]*>네이버 플레이스 순위를<\/span> 바로 확인/);
  assert.doesNotMatch(h1.replace(/<[^>]+>/g, ''), /순위\s+를/);
});

let failed = 0;
(async () => {
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log('PASS', name);
    } catch (e) {
      failed++;
      console.log('FAIL', name, '\n   ', e && e.message);
    }
  }
  console.log(failed ? `${failed} failed` : `${tests.length} P0 SEO checks passed; no external requests.`);
  process.exit(failed ? 1 : 0);
})();
