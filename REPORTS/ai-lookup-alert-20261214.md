# 동네장사 텔레그램 알림: 사람 vs AI 구분 + AI 조회 알림 (2026-12-14)

지시 두 가지:
1. `/api/gap` 신규 진단 알림을 **사람(👤) / AI(🤖)** 로 구분해 발송하고, 구글시트 콜드콜 로그에도 구분 필드를 남긴다.
2. `/api/ai/rank`·`/api/ai/place` **AI 조회 알림**을 추가한다(10분 엣지 캐시를 깨지 않고, 도배 방지).

배포: `d1ff52a` (master) → Cloudflare Workers Builds `Workers Builds: dongbiz-worker` **success** → 라이브 반영.
이 문서는 그 뒤 커밋.

## 1. 사람 vs AI 판별 (`worker/src/index.ts`)

`isAiRequest(c)` — 요청 헤더만 본다(본문·DB·네이버 호출 추가 없음).

| 순서 | 조건 | 판정 |
|---|---|---|
| 1 | `?source=ai` \| `?client=ai` (또는 `agent`·`bot`) | AI |
| 2 | UA 없음(스크립트) 또는 자동화 UA `bot\|crawler\|spider\|curl\|wget\|python\|aiohttp\|axios\|node-fetch\|undici\|httpx\|openai\|chatgpt\|gptbot\|oai-searchbot\|anthropic\|claude\|perplexity\|pickle\|muse\|headless\|playwright\|puppeteer\|scrapy\|go-http-client\|okhttp\|java/\|libwww\|postmanruntime\|insomnia` | AI |
| 3 | 브라우저 흔적 있음: UA에 `Mozilla/` **그리고** (`Sec-Fetch-Site` 있음 \| Referer에 `dongbiz.com` \| Accept에 `text/html`) | 사람 |
| 4 | 그 밖(브라우저 흔적 없음) | AI |

**판정 기준을 "사람일 때를 인정한다"로 뒤집은 이유**: 지시서의 세 번째 조건(Referer+Accept json)을
그대로 AND로 쓰면, 홈의 정상 fetch가 `Accept: */*` 라서 **사람 방문이 전부 AI로 찍힌다**.
브라우저 fetch/XHR은 Referer(같은 사이트)·`Sec-Fetch-*` 를 반드시 남기고, 카카오톡·인스타 인앱
브라우저는 `Sec-Fetch` 가 없어도 Referer는 남긴다. 그래서 셋 중 하나만 있으면 사람으로 본다.
판별 함수에서 예외가 나도 사람으로 두고 진단은 계속된다.

적용 지점:
- 신규 진단 알림 머리말 `📊 [신규 진단]` → **`👤 [신규 진단 · 사람]` / `🤖 [신규 진단 · AI]`**
- 실패 알림도 같은 표기: `⚠️ [Gap 분석 실패 · 사람|AI]`
- `logDiagnosisToSheet` payload에 `source: 'human'|'ai'` 추가(기존 필드 유지)

⚠️ **구글시트에 `source` 열을 보려면 Apps Script 쪽 작업이 하나 남아 있다.** `worker/apps-script.gs`
헤더 배열 끝에 `'source'` 를 넣어뒀지만, 시트 헤더는 첫 실행 때만 만들어지므로
**① 시트 첫 행에 `source` 머리글을 직접 추가 → ② 배포 관리에서 새 버전 배포** 를 해야 값이 열로 보인다.
그 전까지는 로그 payload에만 담기고 시트에는 안 보인다(기존 12열은 그대로).

## 2. AI 조회 알림

`notifyAiLookup(c, dedupeKey, message)` — `c.executionCtx.waitUntil` 로 응답 지연 없이 발송하고,
D1 `edge_cache` 에 `ainotify-v1:{키}` 를 **10분** 남겨 같은 조회의 반복 알림을 막는다(limit만 바꾼 재호출 포함).

| 경로 | 조건 | 메시지 |
|---|---|---|
| `/api/ai/rank`, `/api/rank` | `place_id` 지정 + 200 + **캐시 미스** | `🤖 [AI 순위 조회] {매장명} ({place_id})` / `키워드: {keyword}` / `순위: {n}위 ({상승 2칸})` — 표본 밖이면 `최신 표본 밖 · 마지막 저장 {n}위`, 없으면 `표본에서 찾지 못함` |
| `/api/ai/place` | `query` 지정 + 200 + **후보가 정확히 1곳** + 캐시 미스 | `🤖 [AI 매장 조회] {매장명} ({place_id})` / `검색어: {query}` |
| `/api/ai/keywords` | — | 알림 없음(목록 조회) |

- **캐시 미스에서만** 도는 이유: `notify` 호출을 `edgeCached(...)` 의 렌더 콜백 **안**, 즉 D1을 실제로 읽는
  자리에 두었다. 캐시 히트면 콜백이 실행되지 않으므로 10분 캐시가 그대로 도배 방지가 된다. 캐시 키·TTL·
  응답 헤더는 손대지 않았다.
- `/api/rank`(같은 응답의 별칭, llms.txt가 "어느 쪽을 써도 된다"고 안내)도 함께 알린다.
- `/rank/{키워드}?format=json`(문서화 안 된 내부 경로)은 알림하지 않는다.
- 상호 조회는 `lookupPlace` 가 항상 `kind:'candidates'` 를 돌려주므로, **후보 1곳일 때가 "그 매장"** 이다.
  후보가 2곳 이상인 뭉뚱그린 검색은 알림하지 않는다(라이브에서 `query=백세보리밥` → 후보 2곳, 알림 없음 확인).

## 3. 시험

`worker/tests/ai-notify.cjs` 신규 (`npm run test:ai` 에 추가). 텔레그램은 `globalThis.fetch` 를 가로채 기록만 한다(네트워크 없음).

- 판별: 사람 4케이스(브라우저 fetch·주소창·카카오 인앱·PC 크롬) 전부 `false`, AI 10케이스(curl·빈 UA·python-requests·
  ChatGPT-User·GPTBot·anthropic·axios·HeadlessChrome·`?source=ai`·`?client=ai`) 전부 `true` — **사람 오탐 0**.
- 알림: `/api/ai/rank?...&place_id=` 1건 → 본문 일치. `limit` 만 바꾼 재호출 1건 유지(중복 방지).
  `/api/ai/rank`(place_id 없음)·`/api/ai/keywords`·404·`/api/ai/place?place_id=` 는 0건.
  `/api/ai/place?query=`(1곳) 1건 → 본문 일치.
- 기존 회귀: `tests/ai-rank.cjs`(순위·캐시·실행계획 감시 포함), `ai-hero-prompt.cjs`, `cache-db.cjs`, `failures.cjs` 통과.
- 타입체크(`tsc --noEmit`, skipLibCheck): 변경 전부터 있던 4건(collection.ts:59, index.ts stale 2건, PlaceLookupResult.code)
  외 **신규 오류 0**.

## 4. 라이브 검증 (배포 후)

| 확인 | 결과 |
|---|---|
| `/api/ai/keywords` | 200, `ok:true`, 84개 키워드 |
| `/api/ai/rank?keyword=안산 닭한마리 맛집&place_id=2058645213` | 200, `ok:true`, `place.rank 8`, `changeLabel 상승 2칸`, `cache-control: public, max-age=600, s-maxage=600` |
| 같은 URL 재호출 | 200, payload 완전 동일(캐시 유지) |
| `/api/ai/place?query=백세보리밥` | 200, 후보 2곳 → 알림 없음(설계대로) |
| `/api/ai/place?query=백세보리밥 닭한마리` | 200, 후보 1곳 → 알림 발송 조건 충족 |

이번 저장소에는 `X-Edge-Cache` 같은 전용 헤더가 없다. 캐시 상태는 `cache-control`(600초)과
`edgeCached` 경로로만 확인했다.

`/api/gap` 은 실제 네이버 수집(20~30초·IP 하루 3회)이라 라이브 호출을 하지 않았다 — 사람/AI 판별은
단위시험과 코드경로로만 검증했고, 실제 사람 진단 1건이 들어오면 텔레그램에 `👤 [신규 진단 · 사람]` 으로 찍힌다.
