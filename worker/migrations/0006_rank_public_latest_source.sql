-- Materialize the number of observations from the source used by the public detail view.
-- One bounded backfill for already summarized keywords; never write observation history.
ALTER TABLE rank_public_summary ADD COLUMN latest_source_obs INTEGER NOT NULL DEFAULT 0;

WITH by_source AS (
  SELECT r.keyword, COALESCE(r.source, 'unknown') AS src,
         COUNT(DISTINCT r.collected_at) AS obs, MAX(r.collected_at) AS last_at
  FROM rank_public_summary p
  JOIN rank_snapshots r ON r.keyword = p.keyword
  WHERE r.keyword != '__watch__' AND r.rank IS NOT NULL
    AND (r.source IS NULL OR r.source != 'analytics')
    AND (r.sort_mode = 'popular' OR r.sort_mode IS NULL)
    AND (r.is_ad = 0 OR r.is_ad IS NULL)
  GROUP BY r.keyword, COALESCE(r.source, 'unknown')
), latest AS MATERIALIZED (
  SELECT keyword, obs, ROW_NUMBER() OVER (PARTITION BY keyword ORDER BY last_at DESC, src ASC) AS source_order
  FROM by_source
)
UPDATE rank_public_summary
SET latest_source_obs = COALESCE((
  SELECT latest.obs FROM latest WHERE latest.keyword = rank_public_summary.keyword AND source_order = 1
), 0);
