# AI 소개페이지 전환 퍼널 · 인터피아드 패키지 신청 (2026-12-16)

진단 결과 화면에 **"내 매장을 AI 검색 추천에 나오게 해보세요"** 구간을 넣고, 진단에 쓰인 매장 정보로
만든 `/p/{placeId}` 미리보기를 상품으로 보여준 뒤, 인터피아드 3개 패키지 신청을 받는다.

## 1. 상품 (src/interpiad.ts가 원본)

| id | 이름 | 가격 | 기간·횟수 표기 |
|---|---|---|---|
| `ai_intro` | AI 소개페이지 개설 | 1,000원 | 1페이지 · 1회 |
| `homepage` | 정식 홈페이지 제작 | 498,000원 | 1년 (연 12회 업데이트 = 매월 1회) |
| `full` | 풀패키지 (홈페이지+블로그+정적페이지+동영상) | 990,000원 | 1년 · **연 12회(매월 페이지 업데이트·포스팅 1건, 동영상 1편)** |

- 화면은 가격을 직접 적지 않고 `GET /api/interpiad-plans` 응답으로 카드를 만든다(서버 실패 시에만
  `index.html`의 FALLBACK 사용). 두 곳의 가격이 어긋나지 않게 `tests/funnel-dom.cjs`가 검사한다.
- 신청 시점 금액을 `interpiad_leads.plan_price`에 저장한다 — 나중에 가격이 바뀌어도 그때 얼마에
  신청했는지가 남는다.

## 2. 안전 설계 (저작권·영업방해)

- 미리보기는 **`noindex,nofollow`** — 메타 태그 + `/p/*` 응답 헤더 `X-Robots-Tag` 이중으로 막는다.
- 미리보기 화면 상단에 "미리보기 페이지입니다 / 검색엔진에 등록되지 않은 상태"를 적고,
  하단 CTA에도 "정식 공개 신청"이라고 쓴다. 정식 공개는 신청·확인 후 사람이 진행한다.
- 사진은 2026-09-10 "페이지에 사진을 싣지 않는다" 결정을 **미리보기 한정으로 되돌린 것**이다
  (당시 결정은 색인되는 정식 페이지 기준). 화면에 실은 사진만 구조화 데이터(`image`)에 신고한다.
- 사진 URL은 `https://`만 싣는다(깨진 이미지·혼합 콘텐츠 방지).

## 3. API

- `GET /api/interpiad-plans` — 상품·연락처(캐시 10분)
- `POST /api/interpiad-lead` — 신청 접수
  - 검증: 매장명(1~80자) · 플랜 id · 연락처(전화 9~11자리 또는 이메일) · placeId 형식 · shareId 형식 ·
    개인정보 수집 동의(필수)
  - 저장: `interpiad_leads` (테이블이 없으면 첫 신청 때 자동 생성 — 마이그레이션 미적용 상태 대비)
  - 알림: 텔레그램 + 구글시트(`type: interpiad_lead`) — 저장 실패해도 알림은 나간다
  - 한도: 같은 IP 하루 20건
  - 응답: `leadId`, `saved`, `plan`, `contact`(010-2490-0555 / interpiad@gmail.com / https://interpiad.com)

## 4. 미리보기(/p/{placeId}) 보강

- 수집 사진 최대 5장 갤러리(첫 장만 eager, 나머지 lazy)
- 핵심 Q&A: 위치·주차·메뉴·영업시간·예약·편의시설 — **데이터가 있는 항목만** 질문을 만든다
- 구조화 데이터: `LocalBusiness`(+`image`) + `FAQPage` — 화면의 `<details>`와 같은 문장을 쓴다
- 하단 CTA: 정식 공개 신청(interpiad.com) · 전화 상담

## 5. 시험

```
cd worker && node --experimental-sqlite tests/interpiad-lead.cjs
            node --experimental-sqlite tests/minisite-preview.cjs
            node --experimental-sqlite tests/funnel-dom.cjs   # jsdom 필요(없으면 SKIP)
```

- `interpiad-lead.cjs`: 상품 3종 가격·표기, 정상 신청 저장, 테이블 자동 생성, 우회 요청 8종 거부,
  DB 장애 시 접수 유지, IP 한도, 알림 문구 줄바꿈 무력화
- `minisite-preview.cjs`: noindex, 사진 5장, JSON-LD image 일치, Q&A 동기화, 빈 데이터 회피, https만
- `funnel-dom.cjs`: 서버 가격 카드, 미리보기 연결, 플랜 선택, 신청 → 접수 확인서, 오류 처리, 리포트 제외
- 기존 11종(collection·search·failures·resolve-url·cache-db·ordered-list·rank-observation·
  rank-public-summary·ai-rank·ai-hero-prompt·ai-notify) 전부 통과
- `wrangler deploy --dry-run` 성공(1,100 KiB / gzip 199 KiB)

## 6. 배포·라이브 검증 (2026-12-16 20:30 KST)

배포 경로: `git push origin master` → Cloudflare Workers Builds 자동 배포(푸시 후 약 50초에 라이브 반영 확인).

| 커밋 | 내용 |
|---|---|
| `0a941e4` | 퍼널·API·미리보기 보강·시험 3종 |
| `24c4829` | 미리보기 Q&A 조사(은/는) 수정 |
| `25bbab9` | 네이버 썸네일 축소(`?type=f300_300`)·카드 레이아웃 |
| `004aee3` | 사진 `referrerpolicy="no-referrer"`(blogfiles 403 회피) |
| `52e15d1` | 안심번호(0507-…) 등 실제 전화번호 형식 허용 |
| `4745c71` | 접수 문장 조사(1년으로) 수정 |

라이브 확인(실측):

- `GET https://dongbiz.com/api/interpiad-plans` → 200, 상품 3종·연락처
- `GET https://dongbiz.com/p/2058645213` → 200, **`x-robots-tag: noindex, nofollow`** + 메타 noindex, 사진 5장, FAQ 5문항, LocalBusiness+FAQPage
- 결과 화면(`/?shareId=ri44kv12`)에 퍼널 렌더 → 미리보기 3장·인라인 iframe·카드 3종·신청 폼
- 실제 신청 1건: 접수번호 `a5e47dad`, “정식 홈페이지 제작 · 498,000원 / 1년으로 접수”, 공식 연락처 3종 노출
- D1(`dongbiz-db`) `interpiad_leads` 테이블이 첫 신청 때 자동 생성 → 정상 저장 확인 후 **시험 리드 2건 삭제(잔여 0건)**
- 라우트 스모크: `/`, `/llms.txt`, `/rank`, `/cost`, `/api/ai/keywords`, `/p/{id}` 전부 200

스크린샷(REPORTS/):

- `ai-intro-funnel-funnel-20261216.png` — 퍼널 상단(사진·요약·카드)
- `ai-intro-funnel-iframe-20261216.png` — “여기서 바로 보기” 인라인 미리보기
- `ai-intro-funnel-form-20261216.png` — 패키지 카드·신청 폼
- `ai-intro-funnel-done-20261216.png` — 접수 확인서(캡처 시점 문구 “1년로” → 이후 “1년으로”로 수정, 시험이 고정)

### 라이브에서 발견해 고친 것

1. **안심번호 거부**: 신청 폼이 네이버 안심번호(`0507-1342-1035`, 12자리)를 기본값으로 채우는데 서버가 11자리까지만 받아 신청이 거부되였다. 실제 형식(8~13자리, 1588·0507 포함)으로 고침.
2. **blogfiles 사진 빈 칸**: `blogfiles.pstatic.net` 사진은 Referer가 있으면 403. `referrerpolicy="no-referrer"`를 붙여 해결(창의 배경이미지로는 지정 불가 → `<img>`로 전환).
3. **모바일 무게**: Naver 원본 사진이 장당 8~9MB. `?type=f300_300`으로 197KB까지 줄임.
4. **조사 오타**: “닭한마리은 / 1년로” → “닭한마리는 / 1년으로” (받침 판정 헬퍼).

## 7. 남은 것

- 텔레그램·구글시트 알림은 코드 경로를 연결했고, 시험 신청 2건이 해당 채널로 발송되였다(실제 수신 여부는 이 환경에서 확인 불가).
- 정식 공개(noindex 해제)는 이번 작업 범위 밖이다. 신청 확인 → 사진·정보 권리 확인 → `minisite.ts`의 NOINDEX와 `/p` 라우트 헤더를 걷어내는 별도 단계로 진행해야 한다.
- 결제 연동은 없다. 접수만 받고 상담 후 안내하는 흐름이다.

