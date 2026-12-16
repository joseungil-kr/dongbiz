'use strict';
/**
 * 전환 퍼널 UI 회귀 시험 (2026-12-16) — 결과 화면의 "내 매장을 AI 검색 추천에 나오게 해보세요".
 *
 * public/index.html의 인라인 스크립트를 jsdom에서 실제로 돌려 확인한다:
 *  1) 카드 가격은 서버(/api/interpiad-plans) 값으로 만들어진다(화면에 가격을 따로 적지 않는다).
 *  2) 미리보기 링크·사진이 방금 진단한 매장으로 채워진다.
 *  3) 카드를 고르면 신청 payload의 plan이 바뀐다.
 *  4) 신청 성공 시 폼이 접수 확인서(접수번호 + 인터피아드 공식 연락처)로 바뀐다.
 *  5) 서버가 거절하면 오류 문구가 보이고 버튼이 다시 눌린다.
 *
 * jsdom은 이 저장소의 의존성이 아니다(운영 번들에 넣을 이유가 없다). 없으면 SKIP한다.
 *   DONGBIZ_JSDOM=/path/to/node_modules/jsdom 로 경로를 지정할 수 있다.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const root = path.join(__dirname, '..');
const deps = process.env.DONGBIZ_DEPS || path.join(root, 'node_modules');
const esbuild = createRequire(path.join(deps, 'esbuild', 'package.json'))('esbuild');

function loadJsdom() {
  const candidates = [
    process.env.DONGBIZ_JSDOM,
    '/workspace/tmp/domtest/node_modules/jsdom',
    path.join(deps, 'jsdom'),
  ].filter(Boolean);
  for (const c of candidates) {
    try { return require(c); } catch { /* 다음 후보 */ }
  }
  return null;
}
const jsdomMod = loadJsdom();
if (!jsdomMod) {
  console.log('SKIP: jsdom 없음 — 퍼널 UI 시험은 DOM 환경에서만 돈다(DONGBIZ_JSDOM 지정 가능)');
  process.exit(0);
}
const { JSDOM } = jsdomMod;

function vm(file) {
  const output = esbuild.buildSync({
    entryPoints: [file], bundle: true, platform: 'node', format: 'cjs', write: false,
    nodePaths: [deps], logLevel: 'silent',
  }).outputFiles[0].text;
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', output)(mod, mod.exports, require);
  return mod.exports;
}

const { INTERPIAD_PLANS, INTERPIAD_CONTACT } = vm(path.join(root, 'src', 'interpiad.ts'));
const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');

// 화면 안의 FALLBACK(API 실패 시 쓰는 카드)과 서버 정의가 같은 가격을 말해야 한다.
const fallbackPrices = [...html.matchAll(/priceLabel: '([^']+)'/g)].map(m => m[1]);
assert.deepEqual(fallbackPrices, INTERPIAD_PLANS.map(p => p.priceLabel),
  'index.html의 FALLBACK 가격이 src/interpiad.ts와 같아야 한다');
const dom = new JSDOM(html, { url: 'https://dongbiz.com/?shareId=testshare1', runScripts: 'outside-only', pretendToBeVisual: true });
const { window } = dom;

// 외부 CDN(tailwind·chart.js·fontawesome)은 받지 않는다. 스크립트가 기대는 전역만 최소로 세운다.
window.Chart = function Chart() { return { destroy() {}, update() {} }; };
window.Chart.register = () => {};
window.Chart.defaults = { font: {}, plugins: {} };
window.__REPORT_ADMIN__ = false;
// jsdom에 없는 브라우저 API. 이 화면의 카드 등장 애니메이션·클립보드에만 쓰인다.
window.IntersectionObserver = class { constructor(cb) { this.cb = cb; } observe() {} unobserve() {} disconnect() {} };
window.scrollTo = () => {};
window.HTMLElement.prototype.scrollIntoView = () => {};
window.HTMLCanvasElement.prototype.getContext = () => ({
  createLinearGradient: () => ({ addColorStop() {} }), fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
  stroke() {}, fill() {}, arc() {}, clearRect() {}, fillText() {}, measureText: () => ({ width: 10 }),
  setLineDash() {}, save() {}, restore() {}, translate() {}, scale() {}, closePath() {}, quadraticCurveTo() {},
});

const sent = [];
window.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes('/api/interpiad-plans')) {
    return { ok: true, status: 200, json: async () => ({ success: true, plans: INTERPIAD_PLANS, contact: INTERPIAD_CONTACT }) };
  }
  if (u.includes('/api/interpiad-lead')) {
    const body = JSON.parse(init.body);
    sent.push(body);
    if (body.contact === 'fail') {
      return { ok: false, status: 400, json: async () => ({ error: '전화번호 또는 이메일 형식을 확인해주세요.' }) };
    }
    const plan = INTERPIAD_PLANS.find(p => p.id === body.plan);
    return { ok: true, status: 200, json: async () => ({ success: true, saved: true, leadId: 'abcdef12-3456-7890-abcd-ef1234567890', plan, contact: INTERPIAD_CONTACT }) };
  }
  return { ok: false, status: 404, json: async () => ({}) };
};

// 인라인 스크립트만 실행한다(외부 CDN 스크립트는 jsdom이 요청하지 않는다).
const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)]
  .filter(m => !/application\/ld\+json/.test(m[1]))
  .map(m => m[2]).join('\n');
window.eval(inline);

const store = {
  placeId: '2058645213', name: '백세보리밥 닭한마리', category: '한식,닭한마리',
  roadAddress: '경기 안산시 상록구 사동 1234', phone: '031-123-4567',
  placeUrl: 'https://m.place.naver.com/place/2058645213/home',
  menus: [{ name: '닭한마리', price: 28000 }], conveniences: ['주차', '단체석'],
  samplePhotos: ['https://phinf.pstatic.net/place/1.jpg', 'https://phinf.pstatic.net/place/2.jpg', 'https://phinf.pstatic.net/place/3.jpg'],
};

(async () => {
  await window.renderAiIntroFunnel(store, { targetKeyword: '안산 닭한마리 맛집', isDirectCompare: false });
  const doc = window.document;
  const box = doc.getElementById('aiIntroFunnel');
  assert.ok(!box.classList.contains('hidden'), '퍼널 섹션이 보인다');

  // 1) 서버가 준 가격으로 카드가 만들어진다
  const cards = [...box.querySelectorAll('[data-plan-card]')];
  assert.equal(cards.length, 3);
  const priceText = cards.map(c => c.querySelector('span.shrink-0').textContent.trim());
  assert.deepEqual(priceText, ['1,000원', '498,000원', '990,000원']);
  assert.match(box.textContent, /연 12회\(매월 페이지 업데이트·포스팅 1건, 동영상 1편\)/);
  assert.match(box.textContent, /검색 비노출\(noindex\) 상태/);

  // 2) 미리보기 링크·사진이 방금 진단한 매장이다
  const previewLink = [...box.querySelectorAll('a')].find(a => a.textContent.includes('미리보기 새 창으로 열기'));
  assert.equal(previewLink.getAttribute('href'), '/p/2058645213');
  assert.equal(box.querySelectorAll('[role="img"]').length, 3, '사진 3장이 미리보기 카드에 실린다');
  assert.match(box.textContent, /닭한마리 28,000원/);

  // 3) 기본 선택은 가장 저렴한 1,000원 상품
  assert.equal(doc.querySelector('input[name="interpiadPlan"]:checked').value, 'ai_intro');

  // 카드 둘째(정식 홈페이지)를 고르면 선택 표시와 payload가 함께 바뀐다
  window.selectInterpiadPlan(cards[1]);
  assert.equal(doc.querySelector('input[name="interpiadPlan"]:checked').value, 'homepage');
  assert.match(cards[1].className, /border-blue-600/);
  assert.doesNotMatch(cards[0].className, /border-blue-600/);

  // 4) 신청 → 접수 확인서
  doc.getElementById('leadContact').value = '010-1234-5678';
  doc.getElementById('leadMemo').value = '주차 안내도 넣어 주세요';
  doc.getElementById('leadAgree').checked = true;
  const form = doc.getElementById('interpiadLeadForm');
  // jsdom은 인라인 onsubmit 핸들러를 발화하지 않는다. 배선은 속성으로, 동작은 함수로 확인한다.
  assert.equal(form.getAttribute('onsubmit'), 'submitInterpiadLead(event)');
  await window.submitInterpiadLead({ preventDefault() {} });
  await new Promise(r => setTimeout(r, 30));

  assert.equal(sent.length, 1, '신청 요청이 한 번 나간다');
  // shareId는 renderGap 안에서만 채워지는 스크립트 스코프 변수라 여기서는 비어 있다
  // (진단 직후가 아닌 상태를 흉내낸 것이다). 나머지 필드가 정확한지 본다.
  const { shareId: _payloadShareId, ...payloadRest } = sent[0];
  assert.deepEqual(payloadRest, {
    storeName: '백세보리밥 닭한마리', placeId: '2058645213',
    plan: 'homepage', contact: '010-1234-5678', memo: '주차 안내도 넣어 주세요', agree: true, source: 'result',
  });
  const done = doc.getElementById('leadDone');
  assert.ok(!done.classList.contains('hidden'), '접수 확인서가 보인다');
  assert.ok(form.classList.contains('hidden'), '신청 폼은 숨는다');
  assert.match(done.textContent, /신청이 접수되었습니다/);
  assert.match(done.textContent, /정식 홈페이지 제작 · 498,000원 \/ 1년으로 접수했습니다/, '조사가 받침에 맞는다("1년로" 아님)');
  assert.match(done.textContent, /abcdef12/, '접수번호 앞 8자가 보인다');
  assert.match(done.textContent, /010-2490-0555/);
  const links = [...done.querySelectorAll('a')].map(a => a.getAttribute('href'));
  assert.ok(links.includes('tel:01024900555'));
  assert.ok(links.includes('mailto:interpiad@gmail.com'));
  assert.ok(links.includes('https://interpiad.com'));

  // 5) 서버 거절 → 오류 문구 + 다시 누를 수 있다
  await window.renderAiIntroFunnel(store, { targetKeyword: '', isDirectCompare: false });
  doc.getElementById('leadContact').value = 'fail';
  doc.getElementById('leadAgree').checked = true;
  await window.submitInterpiadLead({ preventDefault() {} });
  await new Promise(r => setTimeout(r, 30));
  const msg = doc.getElementById('leadFormMsg');
  assert.match(msg.textContent, /형식을 확인해주세요/);
  assert.equal(doc.getElementById('leadSubmitBtn').disabled, false, '실패하면 버튼이 다시 살아난다');

  // 6) 관리자 리포트 모드(/admin/:shareId/report)에서는 판매 카드를 만들지 않는다.
  //    IS_REPORT는 스크립트 평가 시점의 전역으로 정해지므로 별도 문서에서 확인한다.
  const dom2 = new JSDOM(html, { url: 'https://dongbiz.com/admin/abcdef12/report', runScripts: 'outside-only' });
  dom2.window.__REPORT_SHARE_ID__ = 'abcdef12';
  dom2.window.__REPORT_ADMIN__ = true;
  dom2.window.Chart = window.Chart;
  dom2.window.IntersectionObserver = window.IntersectionObserver;
  dom2.window.fetch = window.fetch;
  dom2.window.eval(inline);
  await dom2.window.renderAiIntroFunnel(store, { targetKeyword: '안산 닭한마리 맛집' });
  assert.ok(dom2.window.document.getElementById('aiIntroFunnel').classList.contains('hidden'),
    '관리자 리포트에는 판매 카드가 없다');

  console.log('전환 퍼널 UI 시험 통과: 서버 가격 카드·미리보기 연결·플랜 선택·접수 확인서·오류 처리·리포트 제외');
})().catch(err => { console.error(err); process.exit(1); });
