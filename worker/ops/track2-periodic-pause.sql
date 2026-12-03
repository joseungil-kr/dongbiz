-- REVIEW ONLY. Non-destructive rollback: pause only entries added by this change.
-- Preserve all observations, timestamps, volumes and audit rows. Do not delete historical data.
UPDATE periodic_keywords SET active=0,updated_at=CURRENT_TIMESTAMP
WHERE keyword IN (SELECT keyword FROM track2_periodic_added_20261203);
