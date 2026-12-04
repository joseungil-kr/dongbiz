# Naver URL resolution repair

Base origin/master: 20e4350; initially clean tree. Changes limited to resolver, phase-specific collection messages, regression tests and test command.

Historical logs: Cloudflare telemetry query for dongbiz-worker, 2026-12-03 22:45–22:48 UTC (incident 07:46 KST), naver_collection_failure returned zero events successfully. Historical stage remains UNCONFIRMED. Settings omitted observability and returned logpush=false. No settings changed.
Actual production script GET confirmed old resolver. Mocked empty search responses show both original restaurant URLs (2075236944 and 2022256889) become whole-URL search queries and fail PARSE_CHANGED/resolve. This proves the code defect, not the historical upstream response.

Exact allowed hosts, http(s), route boundaries, ID validation, query/hash support; mobile category paths exclude search/directions/route reserved paths. Map extraction requires explicit place routes, never arbitrary numbers. HTTPS naver.me uses one manual redirect with an allowed destination. Numeric ID and detail collection preserved. External hosts, credentials, nondefault ports and external redirect destinations rejected.
No transport headers, cooldowns, 429 behavior or other features changed. Existing origin/master 20e4350 Origin header code is inherited unchanged.

Validation: collection 11, search 24, failures 11 and URL regressions 54 pass without external requests. Ordered-list, rank-observation, rank-public-summary (120013 rows, six equivalent routes, zero actual network), cost (15 pages), memory-only esbuild bundle pass.
TypeScript noEmit with ES2022/ESNext/Bundler and ES2022+DOM+DOM.Iterable, workers-types: baseline and changed code have the same three pre-existing errors (collection cooldown union TS2322, two SearchListing.stale TS2353 in index.ts). No new diagnostics. Typecheck is NOT fully passing.

Current production/rollback target: 09ca2aa5-5272-41ab-8685-773b71ee2bf1 at 100%, deployment efbe5241-202b-4788-8878-5e74a23777b2, 2026-12-03T07:07:14.608818Z. Previous deployment version: 4dcbac78-ed20-46c6-9bd4-128e9e25e42f.
Read deployment API: GET /accounts/{account}/workers/scripts/dongbiz-worker/deployments. Rollback uses POST to that deployments endpoint with selected version at 100%; not executed.
GET /api/place?query=<encoded input> writes cache and upsertPlace on success and schedules Telegram failure notification on failure. /api/gap also saves analysis/observations and notifies. No production diagnosis or Naver request performed. No billing/plan change, deployment, IndexNow or assets upload.
Deployment is pending root Slack predeployment report and continuation. Re-read current Worker first. Use local Wrangler deploy only, not npm deploy (which invokes IndexNow).
Default-branch direct push was rejected by automatic review before command execution; feature branch used as the expressly suggested safer alternative.


## Production completion

Root confirmed Slack predeployment report 1796360812.325569. Re-read deployment remained 09ca2aa5 at 100%. Local Wrangler dry-run bundle versus actual production JS: 463 versus 465 top-level statements; normalized statement comparison found only CollectionError, resolvePlaceId, added placeIdFromUrl and its generated name annotation changed. Ranking, Origin and 429 logic unchanged. No unrelated production difference found.
Local Wrangler deploy completed: no asset files to upload. Worker 7078af2e-bcd0-4dce-9b6b-1d90a28eeb3f, 100%, deployment 0a75714d-e996-4ee4-b71f-a3c130b1ca21, created 2026-12-04T05:09:13.366655Z (14:09:13 KST). Code commit 4771f9186c3c4f4ba984e19113c0f6e71038a6cd. Existing two cron expressions and D1 binding preserved. No IndexNow or billing/config edit.
Exactly one GET https://dongbiz.com/api/place?query=<encoded original URL> per approved input, no retries or Gap/ranking calls:
- 2075236944: 2026-12-04T05:09:35.810Z, HTTP 200, success=true, returned ID 2075236944, 솔밭 오리주물럭 망포역본점, 0507-1403-8282, visitor reviews 454, blog reviews 40; CF-Ray a6484cb9dcbf7db7-LAX.
- 2022256889: 2026-12-04T05:09:36.622Z, HTTP 200, success=true, returned ID 2022256889, 돈들집, 0507-1346-8670, visitor reviews 994, blog reviews 302; CF-Ray a6484cc07ac37db7-LAX.
Names and review counts match user-provided reference. Public phone values are the actual API results, not independently cross-checked with a second request. Ordinary cache/upsert side effects were authorized. No failure notification path triggered by these successful requests. Results prove successful production diagnosis; no claim of cache bypass or independent fresh upstream scrape.
