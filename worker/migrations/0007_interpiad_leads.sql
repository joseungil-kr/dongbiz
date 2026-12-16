-- 10. 인터피아드 패키지 신청 (2026-12-16).
-- 진단 결과 화면의 "내 매장을 AI 검색 추천에 나오게 해보세요" 전환 퍼널이 남기는 리드.
-- Worker(src/interpiad.ts)가 첫 신청 때 같은 DDL을 자동 실행하므로 이 파일을 손으로 돌리지 않아도
-- 동작한다. 다만 운영 DB에 "무엇이 언제 생겼는지" 남기려고 마이그레이션으로도 둔다.
--
-- 가격을 plan_price에 함께 저장하는 이유: 나중에 가격을 올려도 그때 신청한 사람이 얼마에
-- 신청했는지가 남아야 한다(상품 정의를 참조만 하면 과거 신청의 금액이 조용히 바뀐다).
CREATE TABLE IF NOT EXISTS interpiad_leads (
    id TEXT PRIMARY KEY,
    share_id TEXT,                   -- 진단 결과(shareId). 상담 때 그 매장의 진단을 바로 다시 연다
    place_id TEXT,                   -- 네이버 플레이스 ID
    store_name TEXT NOT NULL,
    plan_id TEXT NOT NULL,           -- ai_intro | homepage | full
    plan_name TEXT NOT NULL,
    plan_price INTEGER NOT NULL,     -- 신청 시점 금액(원)
    contact TEXT NOT NULL,           -- 정규화된 전화번호(숫자만) 또는 소문자 이메일
    contact_kind TEXT NOT NULL,      -- phone | email
    memo TEXT,
    source TEXT,                     -- result | preview | other
    status TEXT NOT NULL DEFAULT 'new', -- new | contacted | paid | done | cancelled
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_interpiad_leads_created ON interpiad_leads(created_at);
