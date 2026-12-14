'use strict';
/**
 * 메인 첫 화면 'AI용 프롬프트 복사' 회귀 시험 (2026-12-14).
 *
 * 확인하는 것:
 *  1) 무료진단 검색창(step1Card) 안, 배지 줄 바로 아래에 복사 버튼과 /llms.txt 링크가 있다.
 *  2) 범용 프롬프트가 어떤 AI든 따라갈 수 있게 llms.txt → place → keywords → rank 순서를 안내한다.
 *  3) 검색창에 입력한 상호가 클릭 시점에 프롬프트에 들어가고, 비어 있으면 자리표시자가 들어간다.
 *  4) 복사 성공 시 버튼이 "복사했습니다"로 바뀌고, 실패하면 textarea fallback을 탄다.
 *  5) 첫 조회 기억 + 순위 변동·지표 증감 원인 분석 + "2일에 한 번(이틀마다)" 보고 톤 지침과
 *     보고서 맨 아래 매장 상세(/p/{place_id})·컨설팅(/ads) 출처 링크 지침이 프롬프트에 있다.
 *  6) 결과 화면 맨 아래는 이메일 신청 폼이 아니라 2일 주기 AI 방문 유도(aiVisitBox)다.
 *
 * jsdom 없이 index.html의 <script>에서 필요한 함수만 떼어 vm에서 실행한다(정적 페이지 계약 검사).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

/** 이름으로 함수 선언 하나를 중괄호 짝을 세어 떼어낸다. */
function extractFunction(name) {
  const start = html.indexOf('function ' + name + '(');
  assert.ok(start > -1, 'index.html에 ' + name + ' 함수가 있어야 한다');
  // 앞에 async가 붙은 함수는 그 키워드까지 함께 떼어낸다(아니면 vm에서 await 구문 오류).
  const withAsync = html.slice(Math.max(0, start - 6), start) === 'async ' ? start - 6 : start;
  const open = html.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') {
      depth--;
      if (depth === 0) return html.slice(withAsync, i + 1);
    }
  }
  throw new Error('unbalanced braces in ' + name);
}

/** const NAME = [ ... ]; 형태의 배열 상수를 떼어낸다. */
function extractConstArray(name) {
  const start = html.indexOf('const ' + name + ' = [');
  assert.ok(start > -1, 'index.html에 ' + name + ' 상수가 있어야 한다');
  const open = html.indexOf('[', start);
  let depth = 0;
  for (let i = open; i < html.length; i++) {
    if (html[i] === '[') depth++;
    else if (html[i] === ']') {
      depth--;
      if (depth === 0) return html.slice(start, i + 2) + ';';
    }
  }
  throw new Error('unbalanced brackets in ' + name);
}

(async () => {
  // 1) 첫 화면 배치 — step1Card 안, 배지(설치 불필요 …) 다음, 안내 토글 앞
  const cardStart = html.indexOf('id="step1Card"');
  const guideStart = html.indexOf('id="inputGuideDetails"');
  assert.ok(cardStart > -1 && guideStart > cardStart, '히어로 입력 카드와 안내 토글 순서');
  const hero = html.slice(cardStart, guideStart);
  const badgeAt = hero.indexOf('매장 비교 리포트');
  const btnAt = hero.indexOf('id="heroAiPromptBtn"');
  assert.ok(badgeAt > -1 && btnAt > badgeAt, '복사 버튼은 무료진단 배지 바로 아래에 온다');
  assert.match(hero, /AI용 프롬프트 복사/, '버튼 라벨');
  assert.match(hero, /onclick="copyHeroAiPrompt\(this\)"/, '클릭 핸들러');
  assert.match(hero, /href="\/llms\.txt"/, 'AI용 안내 링크');
  assert.match(hero, /피클·ChatGPT·Claude·Gemini/, '어떤 AI든 쓸 수 있다는 안내');
  assert.match(hero, /no-print/, '인쇄·PDF 리포트에는 나오지 않는다');

  // 2) 프롬프트 생성 — 빈 입력이면 자리표시자, 입력하면 그 값
  const ctx = { URLSearchParams, location: { origin: 'https://dongbiz.com' }, setTimeout: () => 0, prompt: () => {} };
  vm.createContext(ctx);
  vm.runInContext([extractConstArray('AI_REPORT_STYLE'), extractFunction('buildHeroAiPrompt'), extractFunction('aiRankApiUrl')].join('\n'), ctx);

  const blank = ctx.buildHeroAiPrompt('', '');
  for (const needle of [
    'https://dongbiz.com/llms.txt',
    'https://dongbiz.com/api/ai/place?query=',
    'https://dongbiz.com/api/ai/keywords',
    'https://dongbiz.com/api/ai/rank?keyword=',
    'place.rank', 'place.change', 'sampledPlaces', 'observedAtKst',
    '[내 매장 상호 또는 플레이스 번호]',
    '[목표 키워드]',
    '2일에 한 번',
    '이틀마다',
    'https://dongbiz.com/p/{place_id}',
    'https://dongbiz.com/ads',
    '10분 캐시',
    '기존 순위',
    '영수증 리뷰',
    '모니터링',
    '전화번호는 저장하지 않아',
  ]) {
    assert.ok(blank.includes(needle), '범용 프롬프트에 ' + needle + ' 안내가 있어야 한다');
  }
  assert.ok(blank.indexOf('llms.txt') < blank.indexOf('/api/ai/place'), 'llms.txt를 먼저 읽는다');
  assert.ok(blank.indexOf('/api/ai/place') < blank.indexOf('/api/ai/rank'), '매장 → 순위 순서');
  assert.match(blank, /visitorReviewsDelta/, '지표 증감 필드로 원인을 판단하게 한다');
  assert.match(blank, /기억/, '첫 조회 값을 기억하게 한다');

  const typed = ctx.buildHeroAiPrompt('백세보리밥', '안산 닭한마리 맛집');
  assert.ok(typed.includes('백세보리밥'), '검색창에 입력한 상호가 프롬프트에 들어간다');
  assert.ok(typed.includes('안산 닭한마리 맛집'), '키워드 입력도 반영된다');
  assert.equal(typed.includes('[내 매장 상호 또는 플레이스 번호]'), false, '입력했으면 자리표시자를 빼다');

  const phone = ctx.buildHeroAiPrompt('0507-1342-1035', '');
  assert.match(phone, /전화번호만 있음 — 이 번호의 매장 상호를 나에게 먼저 물어봐/, '전화번호만 있으면 상호를 묻게 한다');

  // 3) 결과 화면 프롬프트도 같은 보고 톤·llms.txt·출처 링크 안내를 쓴다
  vm.runInContext([extractFunction('buildAiPrompt')].join('\n'), ctx);
  const resultPrompt = ctx.buildAiPrompt({ name: '백세보리밥', placeId: '2058645213' }, '안산 닭한마리 맛집');
  for (const needle of ['llms.txt', '/api/ai/rank?keyword=', 'visitorReviewsDelta', 'blogReviewsDelta', '기존 순위', '모니터링', '10분 캐시', '이틀마다', 'https://dongbiz.com/p/{place_id}', 'https://dongbiz.com/ads']) {
    assert.ok(resultPrompt.includes(needle), '결과 화면 프롬프트에 ' + needle + ' 안내가 있어야 한다');
  }
  assert.equal(/매일/.test(resultPrompt.replace('매일 볼 필요는 없어', '')), false, '결과 화면 프롬프트는 매일 조회를 시키지 않는다');

  // 3-1) 결과 화면 맨 아래: 이메일 폼 대신 2일 주기 AI 방문 유도
  assert.equal(html.includes('reportEmailForm'), false, '이메일 신청 폼은 UI에서 걷어낸다');
  assert.match(html, /id="aiVisitBox"/, 'AI 방문 유도 블록이 그 자리를 대신한다');
  assert.match(html, /function renderAiVisitCta\(my, keyword\)/, '블록은 진단 결과로 채운다');
  assert.match(html, /renderAiVisitCta\(my, data\.isDirectCompare/, 'Gap 렌더링에서 호출한다');
  assert.match(html, /이 순위, 2일에 한 번 AI 비서가 대신 확인합니다/, '2일 주기 제목');
  assert.match(html, /onclick="copyAiPrompt\(this\)"/, '같은 프롬프트를 복사하는 버튼');
  assert.match(html, /href="\/llms\.txt"/, 'llms.txt 링크');
  assert.match(html, /dongbiz\.com\/p\/\$\{my\.placeId\}/, '매장 상세 페이지 링크');
  assert.match(html, /AI 비서에게 이틀마다 순위 받아보기/, '상단 AI 카드도 이틀마다 문구');
  assert.match(html, /어떤 AI든 붙여넣으면 2일에 한 번 순위를/, '첫 화면 안내도 2일에 한 번');

  // 4) 복사 동작 — 성공 피드백과 fallback
  let copied = null;
  ctx.navigator = { clipboard: { writeText: async (t) => { copied = t; } } };
  ctx.document = {
    getElementById: (id) => ({ value: id === 'storeInput' ? '백세보리밥' : '' }),
    createElement: () => ({ setAttribute() {}, select() {}, remove() {}, style: {} }),
    body: { appendChild() {} },
    execCommand: () => true,
  };
  vm.runInContext([extractFunction('copyTextWithFeedback'), extractFunction('copyHeroAiPrompt')].join('\n'), ctx);
  const btn = { innerHTML: '<i class="fa-regular fa-copy"></i> AI용 프롬프트 복사', dataset: {} };
  const ok = await ctx.copyHeroAiPrompt(btn);
  assert.equal(ok, true);
  assert.ok(copied.includes('백세보리밥'), '클립보드에 검색창 상호가 들어간 프롬프트가 쓰인다');
  assert.match(btn.innerHTML, /복사했습니다/, '복사 후 피드백 문구');
  assert.equal(btn.dataset.prompt, copied, '복사한 원문을 버튼에 남긴다');

  // clipboard API가 없는 환경(http)에서는 textarea fallback으로도 성공 처리
  ctx.navigator = { clipboard: { writeText: async () => { throw new Error('denied'); } } };
  const btn2 = { innerHTML: 'AI용 프롬프트 복사', dataset: {} };
  assert.equal(await ctx.copyHeroAiPrompt(btn2), true);
  assert.match(btn2.innerHTML, /복사했습니다/);

  console.log(JSON.stringify({
    heroPlacement: 'step1Card > 배지 아래',
    promptOrder: ['llms.txt', '/api/ai/place', '/api/ai/keywords', '/api/ai/rank'],
    placeholders: ['[내 매장 상호 또는 플레이스 번호]', '[목표 키워드]'],
    typedReflected: '백세보리밥',
    copyFeedback: '복사했습니다',
    fallback: 'textarea+execCommand',
    reportTone: '기존 순위 → 현재 순위 → 원인 지표 → 2일에 한 번 모니터링',
    cadence: '2일에 한 번(이틀마다)',
    sourceLink: 'https://dongbiz.com/p/{place_id} 또는 /ads',
    bottomCta: 'aiVisitBox (이메일 폼 제거)',
  }, null, 2));
})().catch(err => { console.error(err); process.exitCode = 1; });
