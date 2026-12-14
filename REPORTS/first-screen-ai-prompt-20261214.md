# 동네장사 첫 화면 'AI용 프롬프트 복사' + 지표 증감 API (2026-12-14)

사용자 지시: "무료진단 검색창 아래에 'AI용 프롬프트 복사' 기능 넣고 복사버튼 배치. 어떤 AI든
프롬프트 넣어서 주기적 조회 가능하게 해줘. 내 CF GH 사용량 과부하 되지 않는 한도에서 잘 돌아가게"
추가 지시: 첫 조회 값을 AI가 기억해 두고, 다음 조회부터 "기존 순위 OO위 → O위 상승한 OO위,
영수증 리뷰 증가 O건이 원인으로 판단, 매일 추이 모니터링" 톤으로 보고.

배포: `32f7018` → `f19a77a` (master) → Cloudflare Workers Builds 자동배포. 라이브 확인 완료.
직전 배포 `2e6bcd2`(AI JSON API·llms.txt·결과 화면 카드) 위에 얹었다.
(`a4cd93b`는 이 문서·스크린샷 커밋)

## 1. 첫 화면 UI

`worker/public/index.html` — 히어로 `#step1Card`(무료진단 검색창 카드) 안, 배지 줄 바로 아래에
한 줄짜리 컴팩트 블록 `#heroAiPromptRow`를 넣었다(첫 화면 스크롤 없이 보임, `no-print`).

- `#heroAiPromptBtn` "AI용 프롬프트 복사" → `copyHeroAiPrompt(this)`
- 옆 안내: "피클·ChatGPT·Claude·Gemini 등 어떤 AI든 붙여넣으면 매일 순위를 확인해 줍니다 · AI용 안내(/llms.txt)"
- 클릭 시 버튼이 2초간 "복사했습니다"로 바뀐다. `navigator.clipboard` 실패 시 textarea+`execCommand`,
  그것도 실패하면 프롬프트 창에 원문 표시(`copyTextWithFeedback` 공통 함수 — 결과 화면 카드도 같은 함수 사용).
- 검색창(`#storeInput`)에 상호·전화번호를 미리 입력해 두면 클릭 시점 값이 프롬프트의 "내 매장"에 들어간다.
  비어 있으면 `[내 매장 상호 또는 플레이스 번호]`, `[목표 키워드]` 자리표시자.

## 2. 범용 프롬프트 (어떤 AI든)

`buildHeroAiPrompt(storeText, keywordText)`가 만드는 순서:

1. `https://dongbiz.com/llms.txt` 를 먼저 읽고 규칙대로 조회
2. `GET /api/ai/place?query={상호}` → `place_id` 확정 (후보 여럿이면 주소로 선택)
   - 검색창 값이 전화번호뿐이면(API는 연락처를 저장하지 않음) AI가 상호를 먼저 물어보도록 프롬프트에 표시.
     `lookupPlace`도 전화번호 형태를 `PHONE_NOT_SUPPORTED`(400)로 돌려주어 이름 LIKE 조회로 흘리지 않는다(DB 쿼리 0).
3. `GET /api/ai/keywords` 로 공개 키워드 확인 → 목표 키워드가 없으면 사용자에게 확인
4. `GET /api/ai/rank?keyword=&place_id=` → `place.rank`, `previousRank`·`change`, `sampledPlaces`, `observedAtKst`
5. 매일 오전 9시 반복(사용자가 다른 주기를 말하면 그 주기), 처음이면 즉시 1회
6. 부하 예절: 필요한 키워드만, 같은 요청 연속 호출 금지(10분 캐시), `/api/gap` 같은 실시간 수집 API 사용 금지
7. "동네장사 관측 스냅샷이며 네이버 실시간 순위가 아니다"를 항상 병기

보고 톤 지침(첫 화면·결과 화면·`/llms.txt` 공통):
"처음 조회면 `visitorReviews`(방문자·영수증), `blogReviews`(블로그), `photoCount`, `voteCount`,
`reviewScore`와 `rank`를 기억해 두고, 이후 `previousRank`·`change`·`visitorReviewsDelta`·
`blogReviewsDelta`·`photoCountDelta`·`voteCountDelta`를 근거로
'기존 순위 14위, 현재 순위 2위 상승한 12위입니다. 영수증 리뷰 증가 3건이 상승의 원인으로
판단됩니다. 매일 추이를 계속해서 모니터링하겠습니다.' 톤으로 보고. 변동이 없으면 한 줄로."

## 3. API 보강 — 직전 배치 지표 증감

`worker/src/ai-rank.ts` — `place`와 `ranking` 각 항목에 추가:

`previousVisitorReviews`, `visitorReviewsDelta`, `previousBlogReviews`, `blogReviewsDelta`,
`previousPhotoCount`, `photoCountDelta`, `previousVoteCount`, `voteCountDelta`

최신·직전 두 배치를 이미 `WHERE keyword=? AND collected_at IN (?,?)`로 읽어 오므로 **추가 D1 쿼리 0**.
직전 배치에 없던 매장은 delta를 0으로 꾸미지 않고 null로 둔다(오해 방지).

## 4. 부하 보호

- 네 엔드포인트 모두 `caches.default` 10분 캐시(`/llms.txt` 1시간) — 실측 `Cache-Control` 확인.
- `/api/ai/rank`·`/api/ai/place`의 404(공개 전·미저장)만 **2분 negative 캐시**. 오타·미공개 키워드를
  반복 호출하는 AI가 D1을 계속 읽지 않게 하면서, 새 진단 매장은 2분 안에 열린다. 400·500은 캐시 안 함.
- AI 엔드포인트는 네이버 실시간 수집을 하지 않는다. `lookupPlace`는 `places`·`search_histories`만,
  `buildAiRank`는 `rank_public_summary`·`rank_snapshots`만 읽는다.
- `rank_snapshots` 전체 스캔 없음: 테스트가 24개 쿼리 전부 `keyword=?` SEARCH임을 검사.
- GitHub Actions 워크플로 **0개**. 배포는 Workers Builds만 사용(GH Actions 사용량 소모 없음).

## 5. 라이브 검증 (2026-12-14 16:00 KST)

| 항목 | 결과 |
| --- | --- |
| `GET /` | 200, 첫 화면에 `#heroAiPromptBtn`/`AI용 프롬프트 복사` 노출 |
| 버튼 클릭 | "복사했습니다" 0.1초 내 전환. 브라우저의 클립보드 readText 권한은 거부되어 직접 읽지는 못했고, writeText에 넘긴 원문(`dataset.prompt`)으로 내용 확인(검색창 `백세보리밥`/전화번호 반영 모두) |
| `GET /llms.txt` | 200, `text/plain`, `max-age=3600`, 증감 필드·첫 화면 안내·보고 톤 반영 |
| `GET /api/ai/keywords` | 200, `max-age=600` |
| `GET /api/ai/place?query=백세보리밥` | 200, `max-age=600`, 후보 2곳 |
| `GET /api/ai/place?query=없는가게…` | 404, `max-age=120` (negative) |
| `GET /api/ai/place?query=0507-1342-1035` | 400 `PHONE_NOT_SUPPORTED`, 상호로 다시 묻는 힌트 |
| `GET /api/ai/rank?keyword=안산 닭한마리 맛집&place_id=2058645213` | 200, `max-age=600` |
| `GET /api/ai/rank?keyword=한번만` | 404 `NOT_PUBLIC`, `max-age=120` |

실측 순위 데이터: 백세보리밥 닭한마리(2058645213), `rank 8`, `previousRank 10`(상승 2칸),
`visitorReviews 43` ← `previousVisitorReviews 38` (`visitorReviewsDelta +5`),
`blogReviews 166` = previous 166 (`blogReviewsDelta 0`), 관측 2026-12-13 05:00 KST, 표본 38곳.
이 배치의 `voteCount`·`photoCount`·`reviewScore` 컬럼은 수집 시 비어 있어 null로 내려간다(값을 만들지 않음).

스크린샷: `REPORTS/first-screen-ai-prompt-20261214.png`(최종 빌드, `browser/dongbiz-hero-ai-prompt-final-2026-12-14-160158.png`).
첫 배포 캡처도 `browser/dongbiz-hero-ai-prompt-2026-12-14-155915.png`에 남아 있다.

## 6. 테스트

- 신규 `worker/tests/ai-hero-prompt.cjs` — 첫 화면 배치(배지 아래·안내 토글 앞), 버튼·llms 링크,
  프롬프트 순서(llms → place → keywords → rank), 자리표시자, 입력 상호 반영, 복사 피드백, fallback,
  결과 화면 프롬프트의 보고 톤. `npm run test:ai`에 포함.
- `tests/ai-rank.cjs` — 증감 필드(20/+11, 사진 -10), 직전 배치에 없던 매장 null, 404 `max-age=120`,
  400 캐시 없음, 기존 24개 쿼리 실행계획 검사 유지. PASS.
- 회귀 8종(collection·search·failures·resolve-url·cache-db·ordered-list·rank-observation·
  rank-public-summary) PASS. `wrangler deploy --dry-run` 성공(1,058.74 KiB / gzip 187.46 KiB).
- 브라우저 실측: 결과 화면(백세보리밥 진단) AI 카드 복사도 "복사했습니다" 전환 확인.

## 7. 롤백

- 코드: `32f7018` revert 또는 Worker 버전 롤백. 스키마·데이터 변경 없음(읽기 전용 필드 추가).
- 라이브 검증 중 만든 진단 1건은 일반 사용자 진단과 같은 형태(검색 기록 1행).
