# 동네장사 2일 주기 유도 + 이메일 폼 → AI 방문 안내 교체 (2026-12-14)

사용자 지시 세 가지:
1. AI에게 스케줄 등록을 안내하는 주기를 **매일 → 2일에 한 번(이틀마다)** 으로 낮춘다(D1·수집 부하 절반).
2. Gap 분석 결과 화면 하단의 **이메일 리포트 입력창을 제거**하고 AI 주기적 방문 유도로 교체한다.
   `/api/report-email` 등 백엔드는 다른 곳에서 쓸 수 있으니 **UI에서만** 교체한다.
3. 복사되는 프롬프트·`/llms.txt`에 **보고서 맨 아래 매장 상세(`/p/{place_id}`) 또는 컨설팅(`/ads`)
   링크를 출처로 붙이라**는 지침을 넣는다.

배포: `8566196` (master) → Cloudflare Workers Builds 자동배포 → 라이브 반영 확인(약 1분).
이 문서·스크린샷은 그 뒤 커밋.

## 1. 주기 문구·프롬프트 (매일 → 2일에 한 번)

`worker/src/llms.ts`
- 섹션 제목 `## 1. 내 매장 순위 조회 (핵심, 2일에 한 번)`, `## AI 비서에게 2일에 한 번 순위를 맡기는 방법`
- 예약 안내: "**2일에 한 번(이틀마다)** 확인 예약(예: 오전 9시~10시경) … 하루 한 번씩 볼 필요는 없습니다."
- 프롬프트: "… 순위를 2일에 한 번(이틀마다) 확인해 줘", "- 2일에 한 번 … 오전 9시~10시경에 확인해서 …
  매일 반복하지는 마", 보고 톤 예시도 "이틀마다 추이를 계속해서 모니터링하겠습니다."
- `호출 예절`에 "이 조회는 2일에 한 번이면 충분합니다. 하루에 여러 번 반복하지 마세요." 추가.
- `/api/gap` 안내 문구도 "주기적 순위 확인에는 1번(`/api/ai/rank`)을 쓰세요"로 정리.

`worker/public/index.html`
- 첫 화면 히어로: "… 어떤 AI든 붙여넣으면 **2일에 한 번** 순위를 확인해 줍니다"
- `AI_REPORT_STYLE`(첫 화면·결과 화면 공통): "2일에 한 번(이틀마다) 조회할 때마다 …", 순위 그대로일 때
  예시도 "이틀마다 추이를 …"
- `buildAiPrompt`(결과 화면): 첫 줄 "2일에 한 번(이틀마다) 확인해 줘", 마지막 줄 "다음 확인은 2일 뒤로 예약해 줘"
- `buildHeroAiPrompt`(첫 화면): "5) 주기: 이 요청을 2일에 한 번 오전 9시~10시경 반복 확인하도록 예약해 줘
  (내가 다른 주기를 말하면 그 주기로). 매일 볼 필요는 없어."
- 결과 화면 AI 카드 제목 "AI 비서에게 **이틀마다** 순위 받아보기", 본문 "2일에 한 번 확인해서 …
  \"2일에 한 번 오전 9시에 확인\" 예약을 만들게 하세요."

`worker/src/index.ts` — `/rank` 허브 안내 "AI 비서(피클·ChatGPT)에게 **2일에 한 번** 순위를 맡기려면 …"

서버 내부 수집 주기(크론·헬스체크·`changefreq: daily`)는 그대로 뒀다. 이번에 바꾼 것은 **AI에게 시키는 조회 주기**뿐이다.

## 2. 결과 화면 하단: 이메일 폼 → AI 주기 방문 유도

- 삭제: `#reportRequestBox`(제목 "항목별 개선 방법, 메일로 바로 보내드립니다") — `<form id="reportEmailForm">`,
  `<input id="reportEmail">`, 동의 체크박스 `#reportAgree`, `requestReportEmail()` JS, 전용 안내 캐릭터 문구.
- 신설: `#aiVisitBox` + `renderAiVisitCta(my, keyword)` — 진단이 끝나면 `renderGap()`이 채운다.
  - 제목 "이 순위, 2일에 한 번 AI 비서가 대신 확인합니다"
  - '이메일을 남기지 않아도 됩니다' + 매장 상세 페이지 링크(`https://dongbiz.com/p/{placeId}`) 안내
  - 3줄 요약(첫 확인=기준 저장 / 그다음=변동·원인·한 줄 / 맨 아래=상세 페이지 출처)
  - 버튼 "AI용 프롬프트 복사" — 위 AI 카드와 **같은 `buildAiPrompt()`** 를 복사(`data-prompt` 공유 로직)
  - 링크 "AI용 안내 보기 (dongbiz.com/llms.txt)"
- 안내 캐릭터(`showReportRequestGuide` → `showAiVisitGuide`) 타깃을 `#aiVisitBox`로 바꾸고 문구를
  "2일에 한 번이면 충분합니다. 이 프롬프트를 복사해 AI 비서에게 붙여넣으면 순위와 개선 항목을 이틀마다 확인해 드려요."
- 리포트 모드(`applyReportMode`, `IS_REPORT`)에서는 이 블록을 숨긴다(공유받은 사람은 남의 매장).
- **백엔드는 그대로**: `POST /api/report-email`, `GET /report/:shareId`, `/admin/:shareId/report-email-preview`
  모두 손대지 않았다. 라이브에서 `POST /api/report-email`(빈 본문) → 400 `이메일 주소를 다시 확인해주세요.`
  즉 라우트 살아 있음(404 아님).

## 3. 보고서 하단 출처 링크 지침

- `AI_REPORT_STYLE`에 한 줄 추가: "보고서 맨 마지막 줄에는 항상 출처로 내 매장 상세 페이지
  https://dongbiz.com/p/{place_id} 를 붙여 줘. 그 주소가 열리지 않거나 아직 상세 페이지가 없으면
  https://dongbiz.com/ads (동네장사 광고·컨설팅 안내)를 대신 붙여."
- `/llms.txt`: 같은 취지 문장을 프롬프트 안과 `호출 예절` 양쪽에 넣었다.
- `src/ai-rank.ts`: llms.txt를 읽지 않고 JSON만 보는 AI를 위해 `notices`에 한 줄 추가 —
  `place_id`가 오면 `https://dongbiz.com/p/{place_id}`, 없으면 `/p/{place_id}`·`/ads` 안내 + "2일에 한 번이면 충분합니다".

## 4. 테스트

`worker`에서 Node 22(`node:sqlite` 필요)로 실행. 전부 통과.

| 시험 | 결과 |
| --- | --- |
| collection / search / failures / resolve-url | PASS |
| ordered-list / cache-db / rank-observation / rank-public-summary | PASS |
| ai-rank (`/api/ai/rank`·`/llms.txt`·공개 자격·실행계획) | PASS |
| ai-hero-prompt (첫 화면·결과 화면 프롬프트) | PASS |
| `npx wrangler deploy --dry-run` | OK (1061.60 KiB / gzip 187.99 KiB) |

`preview.cjs`는 시험이 아니라 8789 포트로 뜨는 수동 미리보기 서버라 돌리지 않았다.

시험을 새 문구에 맞춰 고친 곳:
- `tests/ai-hero-prompt.cjs`: `매일 오전 9시` → `2일에 한 번`·`이틀마다`, 출처 링크·`/ads` 확인 추가,
  결과 화면 프롬프트에 `매일`이 남지 않는지 확인, 하단 `aiVisitBox`(이메일 폼 제거·복사 버튼·llms.txt·
  `/p/${my.placeId}` 링크) 검사 추가.
- `tests/ai-rank.cjs`: llms.txt 필수 문구에 `2일에 한 번`·`이틀마다`·`/p/{place_id}`·`/ads` 추가,
  `매일 …확인` 미포함 확인, `/api/ai/rank` `notices`의 2일 주기·매장 상세 링크(place_id 유무 두 경우) 확인.
- `tests/search.cjs`: '안내 캐릭터가 이메일 폼 아래' 검사를 '이메일 폼 없음 + `#aiVisitBox`' 검사로 교체,
  같은 시험에서 `app.post('/api/report-email')`·`app.get('/report/:shareId')`가 남아 있는지도 확인.

## 5. 라이브 검증 (dongbiz.com)

- `/` 첫 화면: "피클·ChatGPT·Claude·Gemini 등 어떤 AI든 붙여넣으면 **2일에 한 번** 순위를 확인해 줍니다"
  (`REPORTS/ai-visit-2day-hero-20261214.png`)
- 첫 화면 프롬프트 복사 내용(페이지 함수 출력): 첫 줄 "… 2일에 한 번(이틀마다) 확인해 줘",
  "5) 주기: 이 요청을 2일에 한 번 오전 9시~10시경 반복 확인하도록 예약해 줘 … 매일 볼 필요는 없어.",
  "보고서 맨 마지막 줄에는 항상 출처로 … https://dongbiz.com/p/{place_id} … https://dongbiz.com/ads"
- `/llms.txt`: HTTP 200 `text/plain; charset=utf-8`, "2일에 한 번"·"이틀마다"·`/p/{place_id}`·`/ads` 반영,
  `매일 확인` 지시 없음(0건).
- `/rank` 허브: "AI 비서(피클·ChatGPT)에게 2일에 한 번 순위를 맡기려면 …"
- `/api/ai/rank?keyword=안산 닭한마리 맛집&place_id=2058645213`: `ok:true`, notices 마지막 줄이
  "… 맨 아래에 이 매장 상세 페이지 https://dongbiz.com/p/2058645213 를 출처로 붙이세요. 이 조회는 2일에 한 번이면 충분합니다."
- `/p/2058645213`, `/ads` → 200 (출처 링크가 실제로 열린다).
- **실제 진단으로 결과 화면 확인**(`?shareId=i12vw8on`): 백세보리밥 닭한마리 / "안산시 백숙"
  (네이버 지도 기본 목록 281곳 확인, 6곳 비교). 결과 하단에 이메일 입력창·동의 체크가 없고
  "이 순위, 2일에 한 번 AI 비서가 대신 확인합니다" 블록이 노출됐다. 해당 버튼 클릭 시 "복사했습니다"
  피드백까지 확인. 스크린샷 `REPORTS/ai-visit-2day-gap-20261214.png`.
- `/report/i12vw8on`, `/share/i12vw8on` → 200. 리포트 문서에는 이메일 폼 없음.

## 6. 남는 것 / 주의

- 기존에 이메일로 리포트를 받아 둔 고객 링크(`/report/:shareId`)와 관리자 미리보기는 그대로 동작한다.
  다만 이제 홈 화면에는 이메일을 받는 입구가 없으므로, **새 이메일 리드 유입은 없다**(의도된 변경).
- D1·수집 부하가 정확히 절반이 되는지는 AI 방문자가 실제로 예약을 2일 간격으로 만드는지에 달려 있다.
  프롬프트·llms.txt·JSON notices 세 곳 모두에서 주기를 낮췄으니, 다음 주에
  `/api/ai/rank` 요청량을 전후 비교하면 확인된다.
- 진단 1회를 라이브에서 실행했으므로 이 IP의 일일 Gap 한도(3회) 중 1회를 썼다.
