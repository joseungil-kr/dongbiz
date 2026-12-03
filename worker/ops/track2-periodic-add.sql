-- REVIEW ONLY. Apply only after approval, against the verified production schema (market/place supported).
-- Records only missing normalized keywords; repeated application does not duplicate or modify existing entries.
CREATE TABLE IF NOT EXISTS track2_periodic_added_20261203 (keyword TEXT PRIMARY KEY, category TEXT NOT NULL, market TEXT NOT NULL);
WITH desired(keyword,category,market) AS (VALUES
('상록구 닭한마리','restaurant','food'),
('상록구 삼계탕','restaurant','food'),
('계양구 한의원','place','medical'),
('부평구 포장이사','place','local_service'),
('부산산후보약','place','medical'),
('강릉맛집','restaurant','food'),
('수원금매입','place','local_service'),
('안산 도배','place','local_service'),
('신당동헬스장','place','local_service'),
('인형병원','place','local_service'),
('안산시 칼국수','restaurant','food'),
('안산 닭한마리','restaurant','food'),
('수원금거래소','place','local_service'),
('안산 삼계탕','restaurant','food'),
('강남맛집','restaurant','food'),
('안산 상록구맛집','restaurant','food'),
('제주도맛집','restaurant','food'),
('명동맛집','restaurant','food')
)
INSERT OR IGNORE INTO track2_periodic_added_20261203
SELECT d.keyword,d.category,d.market FROM desired d
WHERE NOT EXISTS (SELECT 1 FROM periodic_keywords p WHERE replace(p.keyword,' ','')=replace(d.keyword,' ',''));
INSERT OR IGNORE INTO periodic_keywords(keyword,category,market,collection_mode,active,interval_hours,next_run_at)
SELECT a.keyword,a.category,a.market,'rank',1,48,CURRENT_TIMESTAMP FROM track2_periodic_added_20261203 a
WHERE NOT EXISTS (SELECT 1 FROM periodic_keywords p WHERE replace(p.keyword,' ','')=replace(a.keyword,' ',''));
