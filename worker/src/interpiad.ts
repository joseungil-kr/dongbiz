/**
 * 인터피아드 패키지 신청 접수 (2026-12-16).
 *
 * 왜 이 파일이 따로 있나: 이 신청은 **돈이 걸린 리드**다. 화면(public/index.html)의 카드와
 * 서버가 같은 가격·같은 이름을 말해야 하고, 저장 전에 형식을 서버에서 다시 검증해야 한다.
 * 그래서 상품 정의(PLANS)와 검증·저장 로직을 한 파일에 모으고, 화면은 이 정의를 `/api/interpiad-lead`의
 * 응답으로 되받아 표시한다(값을 두 곳에 적어두면 언젠가 한쪽만 고쳐진다).
 *
 * 저작권·영업방해 안전장치(§ 미리보기 정책):
 *   - 진단 직후 보여주는 소개페이지는 /p/{placeId}의 **noindex 미리보기**뿐이다.
 *   - 신청·결제가 끝나기 전에는 어떤 경로로도 색인되지 않는다(minisite.ts의 NOINDEX + /p 라우트 헤더).
 *   - 사진·정보의 권리 확인과 정식 공개는 사람이 신청을 확인한 뒤에만 진행한다.
 *     이 파일은 그 신청을 받아 남기는 데까지만 책임진다.
 */

export interface InterpiadPlan {
  id: string;
  name: string;
  /** 원 단위 실숫값. 화면·알림·DB에 같은 숫자를 쓴다. */
  price: number;
  priceLabel: string;
  /** 기간·횟수 표기. 990,000원 패키지의 "연 12회" 모호함을 없애기 위해 문장으로 못 박는다. */
  term: string;
  tagline: string;
  features: string[];
}

export const INTERPIAD_PLANS: InterpiadPlan[] = [
  {
    id: 'ai_intro',
    name: 'AI 소개페이지 개설',
    price: 1000,
    priceLabel: '1,000원',
    term: '1페이지 · 1회',
    tagline: '방금 만든 이 소개페이지 그대로, 검색에 나오게',
    features: [
      '진단에 쓰인 매장 정보·사진으로 1페이지 개설',
      '검색엔진 등록(색인 요청)까지 진행',
      '메뉴·편의시설·찾아오는 길 정리',
      '개설 후 수정 1회 무료',
    ],
  },
  {
    id: 'homepage',
    name: '정식 홈페이지 제작',
    price: 498000,
    priceLabel: '498,000원',
    term: '1년',
    tagline: '내 가게 이름으로 된 홈페이지',
    features: [
      '전용 주소(도메인) 연결',
      '소개·메뉴·오시는 길 등 10페이지 내외',
      '모바일 화면 최적화',
      '연 12회 업데이트(매월 1회)',
      '검색 등록·관리 대행',
    ],
  },
  {
    id: 'full',
    name: '풀패키지',
    price: 990000,
    priceLabel: '990,000원',
    term: '1년 · 연 12회(매월 페이지 업데이트·포스팅 1건, 동영상 1편)',
    tagline: '홈페이지 + 블로그 + 정적페이지 + 동영상',
    features: [
      '홈페이지 제작(정식 홈페이지 패키지 포함)',
      '블로그 운영: 연 12회(매월 포스팅 1건)',
      '정적페이지: 연 12회(매월 페이지 업데이트 1건)',
      '동영상: 연 12회(매월 1편)',
      '채널 통합 관리·보고',
    ],
  },
];

export const PLAN_BY_ID: Record<string, InterpiadPlan> = Object.fromEntries(
  INTERPIAD_PLANS.map(p => [p.id, p]),
);

export const INTERPIAD_CONTACT = {
  phone: '010-2490-0555',
  tel: '01024900555',
  email: 'interpiad@gmail.com',
  site: 'https://interpiad.com',
};

export interface InterpiadLead {
  leadId: string;
  shareId: string | null;
  placeId: string | null;
  storeName: string;
  plan: InterpiadPlan;
  contact: string;
  contactKind: 'phone' | 'email';
  memo: string | null;
  source: string;
  createdAt: string;
}

export type LeadValidation =
  | { ok: true; lead: Omit<InterpiadLead, 'createdAt'> }
  | { ok: false; error: string };

/**
 * 전화번호는 숫자만 남긴다. 받아야 하는 실제 번호 범위:
 *   010-1234-5678(휴대폰 11자리) · 02-123-4567(서울 9~10) · 031-123-4567(지역 10~11)
 *   · 1588-1234(대표번호 8) · **0507-1342-1035(네이버 안심번호 12자리)**
 * 안심번호를 빼면 네이버 플레이스에서 긁어온 연락지를 폼 기본값으로 미리 채워 두고도
 * 신청이 거부된다(실제로 라이브에서 겪었다).
 */
export function normalizePhone(raw: string): string | null {
  let digits = String(raw || '').replace(/[^0-9]/g, '');
  if (digits.startsWith('82')) digits = '0' + digits.slice(2);
  if (digits.length < 8 || digits.length > 13) return null;
  if (!/^0[0-9]{7,12}$/.test(digits) && !/^1[5-9][0-9]{2}[0-9]{4,8}$/.test(digits)) return null;
  return digits;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * 입력 검증. 이 함수는 **화면을 믿지 않는다** — 화면 우회 요청이 그대로 텔레그램과 DB로 간다.
 * 통과한 값만 저장·알림에 쓴다.
 */
export function validateLead(body: any): LeadValidation {
  if (!body || typeof body !== 'object') return { ok: false, error: '요청 형식이 올바르지 않습니다.' };

  const storeName = String(body.storeName ?? '').replace(/\s+/g, ' ').trim();
  if (storeName.length < 1 || storeName.length > 80) {
    return { ok: false, error: '매장명을 확인해주세요.' };
  }

  const plan = PLAN_BY_ID[String(body.plan ?? '').trim()];
  if (!plan) return { ok: false, error: '신청할 패키지를 선택해주세요.' };

  const rawContact = String(body.contact ?? '').trim();
  if (rawContact.length < 5 || rawContact.length > 254) {
    return { ok: false, error: '연락처(전화번호 또는 이메일)를 확인해주세요.' };
  }
  const phone = normalizePhone(rawContact);
  const contactKind: 'phone' | 'email' = phone ? 'phone' : (EMAIL_RE.test(rawContact) ? 'email' : 'phone');
  if (!phone && !EMAIL_RE.test(rawContact)) {
    return { ok: false, error: '전화번호 또는 이메일 형식을 확인해주세요.' };
  }
  const contact = phone || rawContact.toLowerCase();

  const placeIdRaw = body.placeId == null ? '' : String(body.placeId).trim();
  if (placeIdRaw && !/^[1-9]\d{6,11}$/.test(placeIdRaw)) {
    return { ok: false, error: '매장 번호(placeId)가 올바르지 않습니다.' };
  }

  const shareIdRaw = body.shareId == null ? '' : String(body.shareId).trim();
  if (shareIdRaw && !/^[a-z0-9]{4,16}$/.test(shareIdRaw)) {
    return { ok: false, error: '진단 번호가 올바르지 않습니다.' };
  }

  const memo = String(body.memo ?? '').replace(/\s+/g, ' ').trim().slice(0, 1000);

  // 개인정보 수집 동의는 선택이 아니다. 체크박스를 우회한 요청은 받지 않는다.
  if (body.agree !== true && body.agree !== 'true' && body.agree !== 1) {
    return { ok: false, error: '연락을 위한 개인정보 수집·이용에 동의해주세요.' };
  }

  const source = ['result', 'preview', 'other'].includes(String(body.source)) ? String(body.source) : 'result';

  return {
    ok: true,
    lead: {
      leadId: crypto.randomUUID(),
      shareId: shareIdRaw || null,
      placeId: placeIdRaw || null,
      storeName,
      plan,
      contact,
      contactKind,
      memo: memo || null,
      source,
    },
  };
}

/** isolate당 한 번만 스키마를 확인한다(cache.ts와 같은 방식). DDL 경쟁은 다음 요청에서 재시도한다. */
let tablePromise: Promise<void> | null = null;

export async function ensureLeadTable(db: D1Database): Promise<void> {
  if (tablePromise) return tablePromise;
  tablePromise = (async () => {
    const found = await db
      .prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'interpiad_leads'`)
      .first<{ n: number }>();
    if (Number(found?.n || 0) > 0) return;
    await db.prepare(`CREATE TABLE IF NOT EXISTS interpiad_leads (
      id TEXT PRIMARY KEY,
      share_id TEXT,
      place_id TEXT,
      store_name TEXT NOT NULL,
      plan_id TEXT NOT NULL,
      plan_name TEXT NOT NULL,
      plan_price INTEGER NOT NULL,
      contact TEXT NOT NULL,
      contact_kind TEXT NOT NULL,
      memo TEXT,
      source TEXT,
      status TEXT NOT NULL DEFAULT 'new',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`).run();
    await db.prepare(`CREATE INDEX IF NOT EXISTS idx_interpiad_leads_created ON interpiad_leads(created_at)`).run();
  })().catch((err) => {
    tablePromise = null;
    throw err;
  });
  return tablePromise;
}

export async function insertLead(db: D1Database, lead: Omit<InterpiadLead, 'createdAt'>): Promise<void> {
  await ensureLeadTable(db);
  await db.prepare(`
    INSERT INTO interpiad_leads
      (id, share_id, place_id, store_name, plan_id, plan_name, plan_price, contact, contact_kind, memo, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    lead.leadId, lead.shareId, lead.placeId, lead.storeName,
    lead.plan.id, lead.plan.name, lead.plan.price,
    lead.contact, lead.contactKind, lead.memo, lead.source,
  ).run();
}

/**
 * 운영자 알림 문구. 고객이 넣은 문자열이 그대로 들어가므로 **길이를 자르고 한 줄로 만든다** —
 * 텔레그램에서 줄바꿈으로 위장한 가짜 항목이 섞이는 걸 막는다.
 */
export function leadNotification(lead: Omit<InterpiadLead, 'createdAt'>, adminUrl?: string): string {
  const one = (s: string) => String(s).replace(/\s+/g, ' ').slice(0, 120);
  return [
    '💰 [인터피아드 패키지 신청]',
    `패키지: ${lead.plan.name} · ${lead.plan.priceLabel} / ${lead.plan.term}`,
    `매장: ${one(lead.storeName)}${lead.placeId ? ` (${lead.placeId})` : ''}`,
    `연락처: ${lead.contact} (${lead.contactKind})`,
    lead.memo ? `메모: ${one(lead.memo)}` : null,
    lead.shareId ? `진단: https://dongbiz.com/?shareId=${lead.shareId}` : null,
    `접수번호: ${lead.leadId}`,
    adminUrl ? `관리: ${adminUrl}` : null,
  ].filter(Boolean).join('\n');
}
