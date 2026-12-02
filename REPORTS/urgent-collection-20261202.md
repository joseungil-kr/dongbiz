# Dongbiz urgent diagnosis and bounded repairs — 2026-12-02

Status: PARTIAL REPAIR / NOT READY FOR PRODUCTION. The external map API 429 is unresolved. There is no verified live keyword ranking or fresh authenticated SearchAd success. Do not describe fixture success as recovery.

## Workspace and isolation

- Computer: AM02, C:\Users\FIREBAT AM02.
- Isolated clone: C:\Users\FIREBAT AM02\dongbiz-urgent-isolated-20261202.
- Branch: fix/collection-search-rank-20261202, base origin/master a116348fe3274462931959bae584450161df94cf (verified by git ls-remote).
- Existing release checkout remained at 3ed61e773c55a1cbdba035e5bf5d629b24e8676c, with its pre-existing untracked .dry-run/ directory. Its comparison worktree was d5b05df. Neither was changed.
- Existing rollout evidence and sitemap folders were found. No running process/service or scheduled task specifically matching dongbiz/collect-places was found (the inspection shell itself was excluded). This is not proof that every unrelated process has no collection role. AM02-Bridge was running; it was not changed.
- No remote branch push, PR, merge, deployment, production D1 writes, notification, or IndexNow/search submission. Local-only branch avoids unknown external branch-build integrations.

## Actual request evidence (UTC)

Requests ran through the Worker app.fetch user API handlers on AM02 with NO DB, notification, IndexNow, or secret bindings. Only ordinary Naver fetches were permitted. No challenge solving, alternate identity, proxy, or blocked-host retry occurred.

1. Place ID: /api/place?query=2058645213 at 10:15:55.485 returned 200 in 1493 ms. Actual home HTTP 200 (296 ms), feed HTTP 200 (474 ms). Result: 백세보리밥 닭한마리, 경기 안산시 상록구 석호로 101 1층, visitor reviews 37, blog/cafe reviews 165, photos 75. This is an actual successful input/result.
2. Name candidates: 백세삼계탕 상록수점 at 10:15:56.979 returned 503. Normal integrated-search HTML was HTTP 200 (424 ms), with no Apollo/list state. Existing code then called pcmap-api.place.naver.com/graphql: HTTP 429 in 71 ms at 10:15:58.506. First blocking failure: RATE_LIMITED/rank-list. Missing Apollo on this query does not alone prove selector drift; the historical name differs from the current ID's name.
3. Keyword/rank comparison: /api/gap?placeId=2058645213&keyword=안산 삼계탕 at 10:15:58.581 returned 503 RATE_LIMITED/rank-list after 2918 ms. The shared host cooldown prevented another GraphQL request. No empty list or invented rank was returned. A live keyword-list/rank success remains unverified.
4. SearchAd volume: /api/keyword-volume?q=안산 삼계탕 returned 503 locally because credentials were intentionally absent (SEARCH_AD_UNAVAILABLE). This is NOT evidence that production credentials are absent or invalid. Production secret-name inventory contained all three NAVER_AD_* settings; values were neither retrieved nor changed. Fresh authenticated response cannot be verified without an approved non-production binding or a test route whose production cache/counter/history writes are disabled.
5. Existing debug comparison ID 1994640103: its actual mobile home returned HTTP 200 at 10:24:45.958 (255 ms) with ROOT_QUERY.placeDetail(input.id=1994640103) explicitly null. Old code called this PARSE_CHANGED/detail-base and returned 503. New code reports NOT_FOUND/404. This proves missing detail data, not why the provider removed it; closure/deletion is not inferred. The attempted 1:1 comparison did not succeed.

Raw local evidence: evidence/baseline.json, response-0..3.txt; evidence/direct/baseline.json and response-0.txt. Captures contain public place/search HTML and are not included in the commit. evidence/recorded-response-replay.json records offline replay after repair, NOT a new live test.

## Worker, D1, schedules, and UI

- Latest deployment metadata observed: e8830f87-f45d-4fef-9de7-cdf08e0729eb, version 71c6c850-d2a6-41c8-97b8-7f675c551b61, 100%, 2026-12-01T07:28:04.255493Z. Metadata alone does not prove source equality to master.
- Read-only D1 inspection found edge_cache, edge_counters, periodic_keywords, rank_snapshots, rank_public_summary, keyword_volumes. Read receipts had rows_written=0 and changed_db=false.
- Latest twelve periodic records had last_success_at on 2026-12-01 17:15:27 through 20:00:53 UTC and last_error_code=null. This does not prove all historical jobs succeeded. The active source cron is every 15 minutes UTC 16–19 plus UTC 20:00, processing one due keyword. No schedule was changed or manually triggered.
- Existing keyword_volumes rows contain successful numeric records. Their presence is historical evidence only; no fresh SearchAd request was made.
- First read-only diagnostic query included a nonexistent keyword_volumes.created_at column and returned SQLITE_ERROR 7500. Corrected SELECT of existing columns succeeded. This was our inspection query, not a product failure.
- Chrome localhost UI used captured actual responses, with no production bindings. ID input displayed the correct store and metrics. Gap showed collection delay and no rank result. Name failure incorrectly replaced the error in the guide bubble with an input-not-found hint; the corrected UI now displays the actual collection error in both places. SearchAd missing binding displays failure, no numeric zero.

## Changes and scope

- worker/public/index.html: preserve actual error text in the Step 1/direct-comparison guide instead of blaming the input.
- worker/src/collection.ts: retain BLOCKED versus RATE_LIMITED and upstream status during host cooldown; log cooldown failures consistently.
- worker/src/scraper.ts: distinguish explicit null detail for the requested ID from an unknown schema; no heuristic fallback or invented result.
- worker/src/index.ts: return upstreamStatus on collection errors, 404 for explicit missing place, structured SearchAd failure codes/stage.
- worker/src/searchad.ts: 15-second abortable request including body read; distinguish missing credentials, HTTP, JSON, network, timeout; malformed requested-keyword metrics fail instead of becoming a misleading no-results 404. Invalid unrelated rows remain omitted as before.
- Test maintenance: actual in-memory SQLite for D1 cache/counters replaced obsolete KV-only fixtures; query assertion points to the extracted summary module. Summary regression compares old aggregation with the current renderer (six routes, including split cost sitemap). Cost test uses fileURLToPath for Windows paths with spaces and reflects the existing split sitemap implementation.

No successful response ranking logic, deployed settings, credentials, quotas, or production schema was changed. This does not eliminate upstream throttling. Cooldown protection remains isolate-local, not global.

## Validation

All final commands exited 0, captured in evidence/final-checks.json and *-final.txt:

- node worker/tests/collection.cjs: 11 checks.
- node worker/tests/search.cjs: 24 checks.
- node worker/tests/failures.cjs: 11 checks; synthetic HTTP/error cases, not live successes.
- node worker/tests/rank-public-summary.cjs: 120013-row fixture, six identical route bodies, zero actual network calls, five global scans reduced to zero; rollback/dirty retry/stale reads/partial collection covered. Expected injected failure logs are present.
- node scripts/test-cost.mjs: all 15 page checks pass.
- esbuild Worker bundle, no upload/deploy: pass.
- Recorded real-response replay: valid ID 200; names/gap 503 RATE_LIMITED/upstreamStatus 429; null-detail ID 404 NOT_FOUND; missing local SearchAd configuration 503 SEARCH_AD_UNAVAILABLE.
- Chrome user entrypoints as described above, including post-fix name-error guide verification.

## Remaining blockers / next gate

External map API 429 blocks actual keyword collection and rank success. Do not try alternate IPs, hidden APIs, CAPTCHA or authentication workarounds. A normally available, authorized response path must be established before claiming recovery. SearchAd needs an approved isolated binding or equivalent no-write test surface for a fresh actual success; production secret existence is insufficient evidence. No deployment should proceed until both are proven and all three requested features have actual successful inputs/results.

Rollback: nothing is deployed. Discard this local branch or revert its repair commit to return to a116348; no D1 rollback or schedule restoration is needed. Retain local evidence for follow-up.
