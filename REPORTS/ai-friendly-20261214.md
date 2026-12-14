# 동네장사 AI 친화 개편 (2026-12-14)

목적: AI 비서(피클·ChatGPT)가 브라우저 없이 HTTP GET 한 번으로 "우리 매장 순위"를 매일
조회해 사용자에게 보고할 수 있게 한다. 날마다.이벤트(event.nalmada.net)의 llms.txt·경량 API
방식을 같은 문법으로 이식했다.

배포: `2e6bcd2` (master) → Cloudflare Workers Builds 자동배포. 라이브 확인 완료.

## 1. 새 표면

| 경로 | 응답 | 하는 일 |
| --- | --- | --- |
| `/llms.txt` | text/plain | AI가 읽는 사이트 안내 — 데이터 성격, 엔드포인트·필드, 매일 확인 프롬프트, 호출 예절 |
| `/api/ai/rank?keyword=&place_id=&limit=` | JSON | 최신 관측 배치의 **전체 순위표**(기본 50, 최대 100) + 지정 매장의 순위·직전 대비 변동·지표 |
| `/api/rank?keyword=&place_id=&limit=` | JSON | 위와 같은 응답의 짧은 별칭 |
| `/rank/{키워드}?format=json` | JSON | 사람용 관측 페이지와 같은 URL에서 같은 JSON |
| `/api/ai/keywords` | JSON | 공개 중인 키워드 목록(관측 횟수·표본 수·마지막 관측 시각·조회 URL) |
| `/api/ai/place?place_id=\|query=` | JSON | 상호/전화번호 일부 → 플레이스 ID 해석, 저장된 최근 진단 5건 |

메인 페이지(`/`)에는 매장 진단 직후와 Gap 분석 결과 화면 두 곳에
**"AI 비서에게 매일 순위 받아보기 (프롬프트 복사)"** 카드를 넣었다. 매장명·place_id·방금
조회한 키워드·조회 URL이 들어간 프롬프트를 1클릭으로 복사한다(`copyAiPrompt`). 공유·리포트
문서(`/share/:id`, `/admin/:id/report`)에서는 숨긴다 — 받은 사람의 매장이 아니기 때문이다.

`robots.txt`에 `Allow: /api/ai/`를 추가해 `/api/` 전체 차단과 충돌하지 않게 했다.

## 2. 지킨 선 (기존 공개 정책과 동일)

- 공개 자격은 `rank_public_summary`에 있는 키워드 = **관측 2회 이상** 누적된 키워드만.
  analytics 소스·광고(`is_ad`)·다른 정렬(`sort_mode`)·`__watch__` 제외 조건은 `/rank` HTML과
  같은 술어(`ELIGIBLE`)를 쓴다.
- 순위표·지표·**직전 관측 대비 변동 1회**까지만 준다. 업체별 시계열(여러 시점 나열)과
  해석·권고 문장은 넣지 않는다(§6.2 — 그건 유료 컨설팅 산출물).
- 매장이 최신 배치에 없으면 "이 키워드에서 마지막으로 저장된 순위 1건"만 `lastKnownRank`로 준다.
- HTML 표는 그대로 상위 6곳만 보여준다. 7위 이하는 JSON에서만 확인된다(회귀 테스트로 고정).

## 3. D1 읽기 예산

`rank_snapshots` 전체 스캔을 새로 만들지 않았다. 모든 새 쿼리는 키워드 인덱스 범위 조회다.

- 키워드 해석: `rank_public_summary` 전체(현재 84행) — 모듈 캐시 + 엣지 캐시 재사용.
- 최신·직전 관측 시각: `idx_rank_snapshots_kw_collected(keyword, collected_at)` 역방향 `LIMIT 1`.
- 순위 행: 그 두 시각의 배치만(`IN (?,?)`) — 배치당 최대 350행.
- 매장 단독 조회: `idx_rank_snapshots_keyword_place(keyword, place_id)`.
- 응답은 `caches.default` 10분 캐시(`Cache-Control: public, max-age=600`).

테스트가 `EXPLAIN QUERY PLAN`으로 **24개 rank_snapshots 쿼리 전부가 `keyword=?` SEARCH**임을
검사한다(`SCAN` 발견 시 실패).

## 4. 검증

로컬:
- `node tests/ai-rank.cjs` PASS — 38곳 배치에서 12위 매장을 JSON으로 찾기, limit/truncated,
  직전 배치에만 있던 매장, 공개 자격 미달 5종 404, 키워드 목록, 매장 조회, `?format=json`,
  HTML 6곳 유지, llms.txt 문구, 실행계획.
- 기존 테스트 전부 PASS: collection·search·failures·resolve-url·cache-db·ordered-list·
  rank-observation·rank-public-summary.
- `wrangler deploy --dry-run` 성공(1,055 KiB / gzip 187 KiB).
- 메인 페이지 프롬프트 UI: jsdom으로 두 화면 노출·프롬프트 내용·클립보드 복사·1:1 비교 모드 예외 확인.

라이브(dongbiz.com):
- `GET /llms.txt` → 200, `text/plain; charset=utf-8`, 7,170 bytes, 로컬 빌드와 **바이트 동일**.
- `GET /api/ai/rank?keyword=안산 닭한마리 맛집&place_id=2058645213` → 200.
  `sampledPlaces 38`, `observationCount 34`, `observedAtKst 2026-12-13 05:00 KST`,
  `place.rank 8`, `place.previousRank 10`, `changeLabel "상승 2칸"`, 리뷰 43/166.
  (공개 HTML 표에는 없는 8위 매장이 JSON으로 확인됨 — 개편 목적 달성)
- `GET /api/ai/rank?keyword=상록구 닭한마리&place_id=2058645213` → 200, `place.rank 3`,
  `previousRank 4`, 표본 20곳. `keyword=안산 닭한마리` → `rank 8`, 표본 38곳.
- `GET /api/ai/keywords` → 200, 84개. `GET /api/ai/place?place_id=2058645213` → 200(상호·업종·주소·진단 5건),
  `?query=백세보리밥` → 200(후보 2곳).
- `/rank/안산%20닭한마리%20맛집` → 200, 표 6행 유지. `?format=json` → 200 JSON(`place.rank 8`).
- `/api/ai/rank`(파라미터 없음) → 400 `MISSING_KEYWORD`, `keyword=한번만` → 404 `NOT_PUBLIC`.
- 실제 브라우저로 메인 진단 실행: 매장 `2058645213` + 키워드 `안산 닭한마리 맛집` →
  결과 화면(shareId `ri44kv12`)에 AI 카드 노출, "프롬프트 복사" 클릭 시 "복사했습니다"로 전환.

## 5. 롤백

- 코드: Worker 버전 롤백 또는 `2e6bcd2` revert. 새 엔드포인트·정적 UI만 추가했고 스키마 변경·마이그레이션 없음.
- 데이터: 변경 없음(관측·요약 테이블 무변경). 라이브 검증 중 만든 진단 1건(shareId `ri44kv12`)은 일반 사용자 진단과 같은 형태다.
