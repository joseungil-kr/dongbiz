# Track 2 local candidate — production pending

Track 1 parser commit: 5d274244a45ca0f1496b3727b61c4fd2a132513e.
Deployed 100% at 2026-12-03 06:42:11.106 UTC (15:42:11 KST).
Worker version: 529a9530-86ee-4fa6-86c3-cada9b798679.
Deployment: bd990e91-16cd-4593-836c-e252f590ce3b.
Previous rollback: 7e5b1b9b-b271-4a60-87f4-8ab4b060eee7.
No asset uploads; public /, /robots.txt, /sitemap.xml and rank pages for 안산 닭한마리 and 상록구 닭한마리 returned 200. No new Naver collection was attempted or verified.

## Local candidate

Rank pages select one recorded source and exact keyword; show dated historical snapshots, movement, new-to-sample and adjacent top-six changes, review comparisons, dated stored PC/mobile volume, and omit unobserved photo/vote columns. Original upstream channel is not stored; source labels cannot prove channel identity. Distinct saved timestamps are not necessarily independent collection runs. Rank sitemap lastmod uses the last eligible observation. No live lookup is added.

All 18 requested keywords are absent from existing periodic rotation including space-normalized aliases. Existing observations and volume data were read only. 덕천 한의원 has six rows at one timestamp, so fails existing two-timestamp publication eligibility; public 404/noindex, absent from sitemap and rotation. No erroneous repository reference was found to remove. Its publication threshold remains unchanged.

Regression: 안산 닭한마리 visitors at ranks 3/4/5 are 134/333/185 versus rank 6 at 2,028; the page explicitly rejects a minimum-goal inference. 상록구 닭한마리 has seven observed places and six displayed places. Local Worker entry points /rank, missing rank and sitemap passed with no network or DB writes. Browser navigation through the two real-data fixture pages passed. Fixtures are stored observations, not fresh upstream verification.

Similarity on the same 18 stored-data pages, visible-text five-word shingle Jaccard, 153 pairs: median 0.423129 to 0.319018; max 0.566775 to 0.472155. A subsequent shared caveat clarifies timestamp independence; those metrics precede that final sentence. No claim of fresh/current performance or real-time map recovery.

## Apply and recovery — NOT EXECUTED

Reconfirm production schema supports place category and market, current rotation and rollback version before approval. Apply worker/ops/track2-periodic-add.sql once in a serialized maintenance operation using existing Wrangler D1 execute --remote --file. It records missing entries in track2_periodic_added_20261203 and inserts only missing normalized keywords. Existing rows and all observations are preserved. Reapplication is idempotent. New entries become due under the existing schedule; 17 nightly slots means a 48-hour interval is a preference, not a completion guarantee. No forced collection or schedule expansion.

DB rollback: worker/ops/track2-periodic-pause.sql sets active=0 only for ledger entries, preserving all history and audit rows. Reapplying add does not resume paused entries. Code rollback: existing Wrangler rollback 529a9530-86ee-4fa6-86c3-cada9b798679. Deploy only with the existing locked Wrangler deploy procedure from worker after asset-byte verification; never npm run deploy (IndexNow wrapper), Git push, or unrelated deployment.

Track 2 production deployment and D1 apply remain pending coordinator pre-report/authorization. No secrets, Origin headers, cooldown, upstream retries, billing or external submissions changed.
