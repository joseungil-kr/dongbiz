'use strict';
/**
 * AI 소개페이지 미리보기(/p/{placeId}) 회귀 시험 (2026-12-16).
 *
 * 확인하는 것:
 *  1) 전 페이지가 noindex, nofollow다 — 사진·정보가 색인되면 권리 문제가 생긴다.
 *  2) 수집된 사진이 실제로 렌더되고, 화면에 실린 사진만 구조화 데이터(image)에 신고된다.
 *  3) 핵심 Q&A가 화면(<details>)과 FAQPage 구조화 데이터에서 **같은 문장**으로 나온다.
 *  4) 데이터가 없는 항목의 질문·섹션은 만들지 않는다(빈 자리를 문구로 때우면 템플릿이 된다).
 *  5) 미리보기에서 정식 공개 신청(인터피아드)으로 가는 길이 있다.
 *
 * 네이버 요청은 없다 — 렌더 함수에 고정 store 객체를 넣는다.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const root = path.join(__dirname, '..');
const deps = process.env.DONGBIZ_DEPS || path.join(root, 'node_modules');
const esbuild = createRequire(path.join(deps, 'esbuild', 'package.json'))('esbuild');

function vm(file) {
  const output = esbuild.buildSync({
    entryPoints: [file], bundle: true, platform: 'node', format: 'cjs', write: false,
    nodePaths: [deps], logLevel: 'silent',
  }).outputFiles[0].text;
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', output)(mod, mod.exports, require);
  return mod.exports;
}

const { renderMiniHome, renderMiniTopic, buildFaq, josa, photoSrc } = vm(path.join(root, 'src', 'minisite.ts'));

const PHOTOS = [
  'https://phinf.pstatic.net/place/1.jpg',
  'https://phinf.pstatic.net/place/2.jpg',
  'https://phinf.pstatic.net/place/3.jpg',
  'https://phinf.pstatic.net/place/4.jpg',
  'https://phinf.pstatic.net/place/5.jpg',
];

const full = {
  placeId: '2058645213',
  name: '백세보리밥 닭한마리',
  category: '한식,닭한마리',
  roadAddress: '경기 안산시 상록구 사동 1234',
  directions: '상록수역 2번 출구에서 도보 5분, 건물 뒤편 주차장 이용',
  phone: '031-123-4567',
  placeUrl: 'https://m.place.naver.com/place/2058645213/home',
  coordinates: { x: '126.85', y: '37.28' },
  description: '닭한마리를 주력으로 하는 매장입니다. 매일 아침 닭을 손질해서 국물을 냅니다. 단체석이 있어 모임 장소로도 많이 찾으십니다.',
  keywordList: ['닭한마리', '안산 맛집', '단체 모임'],
  topRepKeywords: [{ keyword: '국물이 진해요', count: 12 }, { keyword: '친절해요', count: 9 }],
  menus: [{ name: '닭한마리', price: 28000, isRecommend: true }, { name: '칼국수 사리', price: 3000 }],
  conveniences: ['주차', '단체석', '포장', '예약'],
  paymentMethods: ['카드', '현금'],
  samplePhotos: PHOTOS,
  seoMetrics: { isBizHourMissing: false, hasTalktalk: true },
};

const topics = [
  { slug: 'menu', query: '백세보리밥 닭한마리 메뉴', title: '백세보리밥 닭한마리 메뉴와 가격', render: () => '<p>메뉴 안내</p>' },
];

const html = renderMiniHome(full, topics);

// 1) noindex — 사진을 싣는 대신 색인은 절대 되지 않는다
assert.match(html, /<meta name="robots" content="noindex,nofollow">/);

// 2) 사진 렌더 + 구조화 데이터 일치
const imgCount = (html.match(/<img /g) || []).length;
assert.equal(imgCount, 5, '수집 사진 5장이 모두 렌더된다');
assert.match(html, /alt="백세보리밥 닭한마리 사진 1"/);
assert.match(html, /<img src="https:\/\/phinf\.pstatic\.net\/place\/1\.jpg"[^>]*loading="eager"/);
assert.match(html, /loading="lazy"[^>]*referrerpolicy="no-referrer"/, 'Referer가 있으면 403나는 blogfiles 사진 때문에 no-referrer가 필요하다');

const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
const business = blocks.find(b => b['@type'] === 'LocalBusiness');
const faqLd = blocks.find(b => b['@type'] === 'FAQPage');
assert.ok(business, 'LocalBusiness 구조화 데이터가 있다');
assert.deepEqual(business.image, PHOTOS, '화면에 실린 사진과 같은 목록을 신고한다');
assert.equal(business.telephone, '031-123-4567');

// 3) Q&A: 화면과 구조화 데이터가 같은 문장
assert.ok(faqLd, 'FAQPage 구조화 데이터가 있다');
const faq = buildFaq(full);
assert.ok(faq.length >= 5, '데이터가 있으면 질문이 5개 이상 만들어진다');
assert.equal(faqLd.mainEntity.length, faq.length);
faq.forEach((f, i) => {
  assert.equal(faqLd.mainEntity[i].name, f.q);
  assert.equal(faqLd.mainEntity[i].acceptedAnswer.text, f.a);
  assert.ok(html.includes(f.q.replace(/&/g, '&amp;')), '화면에도 같은 질문이 보인다: ' + f.q);
});
assert.equal(faq.filter(f => /주차/.test(f.q)).length, 1);
assert.match(faq[0].q, /^백세보리밥 닭한마리는 어디에 있나요\?$/, '받침 없는 상호에는 "는"');
assert.equal(josa('생선구이', '은', '는'), '는');
assert.equal(josa('백반집', '은', '는'), '은');
assert.equal(josa('우리집 (2호점)', '이', '가'), '이', '괄호를 건너뛰고 마지막 글자로 판단');
assert.equal(josa('Cafe 24', '이', '가'), '가', '영문·숫자로 끝나면 기본형');
assert.equal(faq.filter(f => /영업시간/.test(f.q)).length, 1, '영업시간이 등록된 매장만 질문을 만든다');
assert.equal(faq.filter(f => /예약/.test(f.q))[0].a.includes('톡톡'), true, '톡톡 연동은 답에 반영');

// 4) 미리보기 → 정식 공개 신청 경로
assert.match(html, /https:\/\/interpiad\.com/);
assert.match(html, /tel:01024900555/);
assert.match(html, /noindex\)입니다/);

// 5) 하위 페이지도 noindex
const topicHtml = renderMiniTopic(full, topics[0], topics);
assert.match(topicHtml, /<meta name="robots" content="noindex,nofollow">/);

// 6) 데이터가 없으면 섹션·질문을 만들지 않는다
const bare = {
  placeId: '1234567', name: '정보없는가게', category: '', roadAddress: '', directions: '',
  phone: '', placeUrl: 'https://m.place.naver.com/place/1234567/home',
  description: '', keywordList: [], topRepKeywords: [], menus: [], conveniences: [],
  paymentMethods: [], samplePhotos: [], seoMetrics: {},
};
const bareHtml = renderMiniHome(bare, []);
assert.equal((bareHtml.match(/<img /g) || []).length, 0, '사진이 없으면 img 태그도 없다');
const bareBlocks = [...bareHtml.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
assert.equal(bareBlocks.find(b => b['@type'] === 'FAQPage'), undefined, '답할 데이터가 없으면 FAQPage도 없다');
assert.equal(bareBlocks.find(b => b['@type'] === 'LocalBusiness').image, undefined, '사진이 없으면 image를 신고하지 않는다');
assert.equal((bareHtml.match(/자주 묻는 질문/g) || []).length, 0);
assert.equal(buildFaq(bare).length, 0);

// 사진 URL이 https가 아니면 싣지 않는다(혼합 콘텐츠·깨진 이미지 방지)
const unsafe = renderMiniHome({ ...full, samplePhotos: ['javascript:alert(1)', 'http://insecure/x.jpg', PHOTOS[0]] }, []);
assert.equal((unsafe.match(/<img /g) || []).length, 1);
assert.match(unsafe, /phinf\.pstatic\.net\/place\/1\.jpg/);

// 사진 URL은 https만, 네이버 원본 이미지는 목록용으로 줄여서 싣는다(8.9MB → 197KB 실측).
assert.equal(photoSrc('https://ldb-phinf.pstatic.net/a/b.jpg'), 'https://ldb-phinf.pstatic.net/a/b.jpg?type=f300_300');
assert.equal(photoSrc('https://blogfiles.pstatic.net/a/b.jpg/1089x788'), 'https://blogfiles.pstatic.net/a/b.jpg/1089x788');
assert.equal(photoSrc('https://ldb-phinf.pstatic.net/a/b.jpg?x=1'), 'https://ldb-phinf.pstatic.net/a/b.jpg?x=1');
assert.match(renderMiniHome({ ...full, samplePhotos: ['https://ldb-phinf.pstatic.net/a/b.jpg'] }, []), /b\.jpg\?type=f300_300/);

console.log('AI 소개페이지 미리보기 시험 통과: noindex·사진 5장·JSON-LD 일치·Q&A 동기화·빈 데이터 회피·신청 CTA·썸네일 축소');
